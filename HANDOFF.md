# HANDOFF — Harness Arena

_Last updated: 2026-07-16 after the repository migration._

## Canonical repository

- GitHub: `https://github.com/mcclurejt/harness-arena`
- Default branch: `main`
- Local checkout: `~/src/harness-arena`
- Imported source: `arena-router` branch `v2` at `5f11ae3`
- Pre-migration destination backup: tag `pre-v2-migration`

The former attested-router implementation is preserved under `legacy/`. It is
not part of the current competition or deployment path.

## Current state

The harness-efficiency pipeline, participant kit, scoring logic, static web UI,
GitHub Actions workflows, and eval-runner provisioning assets are in the
repository. Unit tests and the UI build run locally without external keys.

The competition is not live until the following external setup is complete:

1. Create the GitHub `eval-runner` environment and add the secrets documented
   in `docs/SECRETS.md`.
2. Scope `RESULTS_BOT_TOKEN` to `mcclurejt/harness-arena` with permission to
   update `results/` on protected `main`.
3. Create the judge labels and configure branch protection/rulesets.
4. Run `scripts/verify-openrouter.mjs` with a funded management key.
5. Run the baseline probe and replace both `-1` sentinels in
   `competition.toml`.
6. Register the eval runner to this repository, or explicitly use the
   maintainer-approved hosted-runner interim mode.
7. Connect the Vercel project to this repository's `main` branch with `ui` as
   the root directory.

Do not dispatch a paid smoke, full, or baseline run before steps 1–5 are done.

## Local verification

```bash
node --test competition/anti-abuse/*.test.mjs competition/scoring/*.test.mjs \
  competition/runner.test.mjs kit/*.test.mjs web/*.test.mjs
python3 -m pytest -q agent
cd ui && npm ci && npm run typecheck && npm run build
```

See `docs/IMPLEMENTED.md` for implementation status, `docs/SECRETS.md` for
repository configuration, and `infra/runner-setup.md` for eval-box operations.
