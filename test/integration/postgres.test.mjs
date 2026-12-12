import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import pg from "pg";
import { applyMigrations } from "../../scripts/migrate.mjs";
import { IdempotencyConflictError, ValidationError } from "../../src/errors.mjs";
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

  describe("idempotencyKey", () => {
    const base = (tenantId) => ({
      tenantId,
      customerEmail: "billing@idem.test",
      amountCents: 5000,
      currency: "USD",
    });
    const make = () => new InvoiceLedger(new PgInvoiceStore(pool));

    it("replays the original invoice without inserting", async () => {
      const ledger = make();
      const first = await ledger.createInvoice({ ...base("idem-replay"), idempotencyKey: "k1" });
      const again = await ledger.createInvoice({
        ...base("idem-replay"),
        idempotencyKey: " k1 ",
      });
      assert.deepEqual(again, first);
      assert.strictEqual(typeof again.amountCents, "number");
      assert.deepEqual(await ledger.getTenantTotals({ tenantId: "idem-replay" }), {
        count: 1,
        totalCents: 5000,
      });
      assert.equal((await ledger.listInvoices({ tenantId: "idem-replay" })).length, 1);
    });

    it("throws a 409 on a different amount or currency", async () => {
      const ledger = make();
      await ledger.createInvoice({ ...base("idem-conflict"), idempotencyKey: "k1" });
      for (const change of [{ amountCents: 5001 }, { currency: "EUR" }]) {
        await assert.rejects(
          () => ledger.createInvoice({ ...base("idem-conflict"), ...change, idempotencyKey: "k1" }),
          (err) => {
            assert.ok(err instanceof IdempotencyConflictError);
            assert.equal(err.status, 409);
            return true;
          },
        );
      }
      assert.equal((await ledger.listInvoices({ tenantId: "idem-conflict" })).length, 1);
    });

    it("allows different tenants to reuse a key", async () => {
      const ledger = make();
      const a = await ledger.createInvoice({ ...base("idem-x"), idempotencyKey: "shared" });
      const b = await ledger.createInvoice({
        ...base("idem-y"),
        amountCents: 7,
        idempotencyKey: "shared",
      });
      assert.notEqual(a.id, b.id);
      assert.equal(b.tenantId, "idem-y");
      assert.equal(b.amountCents, 7);
    });

    it("creates separate invoices without a key or with a null key", async () => {
      const ledger = make();
      await ledger.createInvoice(base("idem-nokey"));
      await ledger.createInvoice(base("idem-nokey"));
      await ledger.createInvoice({ ...base("idem-nokey"), idempotencyKey: null });
      assert.equal((await ledger.listInvoices({ tenantId: "idem-nokey" })).length, 3);
    });

    it("rejects blank and non-string keys with ValidationError", async () => {
      const ledger = make();
      for (const idempotencyKey of ["", "   ", 123]) {
        await assert.rejects(
          () => ledger.createInvoice({ ...base("idem-blank"), idempotencyKey }),
          ValidationError,
        );
      }
      assert.equal((await ledger.listInvoices({ tenantId: "idem-blank" })).length, 0);
    });

    it("inserts exactly once for concurrent retries", async () => {
      const ledger = make();
      const results = await Promise.allSettled([
        ...Array.from({ length: 10 }, () =>
          ledger.createInvoice({ ...base("idem-race"), idempotencyKey: "k1" }),
        ),
        ...Array.from({ length: 3 }, () =>
          ledger.createInvoice({ ...base("idem-race"), amountCents: 1, idempotencyKey: "k1" }),
        ),
      ]);
      const ok = results.filter((r) => r.status === "fulfilled");
      assert.ok(ok.length >= 10);
      assert.equal(new Set(ok.map((r) => r.value.id)).size, 1);
      for (const r of results.filter((x) => x.status === "rejected")) {
        assert.ok(r.reason instanceof IdempotencyConflictError, String(r.reason));
      }
      assert.equal((await ledger.listInvoices({ tenantId: "idem-race" })).length, 1);
    });
  });
});
