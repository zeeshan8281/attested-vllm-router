import { describe, expect, it } from "bun:test";
import { run as cli } from "../src/index";

describe("dispatch", () => {
  it("prints help for no args", async () => {
    const out: string[] = [];
    const code = await cli([], { log: (s) => out.push(s), error: () => {} });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("arena —");
  });

  it("unknown command exits non-zero", async () => {
    const code = await cli(["frobnicate"], { log: () => {}, error: () => {} });
    expect(code).toBe(1);
  });

  it("version prints a semver and the api base", async () => {
    const out: string[] = [];
    const code = await cli(["version"], { log: (s) => out.push(s), error: () => {} });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/arena \d+\.\d+\.\d+/);
    expect(out.join("\n")).toContain("api:");
  });

  it("lint outside a template repo prints a context error and exits 1", async () => {
    // cwd is the cli package dir (no arena.toml above tmp); force via env HOME/cwd override not needed:
    // findRepoRoot walks up from process.cwd(); the cli worktree has no arena.toml, so this errors.
    const errs: string[] = [];
    const code = await cli(["lint"], { log: () => {}, error: (s) => errs.push(s) });
    expect(code).toBe(1);
    expect(errs.join("\n").toLowerCase()).toContain("template repo");
  });
});
