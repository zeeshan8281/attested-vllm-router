import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loginDevice, loginApiKey } from "../src/commands/login";
import { logout } from "../src/commands/logout";
import { loadConfig } from "../src/config";
import type { ArenaClient } from "../src/api/client";

function client(tokenAfter: number): ArenaClient {
  let polls = 0;
  return {
    startDevice: async () => ({ device_code: "dc", user_code: "WXYZ-1234", verification_uri: "https://verify", interval: 0, expires_in: 900 }),
    pollDevice: async () => (++polls >= tokenAfter ? { token: "ak_tok", id: "id1", prefix: "ak_" } : { pending: true }),
    setConsent: async () => ({ share: false, consentVersion: null, consentAt: null }),
  } as unknown as ArenaClient;
}

describe("loginDevice", () => {
  it("prints the user code and stores the token", async () => {
    const home = mkdtempSync(join(tmpdir(), "arena-login-"));
    const out: string[] = [];
    const code = await loginDevice({ client: client(2), home, io: { log: (s) => out.push(s), error: () => {} }, sleep: async () => {}, pollLimit: 5 });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("WXYZ-1234");
    expect(loadConfig(home).token).toBe("ak_tok");
  });

  it("returns non-zero if polling never yields a token", async () => {
    const home = mkdtempSync(join(tmpdir(), "arena-login-"));
    const code = await loginDevice({ client: client(999), home, io: { log: () => {}, error: () => {} }, sleep: async () => {}, pollLimit: 3 });
    expect(code).not.toBe(0);
  });
});

describe("loginApiKey / logout", () => {
  it("stores an api key then logout clears it", () => {
    const home = mkdtempSync(join(tmpdir(), "arena-apikey-"));
    loginApiKey({ home, key: "ak_manual", io: { log: () => {}, error: () => {} } });
    expect(loadConfig(home).token).toBe("ak_manual");
    logout(home);
    expect(loadConfig(home).token).toBeUndefined();
  });
});
