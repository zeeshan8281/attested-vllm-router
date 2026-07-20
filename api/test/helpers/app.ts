import { buildApp } from "../../src/app";
import type { Deps } from "../../src/deps";
import { withTestDb } from "./db";
import type { OverlayStore } from "../../src/services/s3";
import type { JobQueue, JobMessage } from "../../src/services/sqs";

export function fakeOverlays(): OverlayStore & { calls: unknown[] } {
  const calls: unknown[] = [];
  return { calls, async putOverlay(h, i, s, a) { calls.push({ h, i, s, a }); } };
}
export function fakeQueue(): JobQueue & { jobs: { benchmark: string; job: JobMessage }[] } {
  const jobs: { benchmark: string; job: JobMessage }[] = [];
  return { jobs, async enqueue(benchmark, job) { jobs.push({ benchmark, job }); } };
}

export async function makeTestApp(overrides: Partial<Deps> = {}) {
  const { db, reset, pool } = await withTestDb();
  const deps: Deps = {
    db,
    overlays: overrides.overlays ?? fakeOverlays(),
    queue: overrides.queue ?? fakeQueue(),
    env: overrides.env ?? ({ INTERNAL_API_SECRET: "test-internal" } as never),
    ...overrides,
  };
  const app = buildApp(deps);
  return { app, deps, reset, pool };
}
