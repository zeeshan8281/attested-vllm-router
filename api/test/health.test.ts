import { describe, expect, it } from "bun:test";
import { buildApp } from "../src/app";

const deps = {
  db: {} as never,
  overlays: { putOverlay: async () => {} },
  traces: { putTrace: async () => {} },
  queue: { enqueue: async () => {} },
  env: {} as never,
};

describe("health", () => {
  it("returns ok", async () => {
    const app = buildApp(deps);
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
