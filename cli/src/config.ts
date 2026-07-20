import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface ArenaConfig {
  apiBase: string;
  token?: string;
  consentShare: boolean;
}

const DEFAULTS: ArenaConfig = { apiBase: "https://api.harness-arena.dev", consentShare: false };

export function configPath(home: string): string {
  return join(home, ".config", "arena", "config.json");
}

export function loadConfig(home: string): ArenaConfig {
  const p = configPath(home);
  if (!existsSync(p)) return { ...DEFAULTS };
  return { ...DEFAULTS, ...(JSON.parse(readFileSync(p, "utf8")) as Partial<ArenaConfig>) };
}

export function saveConfig(home: string, c: ArenaConfig): void {
  const p = configPath(home);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(c, null, 2));
}

export function resolveToken(cfg: ArenaConfig, env: Record<string, string | undefined>): string | undefined {
  return env.ARENA_API_KEY ?? cfg.token;
}
