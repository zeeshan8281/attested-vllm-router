import { VERSION, type Io } from "../index";
import type { ArenaConfig } from "../config";

export function version(io: Io, cfg: ArenaConfig): void {
  io.log(`ha ${VERSION}`);
  io.log(`api: ${cfg.apiBase}`);
}
