-- CricEco Ground Management Platform · Initial Schema Migration (PostgreSQL 17)
-- Enforces database-level anti-double-booking (btree_gist exclusion) and
-- anti-fraud unique Transaction ID (TID) per payment method.

CREATE EXTENSION IF NOT EXISTS "btree_gist";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Pakistan Cities Reference (436 cities aligned 1:1 with criceco)
CREATE TABLE "cities" (
  "id"            SERIAL PRIMARY KEY,
  "geonames_id"   INTEGER NOT NULL UNIQUE,
  "name"          TEXT NOT NULL,
  "qualifier"     TEXT,
  "province"      TEXT NOT NULL,
  "kind"          TEXT NOT NULL DEFAULT 'city',
  "search_key"    TEXT NOT NULL,
  "featured_rank" INTEGER,
  "latitude"      DOUBLE PRECISION,
  "longitude"     DOUBLE PRECISION,
  "is_active"     BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX "cities_search_key_idx" ON "cities" ("search_key");
CREATE INDEX "cities_featured_rank_idx" ON "cities" ("featured_rank") WHERE "featured_rank" IS NOT NULL;

-- 2. Registered External Partner API Clients (e.g. CricEco Mobile App)
CREATE TABLE "api_clients" (
  "id"                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "name"               TEXT NOT NULL,
  "client_id"          TEXT NOT NULL UNIQUE,
  "api_key_hash"       TEXT NOT NULL,
  "webhook_url"        TEXT,
  "webhook_secret_enc" TEXT,
  "status"             TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'revoked')),
  "created_at"         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "revoked_at"         TIMESTAMPTZ
);

-- 3. Public Ground Owner Onboarding Applications
CREATE TABLE "ground_owner_applications" (
  "id"              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "tracking_code"   TEXT NOT NULL UNIQUE,
  "applicant_name"  TEXT NOT NULL,
  "email"           TEXT NOT NULL,
  "phone"           TEXT NOT NULL,
  "cnic_number"     TEXT NOT NULL,
  "ground_name"     TEXT NOT NULL,
  "city_id"         INTEGER NOT NULL REFERENCES "cities" ("id") ON DELETE RESTRICT,
  "address"         TEXT NOT NULL,
  "document_s3_key" TEXT,
  "status"          TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'approved', 'rejected')),
  "review_notes"    TEXT,
  "reviewed_by_sub" TEXT,
  "reviewed_at"     TIMESTAMPTZ,
  "created_at"      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX "ground_owner_applications_status_created_idx" ON "ground_owner_applications" ("status", "created_at");
CREATE INDEX "ground_owner_applications_email_idx" ON "ground_owner_applications" ("email");

-- 4. Approved Ground Owners (Provisioned in Cognito / LocalAuth)
CREATE TABLE "ground_owners" (
  "id"               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "application_id"   UUID UNIQUE REFERENCES "ground_owner_applications" ("id") ON DELETE SET NULL,
  "cognito_sub"      TEXT NOT NULL UNIQUE,
  "full_name"        TEXT NOT NULL,
  "email"            TEXT NOT NULL UNIQUE,
  "phone"            TEXT NOT NULL,
  "payment_accounts" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "status"           TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'suspended')),
  "created_at"       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Cricket Grounds
CREATE TABLE "grounds" (
  "id"                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "owner_id"                UUID NOT NULL REFERENCES "ground_owners" ("id") ON DELETE CASCADE,
  "name"                    TEXT NOT NULL,
  "city_id"                 INTEGER NOT NULL REFERENCES "cities" ("id") ON DELETE RESTRICT,
  "area"                    TEXT NOT NULL,
  "address"                 TEXT NOT NULL,
  "latitude"                DOUBLE PRECISION,
  "longitude"               DOUBLE PRECISION,
  "pitch_type"              TEXT NOT NULL DEFAULT 'turf' CHECK ("pitch_type" IN ('turf', 'cement', 'astro', 'matting')),
  "boundary_length"         TEXT NOT NULL DEFAULT '65m',
  "outfield_radius"         TEXT NOT NULL DEFAULT '45m',
  "practice_nets"           INTEGER NOT NULL DEFAULT 2 CHECK ("practice_nets" >= 0),
  "amenities"               TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "default_hourly_rate_pkr" INTEGER NOT NULL CHECK ("default_hourly_rate_pkr" > 0),
  "payment_policy"          TEXT NOT NULL DEFAULT 'partial_advance'
                            CHECK ("payment_policy" IN ('full_advance', 'partial_advance', 'pay_at_ground')),
  "advance_percent"         INTEGER NOT NULL DEFAULT 30 CHECK ("advance_percent" BETWEEN 0 AND 100),
  "status"                  TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'active', 'suspended')),
  "rating_avg"              DECIMAL(3,2) NOT NULL DEFAULT 0,
  "review_count"            INTEGER NOT NULL DEFAULT 0,
  "created_at"              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX "grounds_city_status_idx" ON "grounds" ("city_id", "status");
CREATE INDEX "grounds_owner_idx" ON "grounds" ("owner_id");

-- 6. Ground Photo Gallery (S3 / CloudFront)
CREATE TABLE "ground_photos" (
  "id"         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "ground_id"  UUID NOT NULL REFERENCES "grounds" ("id") ON DELETE CASCADE,
  "s3_key"     TEXT NOT NULL,
  "is_cover"   BOOLEAN NOT NULL DEFAULT FALSE,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX "ground_photos_ground_sort_idx" ON "ground_photos" ("ground_id", "sort_order");

-- 7. Weekly Recurring Slot Templates & Dynamic Pricing
CREATE TABLE "slot_templates" (
  "id"          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "ground_id"   UUID NOT NULL REFERENCES "grounds" ("id") ON DELETE CASCADE,
  "day_of_week" SMALLINT NOT NULL CHECK ("day_of_week" BETWEEN 0 AND 6),
  "start_time"  TEXT NOT NULL CHECK ("start_time" ~ '^\d{2}:\d{2}$'),
  "end_time"    TEXT NOT NULL CHECK ("end_time" ~ '^\d{2}:\d{2}$' AND "end_time" > "start_time"),
  "price_pkr"   INTEGER NOT NULL CHECK ("price_pkr" > 0),
  "label"       TEXT NOT NULL,
  "is_active"   BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at"  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "slot_templates_unique_slot" UNIQUE ("ground_id", "day_of_week", "start_time", "end_time")
);
CREATE INDEX "slot_templates_ground_dow_idx" ON "slot_templates" ("ground_id", "day_of_week", "is_active");

-- 8. Date-Specific Maintenance Blocks & Holiday Special Prices
CREATE TABLE "slot_overrides" (
  "id"                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "ground_id"          UUID NOT NULL REFERENCES "grounds" ("id") ON DELETE CASCADE,
  "slot_date"          DATE NOT NULL,
  "start_time"         TEXT NOT NULL CHECK ("start_time" ~ '^\d{2}:\d{2}$'),
  "end_time"           TEXT NOT NULL CHECK ("end_time" ~ '^\d{2}:\d{2}$' AND "end_time" > "start_time"),
  "override_type"      TEXT NOT NULL CHECK ("override_type" IN ('blocked', 'maintenance', 'special_price')),
  "override_price_pkr" INTEGER CHECK ("override_price_pkr" IS NULL OR "override_price_pkr" > 0),
  "reason"             TEXT,
  "created_at"         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX "slot_overrides_ground_date_idx" ON "slot_overrides" ("ground_id", "slot_date");

-- 9. Unified Bookings (Web Direct + CricEco App Sync + Owner Walk-in)
CREATE TABLE "bookings" (
  "id"                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "booking_code"         TEXT NOT NULL UNIQUE,
  "ground_id"            UUID NOT NULL REFERENCES "grounds" ("id") ON DELETE RESTRICT,
  "api_client_id"        UUID REFERENCES "api_clients" ("id") ON DELETE SET NULL,
  "source"               TEXT NOT NULL CHECK ("source" IN ('web_direct', 'criceco_app', 'walk_in')),
  "external_ref_id"      TEXT,
  "status"               TEXT NOT NULL DEFAULT 'held'
                         CHECK ("status" IN (
                           'held', 'pending_owner_approval', 'confirmed',
                           'rejected', 'expired', 'cancelled', 'completed'
                         )),
  "slot_date"            DATE NOT NULL,
  "slot_start"           TIMESTAMPTZ NOT NULL,
  "slot_end"             TIMESTAMPTZ NOT NULL,
  "total_price_pkr"      INTEGER NOT NULL CHECK ("total_price_pkr" >= 0),
  "required_advance_pkr" INTEGER NOT NULL CHECK ("required_advance_pkr" >= 0),
  "verified_paid_pkr"    INTEGER NOT NULL DEFAULT 0 CHECK ("verified_paid_pkr" >= 0),
  "balance_due_pkr"      INTEGER NOT NULL CHECK ("balance_due_pkr" >= 0),
  "payment_status"       TEXT NOT NULL DEFAULT 'unpaid'
                         CHECK ("payment_status" IN (
                           'unpaid', 'proof_submitted', 'partial_verified',
                           'fully_paid', 'pay_at_ground', 'rejected', 'refunded'
                         )),
  "customer_snapshot"    JSONB NOT NULL,
  "hold_expires_at"      TIMESTAMPTZ,
  "approval_deadline"    TIMESTAMPTZ,
  "rejection_reason"     TEXT,
  "cancellation_reason"  TEXT,
  "created_at"           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT "bookings_valid_time_range" CHECK ("slot_end" > "slot_start")
);

-- HARD ANTI-DOUBLE-BOOKING BACKSTOP: No two active bookings can overlap on the same ground
ALTER TABLE "bookings"
ADD CONSTRAINT "bookings_no_overlap_active"
EXCLUDE USING gist (
  "ground_id" WITH =,
  tstzrange("slot_start", "slot_end", '[)') WITH &&
)
WHERE ("status" IN ('held', 'pending_owner_approval', 'confirmed'));

CREATE INDEX "bookings_ground_date_status_idx" ON "bookings" ("ground_id", "slot_date", "status");
CREATE INDEX "bookings_status_hold_idx" ON "bookings" ("status", "hold_expires_at") WHERE "status" = 'held';
CREATE INDEX "bookings_status_approval_idx" ON "bookings" ("status", "approval_deadline") WHERE "status" = 'pending_owner_approval';
CREATE INDEX "bookings_external_ref_idx" ON "bookings" ("external_ref_id") WHERE "external_ref_id" IS NOT NULL;

-- 10. Manual Payment Proofs (JazzCash / EasyPaisa / Raast / Bank Receipt + Unique TID)
CREATE TABLE "booking_payment_proofs" (
  "id"                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "booking_id"            UUID NOT NULL REFERENCES "bookings" ("id") ON DELETE CASCADE,
  "payment_method"        TEXT NOT NULL
                          CHECK ("payment_method" IN (
                            'jazzcash', 'easypaisa', 'raast', 'bank_transfer',
                            'cash_at_ground', 'partner_verified'
                          )),
  "transaction_id"        TEXT,
  "receipt_s3_key"        TEXT,
  "claimed_amount_pkr"    INTEGER NOT NULL CHECK ("claimed_amount_pkr" >= 0),
  "verification_status"   TEXT NOT NULL DEFAULT 'pending'
                          CHECK ("verification_status" IN ('pending', 'verified', 'rejected')),
  "verified_by_owner_sub" TEXT,
  "verified_at"           TIMESTAMPTZ,
  "notes"                 TEXT,
  "created_at"            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ANTI-FRAUD BACKSTOP: Same Transaction ID cannot be reused for another active/verified booking
CREATE UNIQUE INDEX "booking_payment_proofs_method_tid_uniq"
ON "booking_payment_proofs" ("payment_method", lower(btrim("transaction_id")))
WHERE "transaction_id" IS NOT NULL
  AND "verification_status" IN ('pending', 'verified');

CREATE INDEX "booking_payment_proofs_booking_idx" ON "booking_payment_proofs" ("booking_id");

-- 11. Monthly 5% Platform Commission Statement Ledger (Direct-to-Owner Model)
CREATE TABLE "commission_ledger" (
  "id"                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "ground_owner_id"       UUID NOT NULL REFERENCES "ground_owners" ("id") ON DELETE RESTRICT,
  "booking_id"            UUID NOT NULL UNIQUE REFERENCES "bookings" ("id") ON DELETE RESTRICT,
  "gross_amount_pkr"      INTEGER NOT NULL CHECK ("gross_amount_pkr" >= 0),
  "commission_rate_bps"   INTEGER NOT NULL CHECK ("commission_rate_bps" BETWEEN 0 AND 10000),
  "commission_amount_pkr" INTEGER NOT NULL CHECK ("commission_amount_pkr" >= 0),
  "settlement_status"     TEXT NOT NULL DEFAULT 'unbilled' CHECK ("settlement_status" IN ('unbilled', 'invoiced', 'paid')),
  "statement_month"       TEXT NOT NULL CHECK ("statement_month" ~ '^\d{4}-\d{2}$'),
  "paid_at"               TIMESTAMPTZ,
  "created_at"            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX "commission_ledger_owner_month_idx" ON "commission_ledger" ("ground_owner_id", "statement_month", "settlement_status");

-- 12. Transactional Outbox for SES Emails & HMAC Partner Webhooks
CREATE TABLE "outbox_events" (
  "id"            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "event_type"    TEXT NOT NULL,
  "target_type"   TEXT NOT NULL CHECK ("target_type" IN ('email', 'webhook')),
  "api_client_id" UUID REFERENCES "api_clients" ("id") ON DELETE SET NULL,
  "payload_json"  JSONB NOT NULL,
  "status"        TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'delivered', 'failed')),
  "attempts"      INTEGER NOT NULL DEFAULT 0,
  "next_retry_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "last_error"    TEXT,
  "delivered_at"  TIMESTAMPTZ,
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX "outbox_events_status_retry_idx" ON "outbox_events" ("status", "next_retry_at") WHERE "status" = 'pending';
