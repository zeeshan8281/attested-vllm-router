# Arena Routing — how a policy is scored, and why there's no external inference

Companion to `docs/arena-routing.excalidraw.json`. The router (`docs/routing-internals.md`)
turns one live request into an attested route. The **arena** turns a whole
routing *policy* into a single signed score, so policies can compete on a
leaderboard. This doc explains the diagram box-by-box, then the one design
choice everything hangs on: **the arena runs your routing logic but never runs a
model.**

Two files implement the exact same scoring, deliberately kept in sync:

- `arena/score.mjs` — the participant-facing **local** scorer (`arena/run.mjs` + CLI).
- `src/grader/score.ts` — the **hidden-set** scorer that runs inside the TEE on `arena submit`.

If those two ever diverge, local scores stop predicting real scores, so they
mirror each other line for line.

## The pipeline at a glance

```
arena submit  (policy.ts source →  grader in EigenCompute TEE)
  │
  ├─ 1. transpile(policy)          sandbox.ts   strip types/imports → plain JS
  ├─ 2. runPolicy(js, prompts)     sandbox.ts   isolated worker, 5s cap → decisions[id]
  ├─ 3. score(decisions, hidden)   score.ts     per prompt: simulate → accumulate
  │        └─ simulate(dec, outcomes)            looper picks route over PRECOMPUTED outcomes
  ├─ 4. build receipt              index.ts     score + all the hashes that pin the inputs
  ├─ 5. sign(canonical)            index.ts     grader's KMS key, in-enclave
  └─ 6. store + leaderboard        index.ts     best score per participant
```

Everything from step 1 on runs **inside the enclave**. The only thing outside is
you: writing `decide()` and iterating locally against the public dev set, which
runs the identical `simulate` + `score` math with zero network access.

---

## The contract — `arena/types.ts`

A policy is one pure function. It sees exactly three things per prompt and
returns exactly one decision. Nothing else crosses the boundary.

```ts
decide(prompt: PromptView, models: ModelCard[]): Decision
```

- **`PromptView`** = `{ id, text, signals }`. `signals` is precomputed and
  deterministic: `{ token_estimate, detected_lang, complexity_band, has_code }`.
  Your policy may read `text` too, but it cannot tokenize with a real tokenizer
  or call a language detector — same purity reason as the router's signals.
- **`ModelCard`** = `{ id, tier, open_source, price_per_call, context }` — the
  public catalog (`arena/config/catalog.json`). This is the menu you route over.
- **`Decision`** = `{ looper, candidates[] }`. `looper` is one of
  `single | confidence | ratings | remom`; `candidates` are catalog model ids in
  **preference order**. That's the entire output surface.

The catalog also carries the **scoring params** (`arena/config/catalog.json`):

```json
"scoring": { "cost_penalty_lambda": 4.0, "openness_bonus_beta": 0.15, "confidence_threshold": 0.6 }
```

These are public and hashed into the receipt (`catalog_hash`), so the objective
you optimize locally is provably the one the grader used.

---

## 1–2. Sandbox — `src/grader/sandbox.ts`

The grader accepts your policy as **TypeScript source**, not a compiled artifact,
so what's scored is exactly what you wrote and what gets hashed into
`policy_hash`.

**`transpile(src)`** (`sandbox.ts:7`) strips TS types via the `typescript`
compiler, then removes every `import` line and unwraps `export`. Participant
policies may only `import type` (erased at compile) — there are **no runtime
dependencies** available inside the sandbox. A policy that tries to `import`
anything real is simply left with a dangling reference and fails.

**`runPolicy(js, prompts, models)`** (`sandbox.ts:23`) runs that JS in an
isolated `node:worker_threads` Worker with a **5-second wall-clock cap**
(`sandbox.ts:27,33`). The worker calls your `decide()` once per prompt and
returns `decisions[id]`. Timeout, throw, or crash → `{ ok:false }` and the
submission is rejected with a 400 (`index.ts:64`). The worker gets only
`{ policyJs, prompts, models }` — no filesystem handle, no network, no ambient
env. This is the enforcement behind "your policy is pure": it *can't* be
otherwise, because nothing impure is reachable.

Note the worker is handed `sandboxPrompts` (`index.ts:28`) = `{ id, text,
signals }` only. **The outcomes are withheld** — your policy never sees the
per-model quality/confidence it's being scored against. You route blind, on
signals; the grader reveals outcomes only during scoring.

---

## 3. Scoring — `simulate` + `score` (`score.ts` / `score.mjs`)

For each prompt the grader calls `simulate(decision, outcomes, threshold, byId)`
(`score.ts:28`), which is where a `Decision` becomes a concrete
`{ chosen, called[] }` — **without calling any model**. It only *reads* the
prompt's precomputed `outcomes[model] = { quality, confidence }`.

**Validity gate** (`score.ts:29-30`): candidates are filtered to those that both
exist in the catalog **and** have an outcome for this prompt. If none survive →
`{ invalid: true }`, which scores a hard zero (`quality 0, cost 0, oss false`)
and increments `invalid`. This is why the diamond in the diagram routes down the
red lane straight to accumulate.

**The four loopers** (`score.ts:34-53`) — each is pure list logic over the
cached outcomes:

| Looper | `chosen` | `called` (what you pay for) | Idea |
|---|---|---|---|
| `single` | `cand[0]` | `[cand[0]]` | one model, cheapest path |
| `confidence` | first `cand` with `confidence ≥ threshold`, else last tried | every id tried until the stop | cheap-first escalation |
| `ratings` | `argmax quality` over all candidates | all candidates | best-of-N, pay for all |
| `remom` | `cand[0]` (aggregator) | `cand + cand[0]` | mixture; `quality = min(1, maxQ + 0.03)` |

`confidence` escalates using the **cached** `confidence` field — no live
confidence signal, just the precomputed number compared to the catalog's
`confidence_threshold` (0.6). `remom` models a mixture-of-models bump: it takes
the best candidate quality and adds a small synthesis bonus, capped at 1.0, and
charges for one extra aggregator call.

**Resolve + accumulate** (`score.ts:83-87`), per prompt:

```
quality = sim.qualityOverride ?? outcomes[chosen].quality   // remom overrides; others look up
cost    = Σ price_per_call  over EVERY model in `called`     // escalation/fan-out is charged in full
oss     = catalog[chosen].open_source                        // openness of the *chosen* model
```

**Final score** (`score.ts:90-92`), after all `n` prompts:

```
mean_quality = ΣQ / n
mean_cost    = ΣC / n
oss_rate     = (# oss-chosen) / n
SCORE = mean_quality − λ·mean_cost + β·oss_rate         // λ=4.0, β=0.15
```

The objective rewards answer quality, penalizes spend (a big λ, so wasteful
fan-out hurts), and gives a bonus for keeping traffic on open-source models. A
good policy reads the signals to spend the expensive proprietary model only when
the prompt is hard enough to need it — which is exactly what the sample dev set
(`arena/dev/devset.json`, easy `p1/p8` vs. hard `p4/p5/p7`) is shaped to reward.

---

## 4–6. Receipt, signature, leaderboard — `src/grader/index.ts`

Boot refuses to start outside a provisioned enclave: missing `MNEMONIC` throws
(`index.ts:9`), because the grader's signing key must be KMS-injected into the
TEE, never present on a normal box.

At boot the grader pins its inputs by hashing them once (`index.ts:26-27`):

- `catalog_hash = hash(canonicalize({ models, scoring }))` — the menu + objective.
- `eval_set_hash = hash(canonicalize(prompts.map({id,text}).sort()))` — commits to *which* prompts, by id+text, order-independent. (Outcomes are deliberately **not** in this hash — they're the hidden answer key.)

After scoring a submission (`index.ts:70-90`) it builds the receipt:

```
{ version, submission_id, participant, note,
  policy_hash   = hash(policy source),
  eval_set_hash, catalog_hash, scoring_params, n_prompts,
  mean_quality, mean_cost, oss_rate, invalid, score,
  results_root  = hash(canonicalize(rows)),   ← commits to the per-prompt breakdown
  grader_address, timestamp }
```

then `canonical = canonicalize(receipt)` and `signature = wallet.signMessage(canonical)`
(`index.ts:89-90`) — same recursive-sorted-keys canonical form and EIP-191
signing as the router, so anyone can `recover(canonical, signature)` and confirm
it's the grader's enclave key.

`GET /leaderboard` (`index.ts:116`) keeps the **best score per participant** and
ranks descending. `GET /submission/:id` returns the full `{ receipt, canonical,
signature, rows }` so a result can be re-checked independently.

---

## Why no external inference — the whole point

**The claim:** the arena runs *your routing logic* but never runs a *model*.
Quality and confidence are **precomputed offline** (`devset.json` note:
"precomputed per-model {quality, confidence} so scoring is instant, offline and
deterministic") and shipped as data. `simulate` only ever *reads* those numbers.

Three reasons it has to be this way — all the same reason wearing different hats:

1. **Determinism → a signature means something.** A live LLM call is
   non-reproducible (sampling, model drift, provider flakiness). If scoring
   depended on one, two runs of the same policy could get different scores and
   the grader's signature would attest to a coin flip. With frozen outcomes,
   `score(policy)` is a pure function of `(policy, eval_set, catalog)` — every
   one of which is hashed into the receipt. Re-run it anywhere and you get the
   identical `score` and `results_root`. The signature vouches for math you can
   redo yourself.

2. **Local == hidden.** Because there's no inference, the public dev run
   (`arena/run.mjs`, offline, instant) executes the *exact same* `simulate` +
   `score` as the TEE. You debug against real scoring semantics with no API keys,
   no cost, no rate limits — the only difference between local and competition is
   *which prompts and outcomes*, never *how they're scored*.

3. **The sandbox can be fully sealed.** Since neither the policy nor the scorer
   needs to reach a model endpoint, the worker can run with **no network, no fs,
   no deps, 5s cap** (`sandbox.ts`). That's what lets the grader safely execute
   untrusted participant source: there's nothing impure in scope to exploit. A
   policy that needs a live call couldn't be sandboxed this tightly, and an
   attacker's `decide()` would have a network egress to abuse.

The trade-off is honest and stated in the data files: outcomes are a **fixed
answer key**, so the arena measures *routing decision quality against a known
oracle*, not end-to-end answer generation. That's the right altitude for a
routing competition — it isolates the one thing under test (did your policy pick
the right model for the signals it saw?) and makes the result cheap to produce
and impossible to fake.

> Contrast with the live router (`docs/routing-internals.md`): there, real
> workers *do* run models and sign attestations, because the router's job is to
> produce and prove a real answer. The arena's job is to *rank policies*, so it
> swaps live inference for a frozen oracle and gains determinism. Same
> attestation machinery (canonical form, keccak, EIP-191, in-enclave signing),
> different thing being proven: "this model really ran this input" for the
> router vs. "this policy really scored this against these pinned inputs" for the
> arena.

---

## The verification chain, end to end

What a third party holding a submission receipt + the public catalog/eval-set can confirm without trusting the grader:

1. **Objective is the published one:** `hash(canonicalize({models, scoring})) == catalog_hash`.
2. **Scored against the committed prompts:** `hash(canonicalize(prompts.map({id,text}).sort())) == eval_set_hash`.
3. **Score matches the rows:** `hash(canonicalize(rows)) == results_root`, and re-running `score(rows' decisions, …)` reproduces `mean_quality/mean_cost/oss_rate/score` exactly (possible precisely *because* there's no inference).
4. **The grader vouches for it:** `recover(canonical, signature) == grader_address`, and `grader_address` is the enclave key from `GET /pubkey` / attestation.

No step needs to trust the grader — only its signature and the public inputs.
Same guarantee as the router, reached by making scoring a pure function instead
of trusting a live call.
