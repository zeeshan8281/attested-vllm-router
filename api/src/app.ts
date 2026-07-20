import { OpenAPIHono } from "@hono/zod-openapi";
import type { Deps } from "./deps";
import { mountAuthRoutes } from "./routes/auth";
import { mountBenchmarkRoutes } from "./routes/benchmark";
import { mountInternalRoutes } from "./routes/internal";
import { mountTraceRoutes } from "./routes/traces";
import { mountOpenApi } from "./openapi";

export function buildApp(deps: Deps): OpenAPIHono {
  const app = new OpenAPIHono();
  app.use("*", async (c, next) => {
    c.set("deps", deps);
    await next();
  });
  app.get("/health", (c) => c.json({ status: "ok" }));
  mountAuthRoutes(app);
  mountBenchmarkRoutes(app);
  mountInternalRoutes(app, deps.env.INTERNAL_API_SECRET);
  mountTraceRoutes(app);
  mountOpenApi(app);
  return app;
}
