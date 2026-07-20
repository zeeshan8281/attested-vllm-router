import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import type { Env } from "../env";

type DB = NodePgDatabase<typeof schema>;

export function buildAuthorizeUrl(env: Env, state: string): string {
  const u = new URL("https://github.com/login/oauth/authorize");
  u.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  u.searchParams.set("scope", "read:user");
  u.searchParams.set("state", state);
  return u.toString();
}

export async function exchangeCode(env: Env, code: string): Promise<{ login: string; name: string; avatar_url: string; html_url: string }> {
  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code }),
  });
  const { access_token } = (await tokenRes.json()) as { access_token: string };
  const userRes = await fetch("https://api.github.com/user", {
    headers: { authorization: `Bearer ${access_token}`, "user-agent": "harness-arena" },
  });
  return (await userRes.json()) as never;
}

export async function upsertUserFromGithub(
  db: DB,
  profile: { login: string; name: string; avatar_url: string; html_url: string },
): Promise<string> {
  const [existing] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, profile.login)).limit(1);
  if (existing) return existing.id;
  const [row] = await db
    .insert(schema.users)
    .values({ username: profile.login, name: profile.name ?? profile.login, pfp: profile.avatar_url, profileUrl: profile.html_url })
    .returning({ id: schema.users.id });
  return row.id;
}

export interface DeviceAuthorization {
  device_code: string;
  user_code: string;
  verification_uri: string;
  interval: number;
  expires_in: number;
}

export async function startDeviceAuthorization(env: Env, f: typeof fetch = fetch): Promise<DeviceAuthorization> {
  const res = await f("https://github.com/login/device/code", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, scope: "read:user" }),
  });
  return (await res.json()) as DeviceAuthorization;
}

export type DevicePoll =
  | { status: "ok"; accessToken: string }
  | { status: "pending" }
  | { status: "error"; code: string };

export async function pollDeviceToken(env: Env, deviceCode: string, f: typeof fetch = fetch): Promise<DevicePoll> {
  const res = await f("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      device_code: deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
  });
  // GitHub returns HTTP 200 with a JSON `error` field for non-success states.
  const body = (await res.json()) as { access_token?: string; error?: string };
  if (body.access_token) return { status: "ok", accessToken: body.access_token };
  if (body.error === "authorization_pending" || body.error === "slow_down") return { status: "pending" };
  return { status: "error", code: body.error ?? "unknown" };
}

export async function fetchGithubProfile(
  accessToken: string,
  f: typeof fetch = fetch,
): Promise<{ login: string; name: string; avatar_url: string; html_url: string }> {
  const res = await f("https://api.github.com/user", {
    headers: { authorization: `Bearer ${accessToken}`, "user-agent": "harness-arena" },
  });
  return (await res.json()) as never;
}
