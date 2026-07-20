import { describe, expect, it } from "bun:test";
import { contentHash, sha256Hex } from "../src/lib/hash";
import { generateApiKey } from "../src/lib/ids";

describe("hash", () => {
  it("sha256 is stable", () => {
    expect(sha256Hex("abc")).toBe(sha256Hex("abc"));
    expect(sha256Hex("abc")).not.toBe(sha256Hex("abd"));
  });

  it("contentHash is independent of skill/agent key order", () => {
    const a = contentHash("inst", { b: "2", a: "1" }, { y: "9", x: "8" });
    const b = contentHash("inst", { a: "1", b: "2" }, { x: "8", y: "9" });
    expect(a).toBe(b);
  });

  it("contentHash changes when any overlay part changes", () => {
    expect(contentHash("x", {}, {})).not.toBe(contentHash("y", {}, {}));
    expect(contentHash("x", {}, {})).not.toBe(contentHash("x", { s: "1" }, {}));
    expect(contentHash("x", {}, {})).not.toBe(contentHash("x", {}, { a: "1" }));
  });
});

describe("api keys", () => {
  it("generates a token whose hash and prefix match", () => {
    const { token, prefix, hashedKey } = generateApiKey();
    expect(token.startsWith(`arena_${prefix}_`)).toBe(true);
    expect(hashedKey).toBe(sha256Hex(token));
  });
});
