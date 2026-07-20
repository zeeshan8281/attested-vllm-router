import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ArenaClient } from "../api/client";
import { assemble } from "../assemble";
import type { Io } from "../index";
import { lint, type LintResult } from "../lint";
import { parseManifest } from "../manifest";

export async function runLint(deps: { repoRoot: string; client: ArenaClient; io: Io }): Promise<{ code: number; result: LintResult }> {
  const { repoRoot, client, io } = deps;
  const manifest = parseManifest(readFileSync(join(repoRoot, "arena.toml"), "utf8"));
  const cfg = assemble(repoRoot);
  const catalog = await client.catalog();
  const result = lint(cfg, manifest, catalog);
  for (const w of result.warnings) io.log(`warning: ${w}`);
  for (const e of result.errors) io.error(`error: ${e}`);
  return { code: result.errors.length ? 1 : 0, result };
}
