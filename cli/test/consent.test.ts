import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consent } from "../src/commands/consent";
import { loadConfig } from "../src/config";
import type { ArenaClient } from "../src/api/client";

describe("consent", () => {
  it("sets the local flag and calls the API", async () => {
    const home = mkdtempSync(join(tmpdir(), "arena-consent-"));
    let sent: boolean | undefined;
    const client = { setConsent: async (s: boolean) => { sent = s; return { share: s, consentVersion: "1", consentAt: "now" }; } } as unknown as ArenaClient;
    await consent({ home, client, io: { log: () => {}, error: () => {} }, share: true });
    expect(loadConfig(home).consentShare).toBe(true);
    expect(sent).toBe(true);
  });

  it("prints current state when share is undefined and does not call the API", async () => {
    const home = mkdtempSync(join(tmpdir(), "arena-consent-"));
    let called = false;
    const client = { setConsent: async () => { called = true; return { share: false, consentVersion: null, consentAt: null }; } } as unknown as ArenaClient;
    const out: string[] = [];
    await consent({ home, client, io: { log: (s) => out.push(s), error: () => {} } });
    expect(called).toBe(false);
    expect(out.join("\n").toLowerCase()).toContain("off");
  });
});
