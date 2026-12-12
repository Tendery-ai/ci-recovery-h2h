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
    const make = () => new InvoiceLedger(new InMemoryInvoiceStore());

    it("replays the original invoice for the same tenant and key", async () => {
      const ledger = make();
      const first = await ledger.createInvoice({ ...base, idempotencyKey: "k1" });
      const again = await ledger.createInvoice({
        ...base,
        currency: "usd",
        idempotencyKey: "  k1  ",
      });
      assert.deepEqual(again, first);
      assert.deepEqual(await ledger.getTenantTotals({ tenantId: "t1" }), {
        count: 1,
        totalCents: 2500,
      });
    });

    it("throws a 409 when the key is reused with a different amount or currency", async () => {
      const ledger = make();
      await ledger.createInvoice({ ...base, idempotencyKey: "k1" });
      for (const change of [{ amountCents: 2600 }, { currency: "EUR" }]) {
        await assert.rejects(
          () => ledger.createInvoice({ ...base, ...change, idempotencyKey: "k1" }),
          (err) => {
            assert.ok(err instanceof IdempotencyConflictError);
            assert.equal(err.status, 409);
            return true;
          },
        );
      }
      assert.equal((await ledger.listInvoices({ tenantId: "t1" })).length, 1);
    });

    it("allows different tenants to reuse the same key", async () => {
      const ledger = make();
      const a = await ledger.createInvoice({ ...base, idempotencyKey: "k1" });
      const b = await ledger.createInvoice({
        ...base,
        tenantId: "t2",
        amountCents: 999,
        idempotencyKey: "k1",
      });
      assert.notEqual(a.id, b.id);
      assert.equal(b.tenantId, "t2");
      assert.equal(b.amountCents, 999);
    });

    it("creates a new invoice every time without a key (or with null)", async () => {
      const ledger = make();
      const a = await ledger.createInvoice(base);
      const b = await ledger.createInvoice(base);
      const c = await ledger.createInvoice({ ...base, idempotencyKey: null });
      assert.equal(new Set([a.id, b.id, c.id]).size, 3);
    });

    it("rejects blank, whitespace-only and non-string keys with a 400", async () => {
      const ledger = make();
      for (const idempotencyKey of ["", "   ", "\t\n", 123, {}]) {
        await assert.rejects(
          () => ledger.createInvoice({ ...base, idempotencyKey }),
          (err) => {
            assert.ok(err instanceof ValidationError);
            assert.equal(err.status, 400);
            return true;
          },
        );
      }
      assert.equal((await ledger.listInvoices({ tenantId: "t1" })).length, 0);
    });

    it("creates exactly one invoice for concurrent retries", async () => {
      const ledger = make();
      const results = await Promise.allSettled([
        ...Array.from({ length: 10 }, () =>
          ledger.createInvoice({ ...base, idempotencyKey: "k1" }),
        ),
        ledger.createInvoice({ ...base, amountCents: 1, idempotencyKey: "k1" }),
      ]);
      const ok = results.filter((r) => r.status === "fulfilled");
      assert.equal(new Set(ok.map((r) => r.value.id)).size, 1);
      for (const r of results.filter((x) => x.status === "rejected")) {
        assert.ok(r.reason instanceof IdempotencyConflictError);
      }
      assert.equal((await ledger.listInvoices({ tenantId: "t1" })).length, 1);
    });
  });
});
