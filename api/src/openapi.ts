import type { OpenAPIHono } from "@hono/zod-openapi";

export function mountOpenApi(app: OpenAPIHono) {
  app.doc("/openapi.json", {
    openapi: "3.0.0",
    info: { title: "Harness Arena API", version: "0.1.0" },
  });
}
