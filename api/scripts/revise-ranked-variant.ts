// Ops entrypoint for a ranked-protocol revision against a live DB.
//   DATABASE_URL=postgres://... bun run scripts/revise-ranked-variant.ts \
//     --benchmark terminal_bench \
//     --tasks fix-git,query-optimize,custom-memory-heap-crash,llm-inference-batching-scheduler
// The --tasks list MUST match competition.toml [full].tasks (the worker executes
// the toml list; the DB variant maps names→IDs). After running: re-freeze
// smoke.gate / full.eligibility_bar in competition.toml and the DB baseline via
// scripts/freeze-baseline.mjs (see docs/deploy-runbook.md).
import { createDb } from "../src/db";
import { reviseRankedVariant } from "../src/lib/reviseRankedVariant";

const args = process.argv.slice(2);
const get = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const benchmark = get("--benchmark") ?? "terminal_bench";
const tasksCsv = get("--tasks");
const url = process.env.DATABASE_URL;
if (!tasksCsv || !url) {
  console.error("need --tasks a,b,c and DATABASE_URL");
  process.exit(2);
}

const { db, pool } = createDb(url);
try {
  const result = await reviseRankedVariant(db, {
    benchmark,
    tasks: tasksCsv.split(",").map((t) => t.trim()).filter(Boolean),
  });
  console.log(JSON.stringify(result));
} finally {
  await pool.end();
}
