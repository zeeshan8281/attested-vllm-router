import { expect, test } from "bun:test";
import * as schema from "../src/db/schema";

test("benchmarkBaselines table is defined with the expected columns", () => {
  expect(schema.benchmarkBaselines).toBeDefined();
  const cols = Object.keys(schema.benchmarkBaselines);
  for (const c of ["id", "benchmarkId", "variantId", "baselinePass", "baselineRunId", "frozenAt"]) {
    expect(cols).toContain(c);
  }
});
