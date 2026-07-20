import type { ArenaClient } from "../api/client";
import { loadConfig, saveConfig } from "../config";
import type { Io } from "../index";

export async function consent(deps: { home: string; client: ArenaClient; io: Io; share?: boolean }): Promise<number> {
  const cfg = loadConfig(deps.home);
  if (deps.share === undefined) {
    deps.io.log(`trace sharing: ${cfg.consentShare ? "on" : "off"}`);
    return 0;
  }
  cfg.consentShare = deps.share;
  saveConfig(deps.home, cfg);
  await deps.client.setConsent(deps.share);
  deps.io.log(`trace sharing ${deps.share ? "enabled" : "disabled"}`);
  return 0;
}
