// Portable db:seed runner. Applies api/drizzle/seed.sql against Postgres using
// the same `pg` client the app depends on — no `psql` binary required (the
// runtime oven/bun image has no postgresql-client).
//
// DEPLOY INVOCATION (WS-F one-shot, in order):
//   bun run db:migrate   (apply schema)
//   bun run db:seed      (this runner: catalog + baseline sentinel)
// seed.sql is idempotent (ON CONFLICT DO NOTHING), so re-running is a no-op.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required for db:seed");
  process.exit(1);
}

// scripts/ is a sibling of drizzle/ under the api dir.
const sqlPath = join(import.meta.dir, "..", "drizzle", "seed.sql");
const sqlText = readFileSync(sqlPath, "utf8");

const pool = new pg.Pool({ connectionString: url });
try {
  // pg's simple query protocol executes a multi-statement string in one call,
  // which is exactly what seed.sql needs.
  await pool.query(sqlText);
  console.log("seed applied");
} catch (err) {
  console.error("db:seed failed:", err instanceof Error ? err.message : err);
  process.exit(1);
} finally {
  await pool.end();
}
