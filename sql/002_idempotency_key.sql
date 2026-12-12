ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS invoices_uq_tenant_idempotency
  ON invoices (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
