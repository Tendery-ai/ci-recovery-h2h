function publicInvoice({ idempotencyKey, ...invoice }) {
  return { ...invoice };
}

export class InMemoryInvoiceStore {
  constructor() {
    this._nextId = 1;
    this._rows = [];
  }

  async insertInvoice({ tenantId, customerEmail, amountCents, currency }) {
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
    return { ...record };
  }

  async insertInvoiceIdempotent({ idempotencyKey, ...fields }) {
    const existing = this._rows.find(
      (row) => row.tenantId === fields.tenantId && row.idempotencyKey === idempotencyKey,
    );
    if (existing) return { invoice: publicInvoice(existing), created: false };
    const invoice = await this.insertInvoice(fields);
    this._rows[this._rows.length - 1].idempotencyKey = idempotencyKey;
    return { invoice, created: true };
  }

  async listInvoices({ tenantId, status }) {
    return this._rows
      .filter(
        (row) =>
          row.tenantId === tenantId &&
          (status === undefined || row.status === status),
      )
      .sort((a, b) => b.id - a.id)
      .map(publicInvoice);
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
