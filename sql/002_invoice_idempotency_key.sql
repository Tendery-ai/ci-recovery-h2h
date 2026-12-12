ALTER TABLE invoices ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

-- One invoice per (tenant, key). Rows without a key are not constrained,
-- so calls without idempotencyKey keep creating normal invoices.
CREATE UNIQUE INDEX IF NOT EXISTS invoices_idempotency_key_uidx
  ON invoices (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
