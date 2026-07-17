# Harness Arena — participant flow

```mermaid
flowchart TD
  U([Participant]) --> K[Clone repository and use the arena kit]
  K --> I[Iterate locally with the 16-task smoke set]
  I --> PR[Open a PR under submissions/GitHub-login]
  PR --> S[Static containment, manifest, size, and tripwire checks]
  S --> J[LLM judge reviews the diff]
  J -->|clean| SM[Funded smoke gate]
  J -->|suspicious or violation| B[Blocked for maintainer review]
  SM -->|pass| F[Ranked 32-task benchmark]
  SM -->|fail| I
  F --> R[Commit run JSON and regenerate leaderboard]
  R --> UI[Static leaderboard and run-detail UI]
```

## In words

1. A participant creates `submissions/<github-login>/`, using the kit template
   and their own OpenRouter inference key for local iteration.
2. A pull request may change only that submission directory. Static checks and
   the LLM judge run before any funded evaluation receives secrets.
3. A clean submission runs the capped 16-task smoke benchmark. Passing smoke
   automatically dispatches the capped ranked benchmark.
4. The pipeline scores actual OpenRouter ledger spend, verifies the model
   allowlist and other integrity properties, and commits immutable run JSON.
5. The static UI reads `results/leaderboard.json` and `results/runs/*.json`
   directly from `mcclurejt/harness-arena` on `main`.

The former enclave-signed router flow is historical and is preserved only in
`legacy/` and the legacy architecture diagrams.
