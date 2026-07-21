import { test } from "node:test";
import assert from "node:assert/strict";
import { handleJob, listFilesRecursive } from "../src/handle.mjs";

test("handleJob runs the pipeline and reports a completed result", async () => {
  const calls = { started: 0, patched: null, upload: null, overlay: false, ran: false };
  const env = {
    ARENA_API_BASE: "http://api", INTERNAL_API_SECRET: "s", OPENROUTER_MANAGEMENT_KEY: "mgmt-key",
    OVERLAY_BUCKET: "ov", TRACES_RAW_BUCKET: "tr", QUEUE_URL: "q", AWS_REGION: "us-east-1",
  };
  const seams = {
    getSubmission: async () => ({
      model: "z-ai/glm-5.2",
      tasks: [{ id: "id-a", name: "task-a" }],
      contentHash: "abc123",
      // name↔providerModelId mapping the worker uses to translate cost slugs → UUID FK.
      models: [{ role: "primary", providerModelId: "uuid-primary", name: "z-ai/glm-5.2" }],
    }),
    markStarted: async () => { calls.started += 1; },
    reconstructOverlay: async () => { calls.overlay = true; return { dir: "/tmp/sub", files: ["/tmp/sub/AGENTS.md"] }; },
    loadConfig: () => ({ full: { concurrency: 16, agent_timeout_multiplier: 1, wall_timeout_seconds: 60 } }),
    runJob: async () => {
      calls.ran = true;
      return {
        median_pass_count: 1, median_billed_usd: 0.5,
        trials: [{ pass_vector: { "task-a": true } }],
        validity: { voided: false },
        model_costs: [{ provider_model_id: "z-ai/glm-5.2", cost_usd: 0.5, input_tokens: 10, output_tokens: 5, cache_read_tokens: 0 }],
        __cappedKey: "sk-capped-run-key",
      };
    },
    // Simulate Harbor run outputs written under outRoot (transcripts + result.json).
    listFilesRecursive: () => ["/tmp/out/trial-0/result.json", "/tmp/out/trial-0/agent/pi-output.jsonl"],
    uploadTraces: async (args) => { calls.upload = args; return ["k"]; },
    patchRun: async ({ body }) => { calls.patched = body; },
  };
  await handleJob(env, { submissionId: "s1", runId: "r1" }, seams);
  assert.equal(calls.started, 1);
  assert.ok(calls.overlay && calls.ran);

  // Uploads BOTH overlay inputs AND the Harbor run output files (transcripts) — the run
  // transcripts were previously never collected (IMPORTANT-2).
  assert.deepEqual(calls.upload.files, [
    "/tmp/sub/AGENTS.md",
    "/tmp/out/trial-0/result.json",
    "/tmp/out/trial-0/agent/pi-output.jsonl",
  ]);
  // The per-run capped inference key AND the management key are in the redaction set so
  // neither egresses to S3 if a transcript captured them (IMPORTANT-3 / secret-egress FU-1).
  assert.ok(calls.upload.secrets.includes("mgmt-key"));
  assert.ok(calls.upload.secrets.includes("sk-capped-run-key"));

  assert.equal(calls.patched.completed, true);
  assert.equal(calls.patched.result.score, 1);
  // model_costs slug translated to the provider_model UUID (CRITICAL-1).
  assert.deepEqual(calls.patched.modelCosts, [
    { providerModelId: "uuid-primary", costUsd: "0.5", inputTokens: 10, outputTokens: 5, cacheReadTokens: 0 },
  ]);
});

test("listFilesRecursive walks nested dirs and returns absolute file paths (sorted)", () => {
  const tree = {
    "/out": [{ name: "trial-0", isDirectory: () => true }, { name: "run.json", isDirectory: () => false }],
    "/out/trial-0": [{ name: "result.json", isDirectory: () => false }, { name: "agent", isDirectory: () => true }],
    "/out/trial-0/agent": [{ name: "pi-output.jsonl", isDirectory: () => false }],
  };
  const readdir = (dir) => tree[dir] ?? (() => { throw new Error("ENOENT"); })();
  const files = listFilesRecursive("/out", readdir);
  assert.deepEqual(files, [
    "/out/run.json",
    "/out/trial-0/agent/pi-output.jsonl",
    "/out/trial-0/result.json",
  ]);
});

test("listFilesRecursive returns [] for a missing directory", () => {
  const files = listFilesRecursive("/does-not-exist", () => { throw new Error("ENOENT"); });
  assert.deepEqual(files, []);
});
