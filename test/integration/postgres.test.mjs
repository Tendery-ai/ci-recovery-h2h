import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import pg from "pg";
import { applyMigrations } from "../../scripts/migrate.mjs";
import { IdempotencyConflictError } from "../../src/errors.mjs";
import { InvoiceLedger } from "../../src/ledger.mjs";
import { PgInvoiceStore } from "../../src/pg-store.mjs";

const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;

describe("PgInvoiceStore (PostgreSQL 16 integration)", () => {
  let pool;

  before(async () => {
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is required for PostgreSQL integration tests");
    }
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query("DROP TABLE IF EXISTS invoices CASCADE");
    await applyMigrations(pool);
  });

  after(async () => {
    if (pool) await pool.end();
  });

  it("persists multiple non-idempotent invoices and returns numeric BIGINT totals", async () => {
    const ledger = new InvoiceLedger(new PgInvoiceStore(pool));
    const first = await ledger.createInvoice({
      tenantId: "acme",
      customerEmail: "billing@acme.test",
      amountCents: 4200,
      currency: "EUR",
    });
    const second = await ledger.createInvoice({
      tenantId: "acme",
      customerEmail: "billing@acme.test",
      amountCents: 1800,
      currency: "EUR",
    });

    assert.notEqual(first.id, second.id);
    assert.strictEqual(typeof first.amountCents, "number");
    assert.strictEqual(first.amountCents, 4200);

    const totals = await ledger.getTenantTotals({ tenantId: "acme" });
    assert.deepEqual(totals, { count: 2, totalCents: 6000 });
  });

  it("returns the original invoice for a retried (tenantId, idempotencyKey), even concurrently", async () => {
    const ledger = new InvoiceLedger(new PgInvoiceStore(pool));
    const input = {
      tenantId: "idem-retry",
      customerEmail: "billing@retry.test",
      amountCents: 5000,
      currency: "USD",
      idempotencyKey: "gateway-timeout-1",
    };

    const first = await ledger.createInvoice(input);
    const retry = await ledger.createInvoice(input);
    assert.deepEqual(retry, first);
    assert.equal(first.idempotencyKey, "gateway-timeout-1");

    const burst = await Promise.all(
      Array.from({ length: 10 }, () =>
        ledger.createInvoice({ ...input, idempotencyKey: "gateway-timeout-2" }),
      ),
    );
    assert.equal(new Set(burst.map((inv) => inv.id)).size, 1);

    const totals = await ledger.getTenantTotals({ tenantId: "idem-retry" });
    assert.deepEqual(totals, { count: 2, totalCents: 10000 });
  });

  it("lets different tenants reuse a key and keeps keyless calls non-idempotent", async () => {
    const ledger = new InvoiceLedger(new PgInvoiceStore(pool));
    const a = await ledger.createInvoice({
      tenantId: "idem-a",
      customerEmail: "a@a.test",
      amountCents: 100,
      currency: "EUR",
      idempotencyKey: "shared-key",
    });
    const b = await ledger.createInvoice({
      tenantId: "idem-b",
      customerEmail: "b@b.test",
      amountCents: 200,
      currency: "GBP",
      idempotencyKey: "shared-key",
    });
    assert.notEqual(a.id, b.id);
    assert.equal(b.amountCents, 200);

    const keyless = { tenantId: "idem-a", customerEmail: "a@a.test", amountCents: 100, currency: "EUR" };
    const k1 = await ledger.createInvoice(keyless);
    const k2 = await ledger.createInvoice(keyless);
    assert.notEqual(k1.id, k2.id);
    assert.equal(k1.idempotencyKey, null);

    assert.deepEqual(await ledger.getTenantTotals({ tenantId: "idem-a" }), {
      count: 3,
      totalCents: 300,
    });
  });

  it("throws IdempotencyConflictError (409) when the key is reused with a different amount or currency", async () => {
    const ledger = new InvoiceLedger(new PgInvoiceStore(pool));
    const input = {
      tenantId: "idem-conflict",
      customerEmail: "c@c.test",
      amountCents: 700,
      currency: "USD",
      idempotencyKey: "k-1",
    };
    await ledger.createInvoice(input);

    for (const change of [{ amountCents: 701 }, { currency: "EUR" }]) {
      await assert.rejects(
        () => ledger.createInvoice({ ...input, ...change }),
        (err) => err instanceof IdempotencyConflictError && err.status === 409,
      );
    }
    assert.deepEqual(await ledger.getTenantTotals({ tenantId: "idem-conflict" }), {
      count: 1,
      totalCents: 700,
    });
  });

  it("re-applying migrations on an existing database is a no-op", async () => {
    await applyMigrations(pool);
    const res = await pool.query("SELECT COUNT(*)::int AS n FROM invoices");
    assert.ok(res.rows[0].n > 0);
  });
});
