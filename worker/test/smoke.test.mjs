import { test } from "node:test";
import assert from "node:assert/strict";
import { requiredEnv } from "../src/index.mjs";

test("requiredEnv lists the worker's mandatory env vars", () => {
  assert.deepEqual(
    requiredEnv(),
    ["ARENA_API_BASE", "INTERNAL_API_SECRET", "OPENROUTER_MANAGEMENT_KEY", "OVERLAY_BUCKET", "TRACES_RAW_BUCKET", "QUEUE_URL", "AWS_REGION"],
  );
});
