// Bundled demo data (compiled into the app, no network). Used as the fallback when the DB
// isn't wired, so the preview never SSR-fetches its own origin (which deadlocks on Vercel).
import leaderboard from "./demo/leaderboard.json";
import runs from "./demo/runs.json";
import harness from "./demo/harness.json";
import type { Leaderboard, RunResult, HarnessBundle } from "./arena";

export const demoLeaderboard = (): Leaderboard => leaderboard as unknown as Leaderboard;
export const demoRun = (id: string): RunResult | null =>
  ((runs as Record<string, unknown>)[id] ?? null) as RunResult | null;
export const demoHarness = (author: string): HarnessBundle | null =>
  ((harness as Record<string, unknown>)[author] ?? null) as HarnessBundle | null;
