import { describe, expect, it } from "bun:test";
import { buildApp } from "../src/app";

describe("health", () => {
  it("returns ok", async () => {
    const app = buildApp();
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
