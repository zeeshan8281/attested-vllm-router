import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packageTrace, maybeUploadTrace } from "../src/local/trace";
import type { ArenaClient } from "../src/api/client";

describe("trace", () => {
  it("base64-encodes files", () => {
    const d = mkdtempSync(join(tmpdir(), "arena-trace-"));
    const f = join(d, "t.json");
    writeFileSync(f, "hello");
    const packed = packageTrace([f]);
    expect(packed[0].name).toBe("t.json");
    expect(Buffer.from(packed[0].content_base64, "base64").toString()).toBe("hello");
  });

  it("uploads nothing when consent is off", async () => {
    let called = false;
    const client = { uploadTrace: async () => { called = true; return { accepted: 1 }; } } as unknown as ArenaClient;
    await maybeUploadTrace({ consentShare: false, client, content_hash: "h", benchmark: "tb", variant: "full", files: [], io: { log: () => {}, error: () => {} } });
    expect(called).toBe(false);
  });

  it("warns but does not throw when upload fails", async () => {
    const d = mkdtempSync(join(tmpdir(), "arena-trace-"));
    const f = join(d, "t.json");
    writeFileSync(f, "x");
    const client = { uploadTrace: async () => { throw new Error("network"); } } as unknown as ArenaClient;
    const errs: string[] = [];
    await maybeUploadTrace({ consentShare: true, client, content_hash: "h", benchmark: "tb", variant: "full", files: [f], io: { log: () => {}, error: (s) => errs.push(s) } });
    expect(errs.join("\n")).toContain("trace upload");
  });
});
