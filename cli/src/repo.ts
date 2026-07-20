import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

export class RepoContextError extends Error {}

export function findRepoRoot(cwd: string): string {
  let dir = cwd;
  for (;;) {
    if (existsSync(join(dir, "arena.toml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new RepoContextError("run inside a cloned template repo, or `arena clone` first");
    dir = parent;
  }
}
