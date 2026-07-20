import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, saveConfig, resolveToken } from "../src/config";

describe("config", () => {
  it("returns defaults when no file exists", () => {
    const home = mkdtempSync(join(tmpdir(), "arena-cfg-"));
    const c = loadConfig(home);
    expect(c.consentShare).toBe(false);
    expect(c.apiBase).toContain("http");
  });

  it("round-trips a saved config", () => {
    const home = mkdtempSync(join(tmpdir(), "arena-cfg-"));
    saveConfig(home, { apiBase: "https://x", token: "t", consentShare: true });
    const c = loadConfig(home);
    expect(c.token).toBe("t");
    expect(c.consentShare).toBe(true);
  });

  it("prefers ARENA_API_KEY over stored token", () => {
    expect(resolveToken({ apiBase: "x", token: "stored", consentShare: false }, { ARENA_API_KEY: "envkey" })).toBe("envkey");
    expect(resolveToken({ apiBase: "x", token: "stored", consentShare: false }, {})).toBe("stored");
  });
});
