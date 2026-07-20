import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_TARGETS, type AgentTarget } from "./registry";

export function installSkill(deps: { home: string; skillBody: string; targets?: AgentTarget[] }): {
  installed: string[];
  skipped: string[];
} {
  const targets = deps.targets ?? AGENT_TARGETS;
  const installed: string[] = [];
  const skipped: string[] = [];
  for (const t of targets) {
    if (!t.detect(deps.home)) {
      skipped.push(t.id);
      continue;
    }
    const dir = t.skillDir(deps.home);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), deps.skillBody);
    installed.push(t.id);
  }
  return { installed, skipped };
}
