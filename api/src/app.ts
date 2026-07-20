import { OpenAPIHono } from "@hono/zod-openapi";
import type { Deps } from "./deps";

export function buildApp(deps: Deps): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", async (c, next) => {
    c.set("deps", deps);
    await next();
  });
  app.get("/health", (c) => c.json({ status: "ok" }));
  return app;
}
