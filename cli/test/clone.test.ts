import { describe, expect, it } from "bun:test";
import { clone, clonedDirName, gitRevision } from "../src/commands/clone";

describe("clone", () => {
  it("invokes git clone and warns on stale revision", () => {
    const calls: string[][] = [];
    const out: string[] = [];
    const code = clone({
      git: (a) => { calls.push(a); return 0; },
      templateRepo: "https://github.com/harness-arena/template",
      io: { log: (s) => out.push(s), error: () => {} },
      catalogRevision: "r2",
      repoRevision: "r1",
    });
    expect(code).toBe(0);
    expect(calls[0][0]).toBe("clone");
    expect(out.join("\n").toLowerCase()).toContain("stale");
  });

  it("passes the target dir and returns git's non-zero code on failure", () => {
    const calls: string[][] = [];
    const code = clone({
      git: (a) => { calls.push(a); return 128; },
      dir: "mine",
      templateRepo: "url",
      io: { log: () => {}, error: () => {} },
    });
    expect(code).toBe(128);
    expect(calls[0]).toEqual(["clone", "url", "mine"]);
  });
});

describe("clonedDirName", () => {
  it("uses the explicit dir when given", () => {
    expect(clonedDirName("https://github.com/x/harness-arena-template", "mine")).toBe("mine");
  });
  it("derives the dir from the repo name, stripping .git", () => {
    expect(clonedDirName("https://github.com/x/harness-arena-template.git")).toBe("harness-arena-template");
    expect(clonedDirName("git@github.com:x/tmpl")).toBe("tmpl");
  });
});

describe("gitRevision", () => {
  it("returns the trimmed HEAD sha", () => {
    expect(gitRevision("d", () => "abc123\n")).toBe("abc123");
  });
  it("returns undefined when the reader yields nothing or throws", () => {
    expect(gitRevision("d", () => undefined)).toBeUndefined();
    expect(gitRevision("d", () => { throw new Error("no git"); })).toBeUndefined();
  });
});
