# Harness Arena — Design Review & Alternative Architecture

> A research-backed review of the Harness Arena design, plus a proposed alternative
> structure. Every quantitative claim below was fact-checked against primary sources
> (adversarial multi-vote verification); confidence and corrections are marked inline.

---

## TL;DR

The design is **sound in spirit** — the core premise (compete on the harness, score in
dollars) is well supported by the literature. Three changes are needed before build:

1. **Add a held-out task split.** Public tasks + text-submitted harnesses = overfitting by
   construction. This is the single most important gap and it's the best-evidenced finding.
2. **Reframe the pitch** around *"the harness drives cost and variance at a fixed pass-count,"*
   not *"harness beats model."*
3. **Treat `sm`/`md` tiers as iteration-only.** The subset-selection evidence is validated for
   *pass-rank*, not *cost-rank* — so a cheap subset can guide tuning but must not feed the board.

Structurally, the biggest simplification: collapse the near-duplicate `benchmark` and
`submission` concepts into **one `Run` entity with a `grade`** (lightweight vs official), and
make official entries flow through a **GitHub PR** rather than an API upload.

---

## 1. Research basis

Everything in this review traces to these verified findings. Confidence is from adversarial
verification (claims needed to survive refutation votes).

| # | Finding | Effect | Confidence | Source |
|---|---------|--------|-----------|--------|
| R1 | Harness dominates model as a source of variance (model held fixed, harness swapped) | **7.80×** — harness var 18.48 vs model var 2.37 pp²; **6 of 9 ranking reversals** | High | [2605.23950] |
| R2 | Harness effects are real & config-level across many trajectories | 5,194 trajectories, 106 tasks | High | Harness-Bench [2605.27922] |
| R3 | Terminal-Bench 2.0 shape | **89 binary pass/fail tasks** (curated from 229), **Terminus 2** harness | High | [tbench.ai], [2601.11868] |
| R4 | Cost must be scored with accuracy | Simple baselines **Pareto-dominate at ~55× lower cost** (~93% @ ~$2.45 vs ~88% @ ~$134.50); joint opt cuts cost 53%/41% at equal accuracy | High | *AI Agents That Matter* [2407.01502] |
| R5 | Public benchmarks without holdout produce overfit agents | Verbatim: "fragile agents that overfit"; many benchmarks have inadequate/no holdout | High | [2407.01502] |
| R6 | Mid-range difficulty subset preserves rank cheaply | Keep tasks with pass rate **∈ [0.30, 0.70]** (IRT) → cuts tasks **44–70% (median 58%)**, rank fidelity **ρ 0.90–0.96**; **absolute scores degrade (R² 0.90→0.54)** | High* | Efficient Benchmarking [2603.23749] |

\* Single-authored preprint — weight accordingly.

**Corrections to earlier snippet-based claims (flagged for honesty):**

- The "harness shifts performance 10–40 points" figure I cited earlier is **unverified and not
  in Harness-Bench**. The correct, citable magnitude is the **7.80× variance ratio** (R1), which
  comes from a *sibling* paper (2605.23950), not Harness-Bench (2605.27922).
- Earlier subset numbers ("15–25 tasks, ρ>0.9, 80% cost cut") were **wrong**. Real mechanism and
  numbers are in R6.
- **Do not publish specific Terminal-Bench toppers** — the "Codex+GPT-5.2 62.9% / Terminus 2 +
  Opus 4.5 57.8%" figures were **refuted** in verification (preprint-volatile).

**Not supported by any source** (decide as engineering, don't cite papers): reproducibility /
anti-abuse infra (rate limits, per-user quotas). HAL's [2510.11977] specific anti-gaming
mechanisms *for text harnesses* remain an open question worth a direct read.

---

## 2. Review of the current spec

| Area | Verdict | Notes |
|------|---------|-------|
| Compete on the harness | ✅ Strong | Backed by R1/R2 — harness is the dominant variable. |
| Score in billed dollars | ✅ Strong | Backed by R4 — cost-Pareto is the real signal. |
| GitHub login | ✅ Keep | Identity = ranking key; already wired. |
| `sm/md/lg` tiers | ⚠️ Underspecified | Sizes undefined; needs the R6 difficulty band + a caveat (see §5). |
| `Benchmark{name, model}` model | ⚠️ Too thin | No result type, yet API returns `/result`. See §4. |
| `/benchmark` + `/submission` | ⚠️ Overlapping | Near-duplicate trees. Collapse to one. See §4. |
| "Submissions via GitHub?" | ✅ Yes — do it | R5 makes an audited path non-optional. |
| Held-out tasks | ❌ Missing | **Launch-blocker.** R5. |
| Rate-limit sm/md | ✅ Yes | Per `github_id`; DB counter is enough. |

---

## 3. The core reframe: one concept, two grades

The spec treats `benchmark` and `submission` as separate things that both POST a harness + size.
They're the **same act at two grades of rigor**. Make that the backbone:

```
              harness = instruction (claude_md) + skills{} + config
                                   │
             ┌─────────────────────┴─────────────────────┐
             ▼                                             ▼
      LIGHTWEIGHT run                              OFFICIAL entry
   ───────────────────                          ──────────────────
   • API (POST /runs)                           • GitHub PR
   • ephemeral                                  • audited, public diff
   • tier sm|md (30–70% band)                   • tier lg (all 89)
   • rate-limited per user                      • scored on public + HELD-OUT
   • private, NOT ranked                        • feeds the leaderboard
   • purpose: iteration signal                  • purpose: the record
```

Why the split: public tasks + text harnesses invite overfitting (R5), so the **ranked path must
be auditable and hold tasks back**; the **iteration path** doesn't need either and should be
fast and cheap. Rank fidelity on a cheap subset holds for *pass-rank* (R6) — good enough to guide
tuning, not to rank dollars.

---

## 4. Alternative architecture

### 4.1 Data model

Replace `User` + `Benchmark{name,model}` with: content-addressed `Harness`, one `Run` with a
`grade`, and results that know their `split`.

```ts
type User = {
  id: string;              // internal
  github_id: number;       // the verified identity we rank by
  username: string;
  avatar_url: string;
  created_at: string;
};

type Harness = {           // the thing being competed on — content-addressed
  id: string;
  hash: string;            // sha256 of normalized (instruction + skills + config)
  instruction: string;     // claude_md content
  skills: Record<string, string>;
  config: Record<string, unknown>;
};

type Run = {
  id: string;
  user_id: string;
  harness_id: string;                  // dedup identical harnesses across runs
  model: string;
  grade: 'lightweight' | 'official';
  tier: 'sm' | 'md' | 'lg';            // lightweight = sm|md; official forces lg
  status: 'queued' | 'running' | 'done' | 'error';
  source: 'api' | 'github_pr';
  pr_url?: string;
  created_at: string;
};

type TaskResult = {
  run_id: string;
  task: string;
  split: 'public' | 'held_out';        // <- the anti-gaming primitive
  passed: boolean;
  model: string;
  billed_usd: number;
  input_tokens: number; output_tokens: number; cache_read_tokens: number;
};

type Result = {            // rollup per run
  run_id: string;
  pass_public: number;
  pass_held_out: number;   // shown next to public — divergence = overfitting signal
  pass_total: number;
  billed_usd: number;
  eligible: boolean;       // pass_total >= frozen bar
};
```

**What changed and why:**

| Change | Reason |
|--------|--------|
| `Harness` content-addressed by `hash` | Dedup identical submissions; detect "same harness, new name." A `harness_name` string can't. |
| `Run.grade` + `Run.tier` replace `benchmark`/`submission` | One table, one lifecycle, one status enum — no drift. |
| `TaskResult.split` | Makes the overfitting defense real and visible. |
| `Result.pass_held_out` beside `pass_public` | A big gap between them **is** the gaming detector, surfaced in the UI. |

### 4.2 API surface

Collapse the twin trees into one `/runs` resource; official entries are **read-only** (created by
the PR pipeline, never POSTed):

```
POST /runs                         # lightweight only; rejects tier 'lg'
  body: { model, tier: 'sm'|'md', harness: { instruction, skills, config } }
  → { run_id, status: 'queued' }    # rate-limited per github_id

GET  /runs/:id                     # status + result in one (async job polling)
  → { status, result?, task_results? }

GET  /runs?user=&model=&harness_hash=&grade=&tier=     # history + filtering

GET  /leaderboard?model=&tier=lg&window=               # official ∧ eligible only
  → ranked by billed_usd asc

POST /webhooks/ci                  # CI posts official Results back after PR merge
```

| vs the spec | Change | Reason |
|-------------|--------|--------|
| `/benchmark` + `/submission` | One `/runs` + `grade` param | Half the surface, no overlap. |
| submission POST body | No POST for official runs | API can't inject an unaudited ranked score. |
| leaderboard query | Implicitly `grade=official ∧ tier=lg ∧ eligible` | Lightweight/subset runs structurally can't leak onto the board (R6: subset preserves pass-rank only). |
| filter by `harness` name | filter by `harness_hash` | Pull every run of the exact same harness. |

### 4.3 Submission flow (PR-native)

```
1. CLI: `arena submit`
        └─ opens a PR adding  submissions/<user>/<hash>/
                                 ├─ instruction.md
                                 ├─ skills/
                                 ├─ config.json
                                 └─ model

2. CI on the PR
        ├─ runs tier=lg on  public tasks + held_out tasks
        ├─ writes  results/<run_id>.json
        └─ comments  pass_public / pass_held_out / billed_usd  on the PR

3. Merge
        └─ CI POSTs Result → /webhooks/ci → leaderboard updates

4. Held-out tasks NEVER appear in the repo — only the aggregate
   held_out pass count is published.
```

Keeps the spec's *agent-initiates-submission* UX (the CLI opens the PR for the user), but the
**artifact of record is the PR**, not an API blob — giving the audit trail R5 demands.

### 4.4 Task tiers — a committed artifact, not hand-picked

```
tiers.json   (regenerated when task pass-rates drift)
  sm : ~15 tasks   pass rate ∈ [0.30, 0.70], stratified
  md : ~35 tasks   same band, wider
  lg : all 89      = public (69–74) + held_out (15–20)
```

Straight from R6: the 30–70% mid-range band is the IRT-motivated filter that cuts tasks 44–70%
while holding rank fidelity ρ 0.90–0.96. The `taskPassRate` already computed for the heatmap
feeds this directly. **Label sm/md in the UI as "iteration signal," not "leaderboard preview"** —
that ρ is for pass-rank; cost-rank on subsets is unverified (§5).

---

## 5. Side-by-side comparison

| Dimension | Current spec | Alternative | Why the change |
|-----------|-------------|-------------|----------------|
| Core entity | `Benchmark{name, model}` | `Run` + content-addressed `Harness` + `Result` | dedup, lifecycle, result type |
| Duplication | `/benchmark` + `/submission` twins | one `/runs`, `grade` param | remove overlap/drift |
| Official submit | API POST | **GitHub PR**, API read-only | audit + no unranked injection (R5) |
| `size` tiers | `sm/md/lg` undefined | 30–70% band, committed manifest | reproducible, IRT-grounded (R6) |
| Holdout | — (none) | `split: public/held_out` everywhere | **launch-blocker** overfitting defense (R5) |
| Ranking metric | accuracy-oriented | `billed_usd`, eligibility gate | cost-Pareto is the real signal (R4) |
| Rate limit | sm/md | per `github_id`, DB counter | simplest that works |
| Pitch | "harness beats model" | "harness drives cost/variance at fixed pass-count" | the defensible claim (R1) |

---

## 6. Suggested build order

1. **Held-out split** — highest evidence, lowest code. Hold back ~15–20 tasks, never publish,
   score `lg` on public + held-out, show both. *Launch-blocker.* (R5)
2. **Lightweight `POST /runs`** — inline harness, async job, `sm`/`md` = 30–70% band, per-user
   daily rate limit. (R6)
3. **Official submission = PR flow** — CLI opens PR, CI scores, writes `Result` with `split`.
4. **Wire leaderboard/heatmap** (already built) to real `Result` rows; add public/held-out
   columns.

---

## 7. Honest caveats & open questions

- **Cost-rank on subsets is unverified.** The tier design is safe *because* sm/md are excluded
  from the board. If you ever want sm/md to *predict* cost rank, that needs its own validation.
- **Held-out sets erode.** After ~20 tasks are used to score many PRs, leakage creeps in. Plan to
  **rotate held-out tasks each season**, or the overfitting problem returns.
- **HAL's anti-gaming specifics for text harnesses** [2510.11977] — read directly before
  finalizing the held-out design.
- **No literature backs the anti-abuse infra** (rate limits, quotas) — engineering call, not a
  researched one.
- **Don't hardcode Terminal-Bench toppers** — refuted in verification, preprint-volatile.

---

## Sources

- Harness-Bench: Measuring Harness Effects across Models in Realistic Agent Workflows — arXiv 2605.27922
- (harness vs model variance, 7.80×) — arXiv 2605.23950
- AI Agents That Matter — arXiv 2407.01502
- Efficient Benchmarking of AI Agents — arXiv 2603.23749
- Holistic Agent Leaderboard (HAL) — arXiv 2510.11977
- Terminal-Bench 2.0 — tbench.ai, arXiv 2601.11868

_All quantitative claims verified via adversarial multi-vote fact-checking. Confidence levels and
corrections are marked inline; snippet-only claims are flagged as such._
