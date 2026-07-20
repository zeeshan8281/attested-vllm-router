import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ArenaClient } from "../api/client";
import type { SubmitRequest } from "../api/types";
import { assemble } from "../assemble";
import type { Io } from "../index";
import { parseManifest } from "../manifest";
import { runLint } from "./lint";

export async function submit(deps: { repoRoot: string; client: ArenaClient; io: Io }): Promise<number> {
  const { repoRoot, client, io } = deps;
  const { code } = await runLint({ repoRoot, client, io });
  if (code !== 0) {
    io.error("submit refused: fix lint errors first");
    return code;
  }
  const manifest = parseManifest(readFileSync(join(repoRoot, "arena.toml"), "utf8"));
  const cfg = assemble(repoRoot);
  const req: SubmitRequest = {
    benchmark: manifest.target.benchmark,
    model: manifest.target.model,
    harness: manifest.target.harness,
    harness_version: manifest.target.harness_version,
    variant: manifest.target.variant,
    instruction: cfg.instruction,
    skills: cfg.skills,
    ...(Object.keys(cfg.agents).length ? { agents: cfg.agents } : {}),
  };
  const { id } = await client.submit(req);
  io.log(`submitted: ${id}`);
  return 0;
}
