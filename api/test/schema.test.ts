import { describe, expect, it } from "bun:test";
import * as schema from "../src/db/schema";
import { getTableName, isTable } from "drizzle-orm";

describe("schema", () => {
  it("declares every spec table with the exact SQL name", () => {
    const names = new Set(
      Object.values(schema)
        .filter((v: unknown): v is Parameters<typeof getTableName>[0] => isTable(v))
        .map((t) => getTableName(t)),
    );
    for (const expected of [
      "user", "api_key", "model_creator", "model", "provider", "provider_model",
      "provider_model_api_cost", "harness", "versioned_harness", "harness_config",
      "benchmark", "benchmark_task_category", "benchmark_task", "benchmark_variant",
      "benchmark_variant_task", "benchmark_submission", "benchmark_submission_model",
      "benchmark_submission_task", "benchmark_run", "benchmark_task_run",
      "benchmark_result", "benchmark_result_model_cost", "benchmark_task_result",
    ]) {
      expect(names.has(expected)).toBe(true);
    }
  });
});
