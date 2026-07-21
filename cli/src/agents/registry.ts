import { existsSync } from "node:fs";
import { join } from "node:path";

export interface AgentTarget {
  id: string;
  detect: (home: string) => boolean;
  skillDir: (home: string) => string;
}

export const AGENT_TARGETS: AgentTarget[] = [
  { id: "claude", detect: (h) => existsSync(join(h, ".claude")), skillDir: (h) => join(h, ".claude", "skills", "ha") },
  { id: "opencode", detect: (h) => existsSync(join(h, ".config", "opencode")), skillDir: (h) => join(h, ".config", "opencode", "skills", "ha") },
  { id: "codex", detect: (h) => existsSync(join(h, ".codex")), skillDir: (h) => join(h, ".codex", "skills", "ha") },
  { id: "pi", detect: (h) => existsSync(join(h, ".config", "pi")), skillDir: (h) => join(h, ".config", "pi", "skills", "ha") },
];
