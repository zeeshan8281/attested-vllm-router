// Neon HTTP driver + Drizzle. The HTTP driver is the right fit for serverless/edge SSR —
// one round-trip per query, no pool to exhaust. Uses DATABASE_URL (pooled) for app reads.
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

export const hasDb = () => Boolean(process.env.DATABASE_URL);

// Lazily built so the app still boots (JSON fallback) when DATABASE_URL is unset.
let _db: ReturnType<typeof drizzle<typeof schema>> | null = null;
export function db() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL not set");
  if (!_db) _db = drizzle(neon(process.env.DATABASE_URL), { schema });
  return _db;
}
