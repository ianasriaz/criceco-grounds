-- Stage 1 & Stage 2: Security, Idempotency, Split Payments, Owner Cancellation, Refunds & Actor Visibility

-- 1. API Clients: Credential rotation support (zero-downtime grace window on same client row)
ALTER TABLE "api_clients"
  ADD COLUMN IF NOT EXISTS "previous_api_key_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "previous_webhook_secret_enc" TEXT,
  ADD COLUMN IF NOT EXISTS "key_rotated_at" TIMESTAMPTZ;

-- 2. Bookings: Split payment config, actor identity, owner/admin cancellation attribution
ALTER TABLE "bookings"
  ADD COLUMN IF NOT EXISTS "expected_payers_count" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "payment_shares_json" JSONB,
  ADD COLUMN IF NOT EXISTS "hold_actor_json" JSONB,
  ADD COLUMN IF NOT EXISTS "cancelled_by" TEXT,
  ADD COLUMN IF NOT EXISTS "cancelled_by_actor_json" JSONB,
  ADD COLUMN IF NOT EXISTS "cancelled_at" TIMESTAMPTZ;

ALTER TABLE "bookings" DROP CONSTRAINT IF EXISTS "bookings_expected_payers_count_check";
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_expected_payers_count_check"
  CHECK ("expected_payers_count" BETWEEN 1 AND 4);

ALTER TABLE "bookings" DROP CONSTRAINT IF EXISTS "bookings_cancelled_by_check";
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_cancelled_by_check"
  CHECK ("cancelled_by" IS NULL OR "cancelled_by" IN ('partner', 'owner', 'admin'));

-- 3. Payment Proofs: Multi-payer attribution, stage (advance vs balance), actor metadata & voided state
ALTER TABLE "booking_payment_proofs"
  ADD COLUMN IF NOT EXISTS "payer_ref" TEXT,
  ADD COLUMN IF NOT EXISTS "payer_club_name" TEXT,
  ADD COLUMN IF NOT EXISTS "payment_stage" TEXT NOT NULL DEFAULT 'advance',
  ADD COLUMN IF NOT EXISTS "actor_json" JSONB;

ALTER TABLE "booking_payment_proofs" DROP CONSTRAINT IF EXISTS "booking_payment_proofs_verification_status_check";
ALTER TABLE "booking_payment_proofs"
  ADD CONSTRAINT "booking_payment_proofs_verification_status_check"
  CHECK ("verification_status" IN ('pending', 'verified', 'rejected', 'voided'));

ALTER TABLE "booking_payment_proofs" DROP CONSTRAINT IF EXISTS "booking_payment_proofs_payment_stage_check";
ALTER TABLE "booking_payment_proofs"
  ADD CONSTRAINT "booking_payment_proofs_payment_stage_check"
  CHECK ("payment_stage" IN ('advance', 'balance'));

-- Prevent duplicate active advance proofs for the same payer on one booking
CREATE UNIQUE INDEX IF NOT EXISTS "booking_payment_proofs_booking_payer_advance_uniq"
ON "booking_payment_proofs" ("booking_id", lower(btrim("payer_ref")))
WHERE "payer_ref" IS NOT NULL
  AND "payment_stage" = 'advance'
  AND "verification_status" IN ('pending', 'verified');

-- 4. Commission Ledger: Allow voided status when a confirmed booking is cancelled
ALTER TABLE "commission_ledger" DROP CONSTRAINT IF EXISTS "commission_ledger_settlement_status_check";
ALTER TABLE "commission_ledger"
  ADD CONSTRAINT "commission_ledger_settlement_status_check"
  CHECK ("settlement_status" IN ('unbilled', 'invoiced', 'paid', 'voided'));

-- 5. Outbox Events: Atomic row lock timestamp for multi-worker/overlap dispatch safety
ALTER TABLE "outbox_events"
  ADD COLUMN IF NOT EXISTS "locked_until" TIMESTAMPTZ;

-- 6. Booking Refunds: Per-payer manual refund tracking lifecycle
CREATE TABLE IF NOT EXISTS "booking_refunds" (
  "id"                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "booking_id"            UUID NOT NULL REFERENCES "bookings" ("id") ON DELETE CASCADE,
  "proof_id"              UUID REFERENCES "booking_payment_proofs" ("id") ON DELETE SET NULL,
  "payer_ref"             TEXT,
  "payer_club_name"       TEXT,
  "amount_pkr"            INTEGER NOT NULL CHECK ("amount_pkr" >= 0),
  "cancellation_fee_pkr"  INTEGER NOT NULL DEFAULT 0 CHECK ("cancellation_fee_pkr" >= 0),
  "net_refund_pkr"        INTEGER NOT NULL CHECK ("net_refund_pkr" >= 0),
  "status"                TEXT NOT NULL DEFAULT 'pending'
                          CHECK ("status" IN ('pending', 'initiated', 'completed', 'disputed')),
  "reason"                TEXT NOT NULL,
  "refund_transaction_id" TEXT,
  "refund_receipt_s3_key" TEXT,
  "processed_by_sub"      TEXT,
  "notes"                 TEXT,
  "initiated_at"          TIMESTAMPTZ,
  "completed_at"          TIMESTAMPTZ,
  "created_at"            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "booking_refunds_booking_idx" ON "booking_refunds" ("booking_id");
CREATE INDEX IF NOT EXISTS "booking_refunds_status_idx" ON "booking_refunds" ("status");

-- 7. Partner API Idempotency Keys
CREATE TABLE IF NOT EXISTS "idempotency_keys" (
  "id"              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "scope"           TEXT NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "request_hash"    TEXT NOT NULL,
  "status_code"     INTEGER NOT NULL,
  "response_json"   JSONB NOT NULL,
  "created_at"      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "expires_at"      TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idempotency_keys_scope_key_uniq"
ON "idempotency_keys" ("scope", "idempotency_key");

CREATE INDEX IF NOT EXISTS "idempotency_keys_expires_idx" ON "idempotency_keys" ("expires_at");
