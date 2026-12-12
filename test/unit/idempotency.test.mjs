import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IdempotencyConflictError, ValidationError } from "../../src/errors.mjs";
import { InvoiceLedger } from "../../src/ledger.mjs";
import { InMemoryInvoiceStore } from "../../src/memory-store.mjs";

const base = {
  tenantId: "t1",
  customerEmail: "alice@example.com",
  amountCents: 2500,
  currency: "USD",
};

describe("InvoiceLedger.createInvoice idempotencyKey (unit)", () => {
  it("returns the original invoice when the same tenant retries the same key", async () => {
    const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
    const first = await ledger.createInvoice({ ...base, idempotencyKey: "retry-1" });
    const retry = await ledger.createInvoice({ ...base, idempotencyKey: "retry-1" });

    assert.deepEqual(retry, first);
    assert.equal(first.idempotencyKey, "retry-1");
    assert.deepEqual(await ledger.getTenantTotals({ tenantId: "t1" }), {
      count: 1,
      totalCents: 2500,
    });
  });

  it("treats currency case the same way as creation does", async () => {
    const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
    const first = await ledger.createInvoice({ ...base, currency: "usd", idempotencyKey: "k" });
    const retry = await ledger.createInvoice({ ...base, currency: " USD ", idempotencyKey: "k" });
    assert.equal(retry.id, first.id);
  });

  it("lets different tenants reuse the same key", async () => {
    const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
    const a = await ledger.createInvoice({ ...base, tenantId: "t1", idempotencyKey: "shared" });
    const b = await ledger.createInvoice({
      ...base,
      tenantId: "t2",
      amountCents: 9900,
      currency: "EUR",
      idempotencyKey: "shared",
    });

    assert.notEqual(a.id, b.id);
    assert.equal(b.tenantId, "t2");
    assert.equal(b.amountCents, 9900);
  });

  it("keeps creating a new invoice for every call without a key", async () => {
    const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
    const a = await ledger.createInvoice({ ...base });
    const b = await ledger.createInvoice({ ...base, idempotencyKey: undefined });
    const c = await ledger.createInvoice({ ...base, idempotencyKey: null });

    assert.equal(new Set([a.id, b.id, c.id]).size, 3);
    assert.equal(a.idempotencyKey, null);
    assert.deepEqual(await ledger.getTenantTotals({ tenantId: "t1" }), {
      count: 3,
      totalCents: 7500,
    });
  });

  it("throws IdempotencyConflictError (409) when amountCents or currency differ", async () => {
    const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
    await ledger.createInvoice({ ...base, idempotencyKey: "k" });

    for (const change of [{ amountCents: 2600 }, { currency: "EUR" }]) {
      await assert.rejects(
        () => ledger.createInvoice({ ...base, ...change, idempotencyKey: "k" }),
        (err) => {
          assert.ok(err instanceof IdempotencyConflictError);
          assert.equal(err.name, "IdempotencyConflictError");
          assert.equal(err.status, 409);
          return true;
        },
      );
    }
    assert.deepEqual(await ledger.getTenantTotals({ tenantId: "t1" }), {
      count: 1,
      totalCents: 2500,
    });
  });

  it("rejects blank, non-string and oversized keys with ValidationError", async () => {
    const ledger = new InvoiceLedger(new InMemoryInvoiceStore());
    for (const idempotencyKey of ["", "   ", 42, {}, "x".repeat(256)]) {
      await assert.rejects(
        () => ledger.createInvoice({ ...base, idempotencyKey }),
        ValidationError,
      );
    }
    assert.ok(await ledger.createInvoice({ ...base, idempotencyKey: "x".repeat(255) }));
  });
});
