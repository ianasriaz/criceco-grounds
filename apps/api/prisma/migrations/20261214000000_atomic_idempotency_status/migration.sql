-- F-01: Atomic claim-before-execute status column on idempotency_keys
ALTER TABLE "idempotency_keys"
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'completed';

ALTER TABLE "idempotency_keys" DROP CONSTRAINT IF EXISTS "idempotency_keys_status_check";
ALTER TABLE "idempotency_keys"
  ADD CONSTRAINT "idempotency_keys_status_check"
  CHECK ("status" IN ('processing', 'completed'));
