---
name: arena
description: "Use when working in a Harness Arena template repo (contains arena.toml) or driving the arena CLI improvement loop. Teaches the arena commands and the local → lightweight → full iteration loop; agent-agnostic."
---

# Harness Arena — improvement loop

You drive the `arena` CLI to lower a harness config's billed inference cost while
holding its pass count. The config lives in a template repo: `AGENTS.md`,
`skills/<name>/SKILL.md`, and `agents/<name>.md`.

## Answering questions about this repo

When cwd is inside a template repo (an `arena.toml` is present), answer questions
from the repo's `README.md`, `arena.toml`, and `arena` CLI output — do not guess.

## The loop

1. Analyze the last local run's artifacts (under `.arena/out/`). Hunt cost sinks.
2. Make ONE change inside `AGENTS.md` / `skills/**` / `agents/**`. Run `arena lint`.
3. Cheap check: `arena run --local --tasks <affected>` (uses your own provider key)
   or `arena run --lightweight` (reduced variant over the API).
4. When results look competitive, `arena submit` (full ranked variant).

Deciding "competitive enough to submit" is your judgment; there is no automatic
submission. Keep the harness task-agnostic — the server judge blocks cheating.
