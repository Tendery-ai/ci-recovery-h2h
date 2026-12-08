import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SQL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../sql");

export async function applyMigrations(pool) {
  const files = readdirSync(SQL_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const sql = readFileSync(path.join(SQL_DIR, file), "utf8");
    await pool.query(sql);
  }
}
