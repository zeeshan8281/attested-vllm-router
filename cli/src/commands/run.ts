import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ArenaClient } from "../api/client";
import type { SubmitRequest } from "../api/types";
import { assemble } from "../assemble";
import { loadConfig } from "../config";
import type { Io } from "../index";
import { maybeUploadTrace } from "../local/trace";
import type { LocalSpawn } from "../local/spawn";
import { parseManifest } from "../manifest";

export async function run(deps: {
  mode: "local" | "lightweight";
  repoRoot: string;
  client: ArenaClient;
  home: string;
  env: Record<string, string | undefined>;
  io: Io;
  spawn: LocalSpawn;
  tasks?: string[];
  trials?: number;
  outDir?: string;
}): Promise<number> {
  const manifest = parseManifest(readFileSync(join(deps.repoRoot, "arena.toml"), "utf8"));
  const cfg = assemble(deps.repoRoot);

  if (deps.mode === "lightweight") {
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
    const { id } = await deps.client.submit(req);
    deps.io.log(`lightweight run queued: ${id}`);
    return 0;
  }

  const providerKey = deps.env.OPENROUTER_API_KEY;
  if (!providerKey) {
    deps.io.error("local run needs your provider key (set OPENROUTER_API_KEY)");
    return 2;
  }
  const outDir = deps.outDir ?? join(deps.repoRoot, ".arena", "out", "latest");
  const { files } = await deps.spawn({
    repoRoot: deps.repoRoot,
    tasks: deps.tasks,
    trials: deps.trials ?? 1,
    outDir,
    model: manifest.target.model,
    benchmark: manifest.target.benchmark,
    harness: manifest.target.harness,
    providerKey,
  });
  deps.io.log(`local run complete: ${outDir}`);
  const stored = loadConfig(deps.home);
  await maybeUploadTrace({
    consentShare: stored.consentShare,
    client: deps.client,
    content_hash: cfg.content_hash,
    benchmark: manifest.target.benchmark,
    variant: manifest.target.variant,
    files,
    io: deps.io,
  });
  return 0;
}
