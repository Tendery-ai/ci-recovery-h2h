const COLUMNS =
  "id, tenant_id, customer_email, amount_cents, currency, status, idempotency_key, created_at";

function mapRow(row) {
  return {
    id: Number(row.id),
    tenantId: row.tenant_id,
    customerEmail: row.customer_email,
    amountCents: Number(row.amount_cents),
    currency: row.currency,
    status: row.status,
    idempotencyKey: row.idempotency_key ?? null,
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

  async insertInvoice({ tenantId, customerEmail, amountCents, currency }) {
    const res = await this.pool.query(
      `INSERT INTO invoices (tenant_id, customer_email, amount_cents, currency)
       VALUES ($1, $2, $3, $4)
       RETURNING ${COLUMNS}`,
      [tenantId, customerEmail, amountCents, currency],
    );
    return mapRow(res.rows[0]);
  }

  // Relies on invoices_idempotency_key_uidx: a concurrent insert with the
  // same (tenant_id, idempotency_key) waits for the first to commit, then does
  // nothing, and the follow-up SELECT reads the committed original.
  async insertInvoiceIdempotent({
    tenantId,
    customerEmail,
    amountCents,
    currency,
    idempotencyKey,
  }) {
    const inserted = await this.pool.query(
      `INSERT INTO invoices (tenant_id, customer_email, amount_cents, currency, idempotency_key)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL
       DO NOTHING
       RETURNING ${COLUMNS}`,
      [tenantId, customerEmail, amountCents, currency, idempotencyKey],
    );
    if (inserted.rows.length > 0) {
      return { invoice: mapRow(inserted.rows[0]), created: true };
    }
    const existing = await this.pool.query(
      `SELECT ${COLUMNS}
       FROM invoices
       WHERE tenant_id = $1 AND idempotency_key = $2`,
      [tenantId, idempotencyKey],
    );
    if (existing.rows.length === 0) {
      throw new Error("idempotent insert conflicted but the original invoice was not found");
    }
    return { invoice: mapRow(existing.rows[0]), created: false };
  }

  async listInvoices({ tenantId, status }) {
    const params = [tenantId];
    let sql = `SELECT ${COLUMNS}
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
