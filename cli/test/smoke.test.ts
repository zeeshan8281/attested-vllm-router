import { describe, expect, it } from "bun:test";
import { run } from "../src/index";

describe("cli entry", () => {
  it("prints help and exits 0 for no args", async () => {
    const out: string[] = [];
    const code = await run([], { log: (s) => out.push(s), error: () => {} });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain("ha —");
  });

  it("prints a version string", async () => {
    const out: string[] = [];
    const code = await run(["version"], { log: (s) => out.push(s), error: () => {} });
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/ha \d+\.\d+\.\d+/);
  });
});
