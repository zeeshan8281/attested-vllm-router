import type { Io } from "../index";

export function clone(deps: {
  git: (args: string[]) => number;
  dir?: string;
  templateRepo: string;
  io: Io;
  catalogRevision?: string;
  repoRevision?: string;
}): number {
  const args = deps.dir ? ["clone", deps.templateRepo, deps.dir] : ["clone", deps.templateRepo];
  const code = deps.git(args);
  if (code !== 0) {
    deps.io.error("git clone failed");
    return code;
  }
  if (deps.repoRevision && deps.catalogRevision && deps.repoRevision !== deps.catalogRevision) {
    deps.io.log(`warning: template revision ${deps.repoRevision} is stale vs current ${deps.catalogRevision}`);
  }
  deps.io.log("cloned template — run `arena login`, then edit AGENTS.md / skills / agents");
  return 0;
}

// The directory a bare `git clone <url>` produces: the repo name minus a trailing .git.
export function clonedDirName(templateRepo: string, dir?: string): string {
  if (dir) return dir;
  const tail = templateRepo.replace(/\/+$/, "").split("/").pop() ?? "template";
  return tail.replace(/\.git$/, "");
}

// Best-effort short revision of a git working tree; returns undefined if the reader
// fails (not a repo, git absent). Never throws.
export function gitRevision(dir: string, revRun: (args: string[]) => string | undefined): string | undefined {
  try {
    const out = revRun(["-C", dir, "rev-parse", "HEAD"]);
    return out ? out.trim() : undefined;
  } catch {
    return undefined;
  }
}
