import { spawnSync } from "node:child_process";

export interface LocalSpawnOpts {
  repoRoot: string;
  tasks?: string[];
  trials: number;
  outDir: string;
  model: string;
  providerKey: string;
}
export type LocalSpawn = (opts: LocalSpawnOpts) => Promise<{ outDir: string; files: string[] }>;

function have(cmd: string): boolean {
  return spawnSync("which", [cmd], { stdio: "ignore" }).status === 0;
}

export const harborSpawn: LocalSpawn = async () => {
  for (const tool of ["docker", "harbor"]) {
    if (!have(tool)) throw new Error(`local run needs '${tool}' on PATH — install the local toolchain or use --lightweight`);
  }
  // Real invocation is validated live (needs Docker + provider key); the seam is
  // injected in tests. Shape mirrors the harbor+pi harness output layout.
  throw new Error("harborSpawn requires a live environment; injected in tests");
};
