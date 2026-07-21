import { test } from "node:test";
import assert from "node:assert/strict";
import { redact, uploadTraces } from "../src/traces.mjs";

test("redact removes every secret occurrence", () => {
  const out = redact("key=sk-live-abc and again sk-live-abc end", ["sk-live-abc"]);
  assert.equal(out.includes("sk-live-abc"), false);
  assert.equal(out.match(/«REDACTED»/g).length, 2);
});

test("redact ignores empty/undefined secrets", () => {
  assert.equal(redact("hello", ["", undefined, null]), "hello");
});

test("uploadTraces redacts bodies and keys them under contentHash/runId", async () => {
  const puts = [];
  const keys = await uploadTraces({
    s3put: async (bucket, key, body) => { puts.push({ bucket, key, body }); },
    bucket: "traces-raw",
    contentHash: "abc",
    runId: "r1",
    files: ["/out/trial-0/result.json"],
    secrets: ["sk-live-secret"],
    readFileImpl: () => "cost with sk-live-secret inside",
  });
  assert.equal(puts.length, 1);
  assert.equal(puts[0].key, "traces-raw/abc/r1/trial-0/result.json");
  assert.equal(puts[0].body.includes("sk-live-secret"), false);
  assert.ok(keys[0].endsWith("trial-0/result.json"));
});
