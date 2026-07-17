# Ranked Subset — Terminal-Bench 2.1

The leaderboard protocol uses a fixed 32-task subset of the modality-neutral
84-task Terminal-Bench 2.1 pool. It is designed to finish in under 30 minutes on
the existing 16-vCPU / 64-GiB evaluation host while retaining broad task and
difficulty coverage.

## Frozen protocol

- One trial over 32 public tasks.
- Harbor concurrency: 16 (one slot per eval-host vCPU). Profiling the 32-slot
  baseline showed CPU saturated at ~2.2x core count from concurrent container
  startup/install churn plus a QEMU task VM, while RAM and disk never bound and
  the agents themselves stayed API-latency-bound. Matching slots to the 16 vCPUs
  removes the oversubscription; the tasks queue through the 16 slots rather than
  all starting at once.
- Agent-timeout multiplier: 0.6. The selected tasks therefore receive 6–18
  minute agent budgets instead of their original 10–30 minute budgets.
- Harbor wall timeout: 27 minutes, reserving roughly three minutes for workflow
  setup and evidence finalization. Timeout voids the run, terminates Harbor,
  removes task containers created by that trial, reads whatever authoritative
  ledger evidence remains available, and deletes the capped key.
- The same task list and limits apply to the vanilla baseline and every entrant.
- The complete 84-task pool remains available for periodic ranking-correlation
  audits and future seasonal rebalancing; it is not the routine score path.

## Selection method

The existing 16-task smoke set is included verbatim. Sixteen additions were
selected from the same 84-task pool without reference to GLM pass/fail outcomes.
Together they produce 2 easy / 20 medium / 10 hard tasks across 13 categories.
Every selected task requests at most 1 CPU and 4 GiB, and has an original agent
timeout of at most 1800 seconds.

Optimization and video-processing are the two uncovered categories. Each has
only one eligible pool task and both carry 3600-second agent budgets. Including
either would make a hard sub-30-minute protocol depend on a single runtime
outlier. This omission is explicit and should be reconsidered during periodic
full-pool correlation audits.

| # | Task | Category | Difficulty | Original timeout |
|---:|---|---|---|---:|
| 1 | fix-git | software-engineering | easy | 900s |
| 2 | git-leak-recovery | software-engineering | medium | 900s |
| 3 | pypi-server | software-engineering | medium | 900s |
| 4 | kv-store-grpc | software-engineering | medium | 900s |
| 5 | write-compressor | software-engineering | hard | 900s |
| 6 | nginx-request-logging | system-administration | medium | 900s |
| 7 | configure-git-webserver | system-administration | hard | 900s |
| 8 | modernize-scientific-stack | scientific-computing | medium | 600s |
| 9 | sanitize-git-repo | security | medium | 900s |
| 10 | password-recovery | security | hard | 900s |
| 11 | query-optimize | data-science | medium | 900s |
| 12 | custom-memory-heap-crash | debugging | medium | 1800s |
| 13 | db-wal-recovery | file-operations | medium | 900s |
| 14 | model-extraction-relu-logits | mathematics | hard | 900s |
| 15 | regex-log | data-processing | medium | 900s |
| 16 | pytorch-model-cli | model-training | medium | 900s |
| 17 | cobol-modernization | software-engineering | easy | 900s |
| 18 | caffe-cifar-10 | machine-learning | medium | 1200s |
| 19 | constraints-scheduling | personal-assistant | medium | 1200s |
| 20 | extract-elf | file-operations | medium | 900s |
| 21 | headless-terminal | software-engineering | medium | 900s |
| 22 | largest-eigenval | mathematics | medium | 900s |
| 23 | multi-source-data-merger | data-processing | medium | 900s |
| 24 | openssl-selfsigned-cert | security | medium | 900s |
| 25 | pytorch-model-recovery | model-training | medium | 900s |
| 26 | qemu-startup | system-administration | medium | 900s |
| 27 | cancel-async-tasks | software-engineering | hard | 900s |
| 28 | fix-code-vulnerability | security | hard | 900s |
| 29 | llm-inference-batching-scheduler | machine-learning | hard | 1800s |
| 30 | make-mips-interpreter | software-engineering | hard | 1800s |
| 31 | protein-assembly | scientific-computing | hard | 1800s |
| 32 | sparql-university | data-querying | hard | 900s |

Before a paid 32-task calibration, the load canary runs four tasks together:
`fix-git`, `query-optimize`, `custom-memory-heap-crash`, and
`llm-inference-batching-scheduler`. This one-eighth-scale preflight spans three
difficulty levels, four categories, and both 900- and 1800-second task classes.
Its default OpenRouter cap is $2.

## Validation

After freezing a baseline, compare at least two materially different harnesses
on this subset and on the complete 84-task audit pool. Track rank correlation
for pass count and billed cost. A future season should rebalance the fixed list
if the subset reverses rankings or systematically misses a demonstrated class
of efficiency improvement.
