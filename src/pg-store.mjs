import { IdempotencyConflictError } from "./errors.mjs";

const COLUMNS =
  "id, tenant_id, customer_email, amount_cents, currency, status, created_at";

function mapRow(row) {
  return {
    id: Number(row.id),
    tenantId: row.tenant_id,
    customerEmail: row.customer_email,
    amountCents: Number(row.amount_cents),
    currency: row.currency,
    status: row.status,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
  };
}

export class PgInvoiceStore {
  constructor(pool) {
    this.pool = pool;
  }

  async insertInvoice({
    tenantId,
    customerEmail,
    amountCents,
    currency,
    idempotencyKey = null,
  }) {
    if (idempotencyKey === null) {
      const res = await this.pool.query(
        `INSERT INTO invoices (tenant_id, customer_email, amount_cents, currency)
         VALUES ($1, $2, $3, $4)
         RETURNING ${COLUMNS}`,
        [tenantId, customerEmail, amountCents, currency],
      );
      return mapRow(res.rows[0]);
    }

    // The partial unique index makes the dedupe atomic: a concurrent retry
    // waits for the first insert to commit, then does nothing.
    const inserted = await this.pool.query(
      `INSERT INTO invoices (tenant_id, customer_email, amount_cents, currency, idempotency_key)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL
       DO NOTHING
       RETURNING ${COLUMNS}`,
      [tenantId, customerEmail, amountCents, currency, idempotencyKey],
    );
    if (inserted.rows.length > 0) return mapRow(inserted.rows[0]);

    const found = await this.pool.query(
      `SELECT ${COLUMNS} FROM invoices
       WHERE tenant_id = $1 AND idempotency_key = $2`,
      [tenantId, idempotencyKey],
    );
    const existing = mapRow(found.rows[0]);
    if (existing.amountCents !== amountCents || existing.currency !== currency) {
      throw new IdempotencyConflictError(
        "idempotencyKey was already used with a different amountCents or currency",
      );
    }
    return existing;
  }

  async listInvoices({ tenantId, status }) {
    const params = [tenantId];
    let sql = `SELECT id, tenant_id, customer_email, amount_cents, currency, status, created_at
               FROM invoices
               WHERE tenant_id = $1`;
    if (status !== undefined) {
      params.push(status);
      sql += ` AND status = $2`;
    }
    sql += ` ORDER BY id DESC`;
    const res = await this.pool.query(sql, params);
    return res.rows.map(mapRow);
  }

  async getTenantTotals({ tenantId }) {
    const res = await this.pool.query(
      `SELECT COUNT(*)::bigint AS count, COALESCE(SUM(amount_cents), 0)::bigint AS total_cents
       FROM invoices
       WHERE tenant_id = $1`,
      [tenantId],
    );
    return {
      count: Number(res.rows[0].count),
      totalCents: Number(res.rows[0].total_cents),
    };
  }
}
