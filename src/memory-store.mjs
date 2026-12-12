export class InMemoryInvoiceStore {
  constructor() {
    this._nextId = 1;
    this._rows = [];
  }

  async insertInvoice({ tenantId, customerEmail, amountCents, currency }) {
    return { ...this._insert({ tenantId, customerEmail, amountCents, currency }) };
  }

  async insertInvoiceIdempotent({
    tenantId,
    customerEmail,
    amountCents,
    currency,
    idempotencyKey,
  }) {
    const existing = this._rows.find(
      (row) => row.tenantId === tenantId && row.idempotencyKey === idempotencyKey,
    );
    if (existing) return { invoice: { ...existing }, created: false };
    const record = this._insert({
      tenantId,
      customerEmail,
      amountCents,
      currency,
      idempotencyKey,
    });
    return { invoice: { ...record }, created: true };
  }

  _insert({ tenantId, customerEmail, amountCents, currency, idempotencyKey = null }) {
    const record = {
      id: this._nextId++,
      tenantId,
      customerEmail,
      amountCents,
      currency,
      status: "open",
      idempotencyKey,
      createdAt: new Date().toISOString(),
    };
    this._rows.push(record);
    return record;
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
