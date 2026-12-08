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
