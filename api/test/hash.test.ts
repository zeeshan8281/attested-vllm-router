import { describe, expect, it } from "bun:test";
import { sha256Hex } from "@harness-arena/shared";
import { generateApiKey } from "../src/lib/ids";

// The contentHash/sha256Hex serialization is owned + frozen by @harness-arena/shared
// (see shared/test/hash.test.ts). Here we only cover api-key generation, which
// depends on the shared sha256Hex, so this also exercises the workspace import.
describe("api keys", () => {
  it("generates a token whose hash and prefix match", () => {
    const { token, prefix, hashedKey } = generateApiKey();
    expect(token.startsWith(`arena_${prefix}_`)).toBe(true);
    expect(hashedKey).toBe(sha256Hex(token));
  });
});
