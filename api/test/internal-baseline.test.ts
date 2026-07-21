import { afterAll, expect, test } from "bun:test";
import { closeLeaderboardApp, patchBaseline, readBaseline, seedBenchmarkVariant } from "./helpers/benchmark";

afterAll(async () => { await closeLeaderboardApp(); });

test("PATCH /internal/baselines freezes the pass-count", async () => {
  const { benchmarkName, variantName } = await seedBenchmarkVariant();
  const res = await patchBaseline(benchmarkName, variantName, { baselinePass: 21 });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, baselinePass: 21 });
  expect(await readBaseline(benchmarkName, variantName)).toBe(21);
});

test("PATCH /internal/baselines re-freeze updates in place (no duplicate)", async () => {
  const { benchmarkName, variantName } = await seedBenchmarkVariant();
  await patchBaseline(benchmarkName, variantName, { baselinePass: 21 });
  const res = await patchBaseline(benchmarkName, variantName, { baselinePass: 42 });
  expect(res.status).toBe(200);
  expect(await readBaseline(benchmarkName, variantName)).toBe(42);
});

test("PATCH /internal/baselines rejects a bad secret", async () => {
  const { benchmarkName, variantName } = await seedBenchmarkVariant();
  const res = await patchBaseline(benchmarkName, variantName, { baselinePass: 21 }, "wrong");
  expect(res.status).toBe(401);
});

test("PATCH /internal/baselines 404 for unknown benchmark", async () => {
  await seedBenchmarkVariant();
  const res = await patchBaseline("no-such-benchmark", "full", { baselinePass: 21 });
  expect(res.status).toBe(404);
});

test("PATCH /internal/baselines 404 for unknown variant", async () => {
  const { benchmarkName } = await seedBenchmarkVariant();
  const res = await patchBaseline(benchmarkName, "no-such-variant", { baselinePass: 21 });
  expect(res.status).toBe(404);
});

test("PATCH /internal/baselines 400 for invalid body", async () => {
  const { benchmarkName, variantName } = await seedBenchmarkVariant();
  const res = await patchBaseline(benchmarkName, variantName, { baselinePass: "nope" } as never);
  expect(res.status).toBe(400);
});
