import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import pg from "pg";
import { applyMigrations } from "../../scripts/migrate.mjs";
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
});
