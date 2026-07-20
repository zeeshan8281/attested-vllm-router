import type { ArenaClient } from "../api/client";
import { loadConfig, saveConfig } from "../config";
import type { Io } from "../index";

export async function loginDevice(deps: {
  client: ArenaClient;
  home: string;
  io: Io;
  sleep: (ms: number) => Promise<void>;
  pollLimit: number;
}): Promise<number> {
  const { client, home, io, sleep, pollLimit } = deps;
  const start = await client.startDevice();
  io.log(`To authorize, visit ${start.verification_uri} and enter code: ${start.user_code}`);
  for (let i = 0; i < pollLimit; i++) {
    const res = await client.pollDevice(start.device_code);
    if ("token" in res) {
      const cfg = loadConfig(home);
      cfg.token = res.token;
      saveConfig(home, cfg);
      await client.setConsent(cfg.consentShare);
      io.log("logged in");
      return 0;
    }
    await sleep(start.interval * 1000);
  }
  io.error("login timed out");
  return 1;
}

export function loginApiKey(deps: { home: string; key: string; io: Io }): number {
  const cfg = loadConfig(deps.home);
  cfg.token = deps.key;
  saveConfig(deps.home, cfg);
  deps.io.log("stored API key");
  return 0;
}
