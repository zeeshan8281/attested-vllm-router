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
