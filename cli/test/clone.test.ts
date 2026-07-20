import { describe, expect, it } from "bun:test";
import { clone } from "../src/commands/clone";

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
