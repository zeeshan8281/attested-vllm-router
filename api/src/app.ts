import { OpenAPIHono } from "@hono/zod-openapi";

export function buildApp(): OpenAPIHono {
  const app = new OpenAPIHono();
  app.get("/health", (c) => c.json({ status: "ok" }));
  return app;
}
