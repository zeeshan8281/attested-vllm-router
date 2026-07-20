import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema";
import { requireAuth } from "../auth/middleware";
import { createApiKey } from "../auth/apiKeys";
import { CONSENT_VERSION } from "../auth/consent";
import { buildAuthorizeUrl, exchangeCode, upsertUserFromGithub, startDeviceAuthorization, pollDeviceToken, fetchGithubProfile } from "../auth/github";

export function mountAuthRoutes(app: OpenAPIHono) {
  app.post("/auth/keys", requireAuth(), async (c) => {
    const { db } = c.get("deps");
    const body = await c.req.json<{ name?: string }>().catch(() => ({}) as { name?: string });
    const created = await createApiKey(db, c.get("userId"), body.name ?? "api key");
    return c.json(created, 201);
  });

  app.get("/auth/keys", requireAuth(), async (c) => {
    const { db } = c.get("deps");
    const keys = await db
      .select({
        id: schema.apiKeys.id, name: schema.apiKeys.name, prefix: schema.apiKeys.prefix,
        createdAt: schema.apiKeys.createdAt, lastUsedAt: schema.apiKeys.lastUsedAt, revoked: schema.apiKeys.revoked,
      })
      .from(schema.apiKeys)
      .where(eq(schema.apiKeys.userId, c.get("userId")));
    return c.json({ keys });
  });

  app.delete("/auth/keys/:id", requireAuth(), async (c) => {
    const { db } = c.get("deps");
    const rows = await db
      .update(schema.apiKeys).set({ revoked: true })
      .where(and(eq(schema.apiKeys.id, c.req.param("id")), eq(schema.apiKeys.userId, c.get("userId"))))
      .returning({ id: schema.apiKeys.id });
    return rows.length ? c.body(null, 204) : c.json({ error: "not found" }, 404);
  });

  app.post("/auth/github", (c) => {
    const { env } = c.get("deps");
    const state = crypto.randomUUID();
    return c.json({ authorizeUrl: buildAuthorizeUrl(env, state), state });
  });

  app.get("/auth/github/callback", async (c) => {
    const { env, db } = c.get("deps");
    const code = c.req.query("code");
    if (!code) return c.json({ error: "missing code" }, 400);
    const profile = await exchangeCode(env, code);
    const userId = await upsertUserFromGithub(db, profile);
    return c.json({ userId });
  });

  app.post("/auth/device", async (c) => {
    const { env, githubFetch } = c.get("deps");
    const auth = await startDeviceAuthorization(env, githubFetch);
    return c.json(auth, 200);
  });

  app.post("/auth/device/token", async (c) => {
    const { env, db, githubFetch } = c.get("deps");
    const body = await c.req.json<{ device_code?: string }>().catch(() => ({}) as { device_code?: string });
    if (!body.device_code) return c.json({ error: "missing device_code" }, 400);
    const poll = await pollDeviceToken(env, body.device_code, githubFetch);
    if (poll.status === "pending") return c.json({ pending: true }, 200);
    if (poll.status === "error") return c.json({ error: poll.code }, 400);
    const profile = await fetchGithubProfile(poll.accessToken, githubFetch);
    const userId = await upsertUserFromGithub(db, profile);
    const created = await createApiKey(db, userId, "device-code login");
    return c.json(created, 200);
  });

  const ConsentBody = z.object({ share: z.boolean() });
  app.patch("/auth/consent", requireAuth(), async (c) => {
    const { db } = c.get("deps");
    const parsed = ConsentBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid body", issues: parsed.error.issues }, 400);
    const share = parsed.data.share;
    const consentAt = share ? new Date() : null;
    const consentVersion = share ? CONSENT_VERSION : null;
    await db.update(schema.users)
      .set({ trainingConsentAt: consentAt, trainingConsentVersion: consentVersion })
      .where(eq(schema.users.id, c.get("userId")));
    return c.json({ share, consentVersion, consentAt });
  });
}
