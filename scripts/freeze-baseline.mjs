#!/usr/bin/env node
// Freeze the baseline pass-count in the DB via the authenticated internal route.
//   node scripts/freeze-baseline.mjs --benchmark terminal_bench --variant <name> \
//     --pass <N> [--run-id <uuid>]
// Requires ARENA_API_BASE and INTERNAL_API_SECRET in env.
const args = process.argv.slice(2);
const get = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const benchmark = get("--benchmark") ?? "terminal_bench";
const variant = get("--variant");
const pass = Number(get("--pass"));
const runId = get("--run-id");
const base = process.env.ARENA_API_BASE;
const secret = process.env.INTERNAL_API_SECRET;
if (!variant || !Number.isFinite(pass) || !base || !secret) {
  console.error("need --variant --pass and ARENA_API_BASE + INTERNAL_API_SECRET");
  process.exit(2);
}
const res = await fetch(`${base}/internal/baselines/${benchmark}/${variant}`, {
  method: "PATCH",
  headers: { "content-type": "application/json", "x-internal-secret": secret },
  body: JSON.stringify({ baselinePass: pass, ...(runId ? { baselineRunId: runId } : {}) }),
});
console.log(res.status, await res.text());
process.exit(res.ok ? 0 : 1);
