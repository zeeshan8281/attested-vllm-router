import { describe, expect, it } from "bun:test";
import { lint } from "../src/lint";
import type { Catalog, Manifest } from "../src/manifest";

const m: Manifest = {
  target: { benchmark: "tb", variant: "full", harness: "opencode", harness_version: "latest", provider: "openrouter", model: "m" },
  entry: { name: "n", description: "d" },
};
const c: Catalog = { benchmarks: ["tb"], variants: { tb: ["full"] }, models: ["m"], harnesses: ["opencode"] };

describe("lint", () => {
  it("passes a clean config", () => {
    const r = lint({ instruction: "be cheap", skills: {}, agents: {}, content_hash: "x" }, m, c);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("hard-errors on catalog violations", () => {
    const bad: Catalog = { ...c, models: ["other"] };
    const r = lint({ instruction: "be cheap", skills: {}, agents: {}, content_hash: "x" }, m, bad);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it("warns on a baked-in solution marker", () => {
    const r = lint(
      { instruction: "if task == 'fix-git' then run the known solution", skills: {}, agents: {}, content_hash: "x" },
      m,
      c,
    );
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});
