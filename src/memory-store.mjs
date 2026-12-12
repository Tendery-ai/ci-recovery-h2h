import { IdempotencyConflictError } from "./errors.mjs";

export class InMemoryInvoiceStore {
  constructor() {
    this._nextId = 1;
    this._rows = [];
    // tenantId -> Map(idempotencyKey -> record)
    this._keys = new Map();
  }

  async insertInvoice({
    tenantId,
    customerEmail,
    amountCents,
    currency,
    idempotencyKey = null,
  }) {
    // No await between the lookup and the insert below, so concurrent
    // retries cannot interleave and both insert.
    if (idempotencyKey !== null) {
      const existing = this._keys.get(tenantId)?.get(idempotencyKey);
      if (existing) {
        if (existing.amountCents !== amountCents || existing.currency !== currency) {
          throw new IdempotencyConflictError(
            "idempotencyKey was already used with a different amountCents or currency",
          );
        }
        return { ...existing };
      }
    }
    const record = {
      id: this._nextId++,
      tenantId,
      customerEmail,
      amountCents,
      currency,
      status: "open",
      createdAt: new Date().toISOString(),
    };
    this._rows.push(record);
    if (idempotencyKey !== null) {
      if (!this._keys.has(tenantId)) this._keys.set(tenantId, new Map());
      this._keys.get(tenantId).set(idempotencyKey, record);
    }
    return { ...record };
  }

  async listInvoices({ tenantId, status }) {
    return this._rows
      .filter(
        (row) =>
          row.tenantId === tenantId &&
          (status === undefined || row.status === status),
      )
      .sort((a, b) => b.id - a.id)
      .map((row) => ({ ...row }));
  }

  async getTenantTotals({ tenantId }) {
    let count = 0;
    let totalCents = 0;
    for (const row of this._rows) {
      if (row.tenantId === tenantId) {
        count += 1;
        totalCents += row.amountCents;
      }
    }
    return { count, totalCents };
  }
}
