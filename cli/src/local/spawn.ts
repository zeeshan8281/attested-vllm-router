import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface LocalSpawnOpts {
  repoRoot: string;
  tasks?: string[];
  trials: number;
  outDir: string;
  model: string;
  benchmark: string;
  harness: string;
  providerKey: string;
}
export type LocalSpawn = (opts: LocalSpawnOpts) => Promise<{ outDir: string; files: string[] }>;

/** Build the `harbor run` argv. Manifest names pass straight through; the
 *  provider key is never placed here (it goes in the env, by name). */
export function harborRunArgs(opts: LocalSpawnOpts, trialOut: string): string[] {
  // Flag surface is a chosen guess for the user's installed harbor; the maintainer
  // reference (kit/arena.mjs) uses `--agent-import-path`, not `--agent`. Adjust here
  // if validated against a real harbor install. See the design spec's accepted surface.
  const args = ["run", "-d", opts.benchmark, "--agent", opts.harness, "-m", opts.model, "-o", trialOut];
  for (const t of opts.tasks ?? []) args.push("-t", t);
  return args;
}

/** Child env for harbor: inject the provider key by name and point harbor at
 *  the template repo on disk (mirrors the maintainer reference). */
export function harborEnv(baseEnv: Record<string, string | undefined>, opts: LocalSpawnOpts): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) if (v !== undefined) env[k] = v;
  env.OPENROUTER_API_KEY = opts.providerKey;
  env.PI_SUBMISSION_DIR = opts.repoRoot;
  return env;
}

/** Recursively collect every file path under dir (directories excluded),
 *  sorted for stable ordering. Missing dir → []. */
export function collectFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

function have(cmd: string): boolean {
  return spawnSync("which", [cmd], { stdio: "ignore" }).status === 0;
}

export const harborSpawn: LocalSpawn = async (opts) => {
  for (const tool of ["docker", "harbor"]) {
    if (!have(tool)) throw new Error(`local run needs '${tool}' on PATH — install the local toolchain or use --lightweight`);
  }
  for (let trialIndex = 0; trialIndex < opts.trials; trialIndex++) {
    const trialOut = join(opts.outDir, `trial-${trialIndex}-harbor`);
    const r = spawnSync("harbor", harborRunArgs(opts, trialOut), {
      env: harborEnv(process.env, opts),
      stdio: ["ignore", "inherit", "inherit"],
    });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`harbor exited ${r.status}`);
  }
  return { outDir: opts.outDir, files: collectFiles(opts.outDir) };
};
