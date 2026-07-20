import { describe, expect, it } from "bun:test";
import { startDeviceAuthorization, pollDeviceToken } from "../src/auth/github";

const env = { GITHUB_CLIENT_ID: "cid", GITHUB_CLIENT_SECRET: "secret" } as any;

function fakeFetch(body: unknown): typeof fetch {
  return (async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
}

describe("startDeviceAuthorization", () => {
  it("returns GitHub's device authorization shape", async () => {
    const f = fakeFetch({ device_code: "dc", user_code: "WXYZ-1234", verification_uri: "https://github.com/login/device", interval: 5, expires_in: 900 });
    const res = await startDeviceAuthorization(env, f);
    expect(res.user_code).toBe("WXYZ-1234");
    expect(res.device_code).toBe("dc");
  });
});

describe("pollDeviceToken", () => {
  it("maps authorization_pending -> pending", async () => {
    expect(await pollDeviceToken(env, "dc", fakeFetch({ error: "authorization_pending" }))).toEqual({ status: "pending" });
  });
  it("maps slow_down -> pending", async () => {
    expect(await pollDeviceToken(env, "dc", fakeFetch({ error: "slow_down" }))).toEqual({ status: "pending" });
  });
  it("maps access_token -> ok", async () => {
    expect(await pollDeviceToken(env, "dc", fakeFetch({ access_token: "gho_abc" }))).toEqual({ status: "ok", accessToken: "gho_abc" });
  });
  it("maps a terminal error -> error with code", async () => {
    expect(await pollDeviceToken(env, "dc", fakeFetch({ error: "access_denied" }))).toEqual({ status: "error", code: "access_denied" });
  });
});
