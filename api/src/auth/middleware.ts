import { createMiddleware } from "hono/factory";
import { resolveApiKey } from "./apiKeys";

export function requireAuth() {
  return createMiddleware(async (c, next) => {
    const deps = c.get("deps");
    const userId = await resolveApiKey(deps.db, c.req.header("authorization"));
    if (!userId) return c.json({ error: "unauthorized" }, 401);
    c.set("userId", userId);
    await next();
  });
}

export function requireWorker(secret: string) {
  return createMiddleware(async (c, next) => {
    if (c.req.header("x-internal-secret") !== secret) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  });
}
