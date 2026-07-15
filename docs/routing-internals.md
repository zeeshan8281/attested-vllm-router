# Routing Internals

How a request becomes an attested routing decision. Traces the exact call path,
the data at each hop, and *why* each step is shaped the way it is (every choice
serves one goal: the decision must be **independently reproducible and
verifiable** from the receipt alone).

## The pipeline at a glance

```
POST /v1/route
  │
  ├─ 1. extractSignals(body)      signals.ts   pure    → Signals
  ├─ 2. decide(signals)           policy.ts    pure    → Decision {looper, candidates}
  ├─ 3. runLooper(...)            loopers.ts   async   → LooperResult {chosen_model, content, attestations[]}
  │        └─ callWorker(model)   workers.ts   async   → verify each worker's signed attestation
  ├─ 4. build RoutingReceipt      chat.ts              → assemble everything above
  └─ 5. buildAndStore(receipt)    receipt.ts           → canonicalize → conductor-sign → store by task_id
        → JSON response {task_id, model, content, receipt, signature, verify: GET /trace/:id}
```

Entry point: `src/routes/chat.ts:12`. Every numbered step below is one line in
that handler (`chat.ts:21-41`).

---

## 1. Signal extraction — `src/router/signals.ts`

**Contract: pure and deterministic.** Same input bytes → same signals, always.
No network, no tokenizer service, no model call (`signals.ts:12-16`). This is
non-negotiable: the signals are hashed into the receipt, so if extraction
weren't reproducible, nobody could re-derive them to check the route.

`extractSignals(body)` produces three fields (`Signals`, `signals.ts:1-5`):

| Field | How | Line |
|---|---|---|
| `token_estimate` | `ceil(text.length / 4)` — a chars/4 heuristic, deliberately *not* a real tokenizer | `signals.ts:21` |
| `detected_lang` | Unicode script-range regex test; falls back to `"en"` | `signals.ts:32-40` |
| `complexity_band` | `"low" \| "med" \| "high"` from code-presence, token count, question count | `signals.ts:42-49` |

`text` is just every message's `content` joined with newlines (`signals.ts:18`).

**Complexity banding logic** (`signals.ts:42-48`) — order matters, first match wins:

- **high** if: contains a code fence ```` ``` ````, or matches `\b(function|class|def|import|SELECT)\b`, **or** `tokens > 400`, **or** `questions >= 3`
- **med** if: `tokens > 120` **or** `questions >= 1`
- **low** otherwise

The band is the *only* signal that changes the route (see step 2).
`token_estimate` and `detected_lang` are carried into the receipt for
transparency but don't currently steer anything.

> Both `detectLang` and the chars/4 estimate are marked `ponytail:` — cheap
> heuristics chosen over real detectors/tokenizers on purpose, because "good
> enough for banding" is all the router needs and a tokenizer service would
> break the no-network purity contract.

---

## 2. Policy decision — `src/router/policy.ts`

The entire decision is **three lines** (`policy.ts:14-17`):

```ts
export function decide(signals: Signals): Decision {
  const band = config().recipe.bands[signals.complexity_band];
  return { looper: band.looper, candidates: band.models };
}
```

It's a pure table lookup: the complexity band indexes into the **recipe's
bands**, and each band declares *which looper strategy* to run and *which
candidate models* it may use. Nothing else influences the route.

**Why a pure function of (signals + recipe):** the recipe is public
(`ROUTING_RECIPE_PUBLIC`) and its hash (`policy_hash`) is stamped into every
receipt. Anyone holding the receipt can fetch the public recipe, confirm its
hash matches, re-run `decide` on the receipt's signals, and get the identical
`{looper, candidates}`. The routing decision is therefore *checkable without
trusting the conductor* (`policy.ts:9-13`).

### Where the recipe comes from — `src/config.ts`

`loadConfig()` (`config.ts:32`) reads two public env vars at boot:

- `ROUTING_RECIPE_PUBLIC` → the bands + optional params (`config.ts:37`)
- `WORKERS_PUBLIC` → `model_id → worker URL` map (`config.ts:39`)

Then it enforces invariants that make the chain closeable:

- **Boot refuses outside an enclave:** missing `MNEMONIC` throws (`config.ts:33`) — the signer key must be KMS-injected.
- **Every referenced model must have a worker:** `assertWorkersCoverRecipe` (`config.ts:104-110`) collects every model any band can pick and fails boot if any lacks a registered attested worker. Without this a route could be decided that can never produce a worker attestation.
- **`policy_hash` commits to bands *and* params:** `canonicalize({bands, params})` then `hash(...)` (`config.ts:43-44`). Params (`confidence_threshold`, `remom_rounds`) change looper behavior, so they must be inside the commitment or the receipt would under-specify the decision.

Recipe/worker JSON is accepted raw **or** base64 (`decodeJson`, `config.ts:71-81`)
because env pipelines mangle raw JSON; base64 is still public (anyone can decode
and check it).

`Decision` shape (`policy.ts:4-7`): `{ looper: "single"|"confidence"|"ratings"|"remom", candidates: string[] }`.

---

## 3. Loopers — `src/router/loopers.ts`

The looper is the *execution strategy* over the band's candidate models.
`runLooper` is a switch dispatch (`loopers.ts:13-30`) returning a `LooperResult`
(`loopers.ts:6-11`):

```ts
{ chosen_model, content, error, attestations: AttestationRecord[] }
```

`attestations` holds **every worker call made, in order** — including failed and
losing ones. A failed route is still an auditable decision, so nothing is
dropped.

### The four strategies

**`single`** (`loopers.ts:33-36`) — one attested call to `candidates[0]`.
`error = !ok`. The baseline: cheapest, one proof.

**`confidence`** (`loopers.ts:43-63`) — cheapest-first escalation.
Walk candidates in order; for each, call the worker, record the attestation,
and if it verified **and** `confidence >= threshold`, return it immediately.
Otherwise fall through to the next. If none clears the bar, return the *last*
attempt (with its real `error` state). `threshold` = `params.confidence_threshold`
(default 0.5).

**`ratings`** (`loopers.ts:69-84`) — fan out to **all** candidates in parallel
(`Promise.all`), then rank by confidence (verified failures score `-1`) and pick
the highest. Every worker's attestation is kept. Spends more to get the best of N.

**`remom`** (`loopers.ts:91-129`) — Repeated Mixture-of-Models (Mixture-of-Agents).
For `remom_rounds` rounds (default 2):
1. **Propose:** every candidate answers the seeded prompt in parallel.
2. **Aggregate:** `candidates[0]` (the aggregator) synthesizes the good proposals into one answer.
3. The synthesis seeds the next round (`Prior synthesized answer to improve on: …`).

`chosen_model` is the aggregator; `content` is the final synthesis. Every
propose *and* aggregate call is attested (`loopers.ts:109,118`).

### The confidence signal — `toConfidence` (`loopers.ts:134-137`)

```ts
Math.exp(avgLogprob)   // geometric-mean per-token probability; null → 0
```

Workers return `metrics.avg_logprob` (a mean log-probability). `exp()` turns it
into a geometric-mean per-token probability in `(0,1]`. **`null` → 0**, i.e. "no
signal does *not* clear the bar" — a worker that gives no confidence data is
never trusted past the threshold. This metric is **advisory and unsigned**
(`attestation.ts:20`): it steers routing but is not part of any proof, so it
can't be used to forge a decision.

---

## 4. Worker calls + verification — `src/router/workers.ts`

This is the trust boundary. `callWorker(modelId, body)` (`workers.ts:26`) is
where an external worker's output becomes something the conductor will vouch for
— but only after **independent re-verification**.

Flow:
1. Look up the worker URL from `config().workers` (`workers.ts:27`). Unknown model → `ok:false` + unverified record (`workers.ts:28-30`).
2. POST `{model, messages, max_tokens}` to `${url}/infer` (`workers.ts:32-36`), via `postJson` — 30s timeout, **one** retry (`workers.ts:77-98`). Any throw → `ok:false` unverified (`workers.ts:41-43`).
3. **Verify the signed attestation** — all four must hold (`workers.ts:46-50`):

   | Check | Guards against |
   |---|---|
   | `canonicalize(a) === data.canonical` | worker signing different bytes than it shows (bait-and-switch) |
   | `recover(canonical, signature) === a.worker_address` | forged / wrong signer |
   | `hash(content) === a.response_hash` | tampered response body |
   | `a.model_id === modelId` | worker serving a different (cheaper) model than asked |

   Signature recovery is EIP-191 via ethers `verifyMessage`, wrapped in
   `safeRecover` so a malformed signature returns `""` instead of throwing
   (`workers.ts:69-75`).

4. Build the `AttestationRecord` (`workers.ts:52-60`). If verified, it carries
   the worker's **exact signed bytes** (`canonical`) + `signature` so any
   downstream party can re-recover `worker_address` themselves. If not verified,
   those fields are `null` but `image_digest` and `verified:false` are still
   recorded — the failed attempt stays auditable.

`ok = verified` (`workers.ts:62`). Content is only surfaced when verified;
otherwise `""`. So a looper never routes to unverified content, but the record
of the attempt survives.

### The two-enclave trust model — `src/attestation.ts`

Two independent signers:

- **Worker** signs a `WorkerAttestation` (`attestation.ts:4-12`) with its own
  enclave-bound key over `{model_id, input_hash, response_hash, timestamp,
  worker_address, image_digest?}`. This proves *"I, this measured enclave, ran
  this model on this input and produced this output."*
- **Conductor** re-verifies that (step 3 above) and folds the record into the
  receipt, then signs the whole receipt with *its* key (step 5).

Neither trusts the other's word — the conductor recomputes the worker's hashes
and recovers its address; a downstream verifier does the same to both.

---

## 5. Receipt assembly + signing — `chat.ts:25` → `src/receipt.ts`

The handler assembles the `RoutingReceipt` (`receipt.ts:6-26`) from everything
above:

```
version, task_id (uuid), timestamp (set in-enclave),
input_hash   = hash(rawBody)              ← the RAW request body, not plaintext
signals, policy_hash, looper, candidates_considered, chosen_model,
response_hash = hash(final content),
worker_attestations[],                    ← every call from step 3
[error?], [image_digest?]                 ← conductor's own RTMR digest if surfaced
```

Notes:
- `input_hash` is over `req.rawBody` (`chat.ts:19`), so the commitment is to the exact bytes received, independent of any re-serialization.
- `error` and `image_digest` are only added when truthy (`chat.ts:37-38`) — keeps canonical form minimal and stable.

`buildAndStore` (`receipt.ts:29-40`):
1. `canonical = canonicalize(receipt)` — keys sorted recursively (`crypto.ts:13-27`) so the signed bytes are reproducible.
2. `signature = signReceipt(canonical)` — conductor's enclave key.
3. Store by `task_id`, return `{receipt, canonical, signature, signer_address}`.

Response includes `verify: "GET /trace/:id"` so a caller can pull the stored
bundle back and re-check everything.

### Canonicalization — `src/crypto.ts`

`canonicalize` = `JSON.stringify(sortDeep(value))` with recursively **sorted keys**
(`crypto.ts:13-27`). `hash` = `keccak256(utf8Bytes(s))` (`crypto.ts:4-6`).
Everything signed on either side goes through the same canonical form, which is
what makes independent re-verification byte-exact. The comment at `crypto.ts:11`
says it plainly: never rely on `JSON.stringify` insertion order for objects we
didn't build.

---

## The verification chain, end to end

What a third party holding only the receipt + public recipe can independently confirm:

1. **Decision is honest:** fetch public recipe, check its hash == `policy_hash`, re-run `decide(signals)` → must equal `{looper, candidates_considered}`.
2. **Each worker really ran what's claimed:** for each `worker_attestation`, recover `worker_address` from `canonical`+`signature`, confirm `canonical` decodes to a `WorkerAttestation` whose `model_id` matches and whose `response_hash` matches the content.
3. **The conductor vouches for the whole thing:** recover `signer_address` from the receipt's `canonical`+`signature`.

No step requires trusting the conductor or the workers — only their signatures
and the public policy. That is the whole point of the architecture.

---

## Extension points

- **New looper strategy:** add a case in `runLooper` (`loopers.ts:18`) + a function; reference it from a band's `looper` in the recipe. The `Decision.looper` union (`policy.ts:5`) and `RoutingReceipt.looper` (`receipt.ts:17`) also need the new name.
- **New / smarter signals:** extend `extractSignals` (`signals.ts:17`) — but keep it pure and deterministic, or receipts stop being reproducible.
- **Different routing logic:** it all lives in the recipe (bands → looper + models) and `params`; no code change needed to re-tune thresholds or model lists, since `policy_hash` re-commits automatically at boot.
```
