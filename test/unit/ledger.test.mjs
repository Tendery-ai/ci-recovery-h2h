import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IdempotencyConflictError, ValidationError } from "../../src/errors.mjs";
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
  describe("idempotencyKey", () => {
    const base = {
      tenantId: "t1",
      customerEmail: "alice@example.com",
      amountCents: 2500,
      currency: "USD",
    };

    it("returns the original invoice when the same (tenantId, idempotencyKey) is retried", async () => {
      const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
      const first = await ledger.createInvoice({ ...base, idempotencyKey: "k1" });
      const retry = await ledger.createInvoice({ ...base, idempotencyKey: "k1" });
      assert.deepEqual(retry, first);
      assert.deepEqual(await ledger.getTenantTotals({ tenantId: "t1" }), {
        count: 1,
        totalCents: 2500,
      });
    });

    it("lets different tenants reuse the same key", async () => {
      const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
      const a = await ledger.createInvoice({ ...base, idempotencyKey: "k1" });
      const b = await ledger.createInvoice({ ...base, tenantId: "t2", idempotencyKey: "k1" });
      assert.notEqual(a.id, b.id);
      assert.equal(b.tenantId, "t2");
    });

    it("creates a new invoice each time when no idempotencyKey is given", async () => {
      const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
      const a = await ledger.createInvoice(base);
      const b = await ledger.createInvoice(base);
      assert.notEqual(a.id, b.id);
      assert.deepEqual(await ledger.getTenantTotals({ tenantId: "t1" }), {
        count: 2,
        totalCents: 5000,
      });
    });

    it("throws IdempotencyConflictError (409) when amountCents or currency differ", async () => {
      const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
      await ledger.createInvoice({ ...base, idempotencyKey: "k1" });
      for (const change of [{ amountCents: 2600 }, { currency: "EUR" }]) {
        await assert.rejects(
          () => ledger.createInvoice({ ...base, ...change, idempotencyKey: "k1" }),
          (err) => err instanceof IdempotencyConflictError && err.status === 409,
        );
      }
      assert.equal((await ledger.listInvoices({ tenantId: "t1" })).length, 1);
    });

    it("treats currency case-insensitively when comparing a retry", async () => {
      const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
      const first = await ledger.createInvoice({ ...base, idempotencyKey: "k1" });
      const retry = await ledger.createInvoice({ ...base, currency: "usd", idempotencyKey: "k1" });
      assert.equal(retry.id, first.id);
    });

    it("rejects an empty or non-string idempotencyKey", async () => {
      const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
      for (const idempotencyKey of ["", "   ", 42]) {
        await assert.rejects(
          () => ledger.createInvoice({ ...base, idempotencyKey }),
          ValidationError,
        );
      }
    });
  });
});
