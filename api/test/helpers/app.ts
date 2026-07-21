import { buildApp } from "../../src/app";
import type { Deps } from "../../src/deps";
import { withTestDb } from "./db";
import type { OverlayStore } from "../../src/services/s3";
import type { TraceStore } from "../../src/services/trace";
import type { JobQueue, JobMessage } from "../../src/services/sqs";

export function fakeOverlays(): OverlayStore & { calls: unknown[] } {
  const calls: unknown[] = [];
  return { calls, async putOverlay(h, i, s, a) { calls.push({ h, i, s, a }); } };
}
export function fakeQueue(): JobQueue & { jobs: { benchmark: string; job: JobMessage }[] } {
  const jobs: { benchmark: string; job: JobMessage }[] = [];
  return { jobs, async enqueue(benchmark, job) { jobs.push({ benchmark, job }); } };
}
export function fakeTraces(): TraceStore & { calls: { userId: string; contentHash: string; name: string; body: Buffer }[] } {
  const calls: { userId: string; contentHash: string; name: string; body: Buffer }[] = [];
  return { calls, async putTrace(userId, contentHash, name, body) { calls.push({ userId, contentHash, name, body }); } };
}

export async function makeTestApp(overrides: Partial<Deps> = {}) {
  const { db, reset, pool } = await withTestDb();
  const deps: Deps = {
    db,
    overlays: overrides.overlays ?? fakeOverlays(),
    traces: overrides.traces ?? fakeTraces(),
    queue: overrides.queue ?? fakeQueue(),
    env: overrides.env ?? ({ INTERNAL_API_SECRET: "test-internal", ANTHROPIC_API_KEY: "test-anthropic" } as never),
    // Default the anti-abuse judge to clean so POST /benchmark tests never hit the
    // real Anthropic API. Tests that exercise the gate inject their own judge.
    judge: overrides.judge ?? (async () => ({ verdict: "clean", confidence: 1, reasons: [] })),
    ...overrides,
  };
  const app = buildApp(deps);
  return { app, deps, reset, pool };
}
