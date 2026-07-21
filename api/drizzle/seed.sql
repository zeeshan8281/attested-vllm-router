-- Production catalog + baseline seed for the terminal_bench ranked benchmark.
--
-- Closes spec D4: a fresh Aurora bootstrap has no catalog rows (migration 0000
-- creates schema only). This seed inserts, idempotently:
--   1. the `terminal_bench` benchmark
--   2. its ranked variant `full` (is_ranked = true)
--   3. the 4 scored ranked task rows (competition.toml [full].tasks)
--   4. the benchmark_variant_task join for the ranked variant
--   5. an UNFROZEN baseline row (baseline_pass = -1 sentinel) for
--      (terminal_bench, full). The baseline probe (WS-B Task 6/7) overwrites
--      baseline_pass with the frozen absolute pass count.
--
-- Every statement uses ON CONFLICT DO NOTHING against the schema's unique
-- constraints, so running this seed twice yields exactly one of each row.
--
-- DEPLOY INVOCATION: the WS-F one-shot migration task must run
--   bun run db:migrate   (apply schema)
--   bun run db:seed       (this file: catalog + baseline sentinel)
-- in that order. db:seed is a no-op on an already-seeded database.
--
-- Task source of truth: competition.toml [full].tasks (the bounded 4-task
-- minimal ranked protocol; spec docs/superpowers/specs/
-- 2026-07-21-minimal-ranked-protocol-design.md). The 84-task audit pool lives
-- in competition/anti-abuse/task-ids.txt. Protocol REVISIONS on an existing DB
-- use api/scripts/revise-ranked-variant.ts, not this seed.

-- 1. Benchmark ------------------------------------------------------------
INSERT INTO benchmark (name, github_url, research_url)
VALUES (
  'terminal_bench',
  'https://github.com/laude-institute/terminal-bench',
  'https://www.tbench.ai'
)
ON CONFLICT (name) DO NOTHING;

-- 2. Ranked variant -------------------------------------------------------
INSERT INTO benchmark_variant (benchmark_id, name, is_ranked)
SELECT b.id, 'full', true
FROM benchmark b
WHERE b.name = 'terminal_bench'
ON CONFLICT (benchmark_id, name) DO NOTHING;

-- 3. Ranked task rows (the 4 scored tasks; must match competition.toml [full].tasks)
INSERT INTO benchmark_task (benchmark_id, name)
SELECT b.id, t.name
FROM benchmark b
CROSS JOIN (
  VALUES
    ('fix-git'), ('query-optimize'), ('custom-memory-heap-crash'),
    ('llm-inference-batching-scheduler')
) AS t(name)
WHERE b.name = 'terminal_bench'
ON CONFLICT (benchmark_id, name) DO NOTHING;

-- 4. Ranked variant -> task join (scoped to the ranked names: archived
--    variants may leave other benchmark_task rows behind)
INSERT INTO benchmark_variant_task (variant_id, task_id)
SELECT v.id, tk.id
FROM benchmark b
JOIN benchmark_variant v ON v.benchmark_id = b.id AND v.name = 'full'
JOIN benchmark_task tk ON tk.benchmark_id = b.id
  AND tk.name IN ('fix-git', 'query-optimize', 'custom-memory-heap-crash',
                  'llm-inference-batching-scheduler')
WHERE b.name = 'terminal_bench'
ON CONFLICT (variant_id, task_id) DO NOTHING;

-- 5. Unfrozen baseline sentinel -------------------------------------------
-- baseline_pass = -1 marks the ranked variant as unfrozen; the baseline probe
-- overwrites it with the frozen count.
INSERT INTO benchmark_baseline (benchmark_id, variant_id, baseline_pass)
SELECT b.id, v.id, -1
FROM benchmark b
JOIN benchmark_variant v ON v.benchmark_id = b.id AND v.is_ranked = true
WHERE b.name = 'terminal_bench'
ON CONFLICT (benchmark_id, variant_id) DO NOTHING;
