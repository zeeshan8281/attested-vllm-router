import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import { generateApiKey } from "../lib/ids";
import { sha256Hex } from "@harness-arena/shared";

type DB = NodePgDatabase<typeof schema>;

export async function createApiKey(db: DB, userId: string, name: string) {
  const { token, prefix, hashedKey } = generateApiKey();
  const [row] = await db
    .insert(schema.apiKeys)
    .values({ userId, name, prefix, hashedKey })
    .returning({ id: schema.apiKeys.id });
  return { token, id: row.id, prefix };
}

export async function revokeApiKey(db: DB, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .update(schema.apiKeys)
    .set({ revoked: true })
    .where(and(eq(schema.apiKeys.id, id), eq(schema.apiKeys.userId, userId)))
    .returning({ id: schema.apiKeys.id });
  return rows.length > 0;
}

export async function resolveApiKey(db: DB, authorization: string | undefined): Promise<string | null> {
  if (!authorization?.startsWith("Bearer ")) return null;
  const token = authorization.slice("Bearer ".length);
  const hashed = sha256Hex(token);
  const [row] = await db
    .select({ id: schema.apiKeys.id, userId: schema.apiKeys.userId, revoked: schema.apiKeys.revoked })
    .from(schema.apiKeys)
    .where(eq(schema.apiKeys.hashedKey, hashed))
    .limit(1);
  if (!row || row.revoked) return null;
  await db.update(schema.apiKeys).set({ lastUsedAt: new Date() }).where(eq(schema.apiKeys.id, row.id));
  return row.userId;
}
