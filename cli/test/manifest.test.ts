import { describe, expect, it } from "bun:test";
import { parseManifest, validateAgainstCatalog, type Catalog } from "../src/manifest";

const VALID = `
[target]
benchmark = "terminal-bench-2-1"
variant = "text_only"
harness = "opencode"
harness_version = "latest"
provider = "openrouter"
model = "z-ai/glm-5.2"

[entry]
name = "cheap"
description = "one liner"
`;

const catalog: Catalog = {
  benchmarks: ["terminal-bench-2-1"],
  variants: { "terminal-bench-2-1": ["text_only", "full"] },
  models: ["z-ai/glm-5.2"],
  harnesses: ["opencode"],
};

describe("parseManifest", () => {
  it("parses a valid manifest", () => {
    const m = parseManifest(VALID);
    expect(m.target.benchmark).toBe("terminal-bench-2-1");
    expect(m.target.harness_version).toBe("latest");
    expect(m.entry.name).toBe("cheap");
  });

  it("throws on a missing required field", () => {
    const bad = VALID.replace('model = "z-ai/glm-5.2"', "");
    expect(() => parseManifest(bad)).toThrow();
  });

  it("throws on malformed toml", () => {
    expect(() => parseManifest("[target")).toThrow();
  });
});

describe("validateAgainstCatalog", () => {
  it("returns no errors for a valid manifest", () => {
    expect(validateAgainstCatalog(parseManifest(VALID), catalog)).toEqual([]);
  });

  it("flags unknown model", () => {
    const m = parseManifest(VALID.replace("z-ai/glm-5.2", "foo/unknown"));
    const errs = validateAgainstCatalog(m, catalog);
    expect(errs.some((e) => e.includes("model"))).toBe(true);
  });

  it("flags a variant not offered by the benchmark", () => {
    const m = parseManifest(VALID.replace("text_only", "nope"));
    const errs = validateAgainstCatalog(m, catalog);
    expect(errs.some((e) => e.includes("variant"))).toBe(true);
  });
});
