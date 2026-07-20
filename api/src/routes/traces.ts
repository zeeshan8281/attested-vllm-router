import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema";
import { requireAuth } from "../auth/middleware";

const TraceBody = z.object({
  content_hash: z.string(),
  benchmark: z.string(),
  variant: z.string(),
  files: z.array(z.object({ name: z.string(), content_base64: z.string() })),
});

export function mountTraceRoutes(app: OpenAPIHono) {
  app.post("/traces", requireAuth(), async (c) => {
    const { db, traces } = c.get("deps");
    const [user] = await db
      .select({ consentAt: schema.users.trainingConsentAt })
      .from(schema.users)
      .where(eq(schema.users.id, c.get("userId")))
      .limit(1);
    if (!user?.consentAt) return c.json({ error: "consent required" }, 403);

    const parsed = TraceBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid body", issues: parsed.error.issues }, 400);
    const { content_hash, files } = parsed.data;

    for (const f of files) {
      await traces.putTrace(c.get("userId"), content_hash, f.name, Buffer.from(f.content_base64, "base64"));
    }
    return c.json({ accepted: files.length }, 200);
  });
}
