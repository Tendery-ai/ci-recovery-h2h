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
  it("dedupes on (tenantId, idempotencyKey), scopes per tenant, and flags conflicts", async () => {
    const ledger = new InvoiceLedger(new PgInvoiceStore(pool));
    const input = {
      customerEmail: "billing@idem.test",
      amountCents: 7000,
      currency: "USD",
      idempotencyKey: "retry-1",
    };
    const first = await ledger.createInvoice({ ...input, tenantId: "idem-a" });
    const retry = await ledger.createInvoice({ ...input, tenantId: "idem-a" });
    const otherTenant = await ledger.createInvoice({ ...input, tenantId: "idem-b" });

    assert.deepEqual(retry, first);
    assert.notEqual(otherTenant.id, first.id);
    assert.deepEqual(await ledger.getTenantTotals({ tenantId: "idem-a" }), {
      count: 1,
      totalCents: 7000,
    });

    await assert.rejects(
      () => ledger.createInvoice({ ...input, tenantId: "idem-a", amountCents: 7100 }),
      (err) => err instanceof IdempotencyConflictError && err.status === 409,
    );
    await assert.rejects(
      () => ledger.createInvoice({ ...input, tenantId: "idem-a", currency: "EUR" }),
      IdempotencyConflictError,
    );

    const { idempotencyKey, ...keyless } = input;
    const k1 = await ledger.createInvoice({ ...keyless, tenantId: "idem-a" });
    const k2 = await ledger.createInvoice({ ...keyless, tenantId: "idem-a" });
    assert.notEqual(k1.id, k2.id);
  });

  it("returns a single invoice for concurrent retries with the same key", async () => {
    const ledger = new InvoiceLedger(new PgInvoiceStore(pool));
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        ledger.createInvoice({
          tenantId: "idem-race",
          customerEmail: "billing@idem.test",
          amountCents: 500,
          currency: "GBP",
          idempotencyKey: "race",
        }),
      ),
    );
    assert.equal(new Set(results.map((r) => r.id)).size, 1);
    assert.deepEqual(await ledger.getTenantTotals({ tenantId: "idem-race" }), {
      count: 1,
      totalCents: 500,
    });
  });
});
