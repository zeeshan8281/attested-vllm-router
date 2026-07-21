# Harness Arena — participant flow

```mermaid
flowchart TD
  U([Participant]) --> I[Install arena CLI]
  I --> L[arena login  ·  device-code GitHub auth]
  L --> C[arena clone  ·  clone the template repo]
  C --> E[Iterate: edit AGENTS.md / skills / agents; arena run --local]
  E --> S[arena submit]
  S --> G[API: relaxed judge + tripwire gate]
  G -->|blocked| E
  G -->|clean| Q[Enqueued to SQS]
  Q --> W[EC2 worker runs terminal_bench]
  W --> R[Results scored + written to Aurora]
  R --> B[Leaderboard via GET /benchmark → UI]
```

## In words

1. A participant installs the arena CLI and runs `arena login`, which
   authenticates via GitHub device code and stores a device token.
2. `arena clone` fetches the template repo. The participant iterates locally —
   editing `AGENTS.md`, skills, and agents — and runs `arena run --local` with
   their own OpenRouter inference key.
3. `arena submit` sends the harness config to the API, which screens it with a
   relaxed judge plus tripwire gate, blocking only malicious, obfuscated, or
   eval-targeting content. Blocked submissions return the participant to local
   iteration; clean submissions are enqueued to SQS.
4. An EC2 worker dequeues the job and runs the ranked `terminal_bench` subset.
5. Results are scored and written to Aurora. The DB-driven leaderboard ranks
   baseline-qualified submissions cheapest-first and is served via
   `GET /benchmark` to the UI.
