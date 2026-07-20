import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ArenaClient } from "../api/client";
import type { Io } from "../index";

export async function fork(deps: { client: ArenaClient; id: string; repoRoot: string; io: Io }): Promise<number> {
  const { client, id, repoRoot, io } = deps;
  const cfg = await client.fetchConfig(id);

  writeFileSync(join(repoRoot, "AGENTS.md"), cfg.instruction);
  for (const [name, body] of Object.entries(cfg.skills)) {
    const dir = join(repoRoot, "skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), body);
  }
  const agentsDir = join(repoRoot, "agents");
  if (Object.keys(cfg.agents).length) mkdirSync(agentsDir, { recursive: true });
  for (const [name, body] of Object.entries(cfg.agents)) {
    writeFileSync(join(agentsDir, `${name}.md`), body);
  }

  const manifestPath = join(repoRoot, "arena.toml");
  const toml = readFileSync(manifestPath, "utf8").replace(
    /harness_version\s*=\s*"[^"]*"/,
    `harness_version = "${cfg.harness_version}"`,
  );
  writeFileSync(manifestPath, toml);

  io.log(`forked ${id} into ${repoRoot}`);
  return 0;
}
