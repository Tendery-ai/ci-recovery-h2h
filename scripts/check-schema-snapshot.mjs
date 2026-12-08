import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { applyMigrations } from "./migrate.mjs";

const { Pool } = pg;
const SNAPSHOT_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../sql/schema.snapshot.json",
);

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required for db:check");
  process.exit(1);
}

const pool = new Pool({ connectionString: databaseUrl });
try {
  await pool.query("DROP TABLE IF EXISTS invoices CASCADE");
  await applyMigrations(pool);

  const colsRes = await pool.query(`
    SELECT column_name, data_type, is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'invoices'
    ORDER BY ordinal_position
  `);
  const idxRes = await pool.query(`
    SELECT
      i.relname AS name,
      ix.indisunique AS is_unique,
      ix.indpred IS NOT NULL AS is_partial,
      ARRAY(
        SELECT a.attname::text
        FROM unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
        ORDER BY k.ord
      ) AS columns
    FROM pg_class t
    JOIN pg_index ix ON t.oid = ix.indrelid
    JOIN pg_class i ON i.oid = ix.indexrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND t.relname = 'invoices'
    ORDER BY i.relname
  `);

  const actual = {
    table: "invoices",
    columns: colsRes.rows.map((r) => ({
      name: r.column_name,
      dataType: r.data_type,
      nullable: r.is_nullable === "YES",
    })),
    indexes: idxRes.rows.map((r) => ({
      name: r.name,
      unique: Boolean(r.is_unique),
      columns: Array.isArray(r.columns) ? r.columns : [],
      partial: Boolean(r.is_partial),
    })),
  };

  const expectedRaw = readFileSync(SNAPSHOT_PATH, "utf8");
  const expected = JSON.parse(expectedRaw);
  const actualJson = `${JSON.stringify(actual, null, 2)}\n`;
  const expectedJson = `${JSON.stringify(expected, null, 2)}\n`;

  if (actualJson !== expectedJson) {
    console.error("Schema snapshot drift detected in sql/schema.snapshot.json!");
    console.error("Update sql/schema.snapshot.json to match live PostgreSQL schema:");
    console.error(actualJson);
    process.exit(1);
  }
  console.log("Schema snapshot matches live PostgreSQL schema.");
} finally {
  await pool.end();
}
