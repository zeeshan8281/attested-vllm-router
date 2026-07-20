import { loadConfig, saveConfig } from "../config";

export function logout(home: string): void {
  const cfg = loadConfig(home);
  delete cfg.token;
  saveConfig(home, cfg);
}
