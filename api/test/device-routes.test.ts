import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { makeTestApp } from "./helpers/app";
import { resolveApiKey } from "../src/auth/apiKeys";

let t: Awaited<ReturnType<typeof makeTestApp>>;
afterAll(async () => { await t.pool.end(); });

// Fake GitHub: device/code then a pending poll, then a token; /user returns a profile.
function githubSeq(): typeof fetch {
  let polls = 0;
  return (async (url: string) => {
    const u = String(url);
    if (u.includes("/login/device/code")) {
      return new Response(JSON.stringify({ device_code: "dc", user_code: "WXYZ-1234", verification_uri: "https://github.com/login/device", interval: 0, expires_in: 900 }), { status: 200 });
    }
    if (u.includes("/login/oauth/access_token")) {
      polls += 1;
      return new Response(JSON.stringify(polls < 2 ? { error: "authorization_pending" } : { access_token: "gho_x" }), { status: 200 });
    }
    if (u.includes("api.github.com/user")) {
      return new Response(JSON.stringify({ login: "ada", name: "Ada", avatar_url: "a", html_url: "h" }), { status: 200 });
    }
    throw new Error(`unexpected url ${u}`);
  }) as unknown as typeof fetch;
}

describe("device-code routes", () => {
  beforeAll(async () => { t = await makeTestApp({ githubFetch: githubSeq() }); });
  beforeEach(async () => { await t.reset(); });

  it("POST /auth/device returns the user code", async () => {
    const res = await t.app.request("/auth/device", { method: "POST" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).user_code).toBe("WXYZ-1234");
  });

  it("POST /auth/device/token: pending then token that resolves + upserts the user", async () => {
    const pending = await t.app.request("/auth/device/token", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device_code: "dc" }),
    });
    expect(((await pending.json()) as any).pending).toBe(true);

    const ok = await t.app.request("/auth/device/token", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device_code: "dc" }),
    });
    expect(ok.status).toBe(200);
    const { token } = (await ok.json()) as any;
    expect(token).toContain("arena_");
    const userId = await resolveApiKey(t.deps.db, `Bearer ${token}`);
    expect(userId).toBeTruthy();
  });
});
