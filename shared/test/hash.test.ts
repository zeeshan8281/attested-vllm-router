import { describe, expect, it } from "bun:test";
import { contentHash, sha256Hex } from "../src/index";

describe("shared hash (canonical for api + cli)", () => {
  it("sha256Hex is stable", () => {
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

  it("matches the frozen golden vector (locks the serialization for both api + cli)", () => {
    const golden = "32a6c5e94c7cb9187b73b30886ddbe6e08d3a8e7d79b7865e77d889125e72821";
    expect(contentHash("be cheap", { a: "sa", b: "sb" }, { reviewer: "ra" })).toBe(golden);
  });
});
