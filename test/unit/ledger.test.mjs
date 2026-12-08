import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ValidationError } from "../../src/errors.mjs";
import { InvoiceLedger } from "../../src/ledger.mjs";
import { InMemoryInvoiceStore } from "../../src/memory-store.mjs";

describe("InvoiceLedger (unit)", () => {
  it("creates and lists invoices per tenant", async () => {
    const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
    const a = await ledger.createInvoice({
      tenantId: "t1",
      customerEmail: "alice@example.com",
      amountCents: 2500,
      currency: "usd",
    });
    const b = await ledger.createInvoice({
      tenantId: "t1",
      customerEmail: "bob@example.com",
      amountCents: 1500,
      currency: "USD",
    });
    await ledger.createInvoice({
      tenantId: "t2",
      customerEmail: "other@example.com",
      amountCents: 9900,
      currency: "EUR",
    });

    assert.equal(a.currency, "USD");
    assert.equal(b.amountCents, 1500);

    const list = await ledger.listInvoices({ tenantId: "t1" });
    assert.deepEqual(
      list.map((inv) => inv.id),
      [b.id, a.id],
    );

    const totals = await ledger.getTenantTotals({ tenantId: "t1" });
    assert.deepEqual(totals, { count: 2, totalCents: 4000 });
  });

  it("rejects invalid amounts and currencies", async () => {
    const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
    await assert.rejects(
      () =>
        ledger.createInvoice({
          tenantId: "t1",
          customerEmail: "alice@example.com",
          amountCents: 0,
          currency: "USD",
        }),
      ValidationError,
    );
    await assert.rejects(
      () =>
        ledger.createInvoice({
          tenantId: "t1",
          customerEmail: "alice@example.com",
          amountCents: 500,
          currency: "BTC",
        }),
      ValidationError,
    );
  });
});
