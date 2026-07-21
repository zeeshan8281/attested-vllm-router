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

The API service, worker daemon, participant CLI, scoring/competition logic,
Next.js UI, Terraform (`terraform/environments/dev`), and the deploy workflow
(`.github/workflows/deploy.yml`) are in the repository. Unit tests run locally
without external keys.

The competition is not live until the AWS deploy is complete. Follow
`docs/deploy-runbook.md` (authoritative); the ordered go-live steps are:

1. Provision AWS via Terraform (`terraform/environments/dev`): VPC, S3 (overlay
   + traces), SQS (one queue per benchmark), Aurora, ECR, Secrets Manager
   containers, IAM/OIDC deploy role, ECS API service. Create the S3 state
   bucket + DynamoDB lock table and set the `TF_BACKEND_*` GitHub secrets
   first, then read outputs into the `deploy.yml` repo variables.
2. Seed real values in Secrets Manager for the six secrets in `docs/SECRETS.md`
   (`DATABASE_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
   `INTERNAL_API_SECRET`, `ANTHROPIC_API_KEY`, `OPENROUTER_MANAGEMENT_KEY`).
   Assemble `DATABASE_URL` from the Aurora endpoint + auto-managed
   master-password secret.
3. Build + push the API image (deploy workflow) to ECR and bake the worker AMI
   (WS-A); set `worker_ami_ids` in Terraform.
4. Run migrations + seed against Aurora as a one-shot Fargate ECS task
   (`bun run db:migrate` then `bun run db:seed`).
5. Run the funded baseline probe and freeze the baseline via
   `scripts/freeze-baseline.mjs` (WS-B).
6. Set Vercel `NEXT_PUBLIC_ARENA_API_URL` + GitHub OAuth (`AUTH_*`).

Do not dispatch a paid smoke, full, or baseline run before steps 1–4 are done.

## Local verification

```bash
cd api && bun test          # Postgres via docker-compose.test.yml (port 5433)
cd cli && bun test
cd worker && npm test
node --test competition/**/*.test.mjs
cd ui && npm test
```

See `docs/IMPLEMENTED.md` for implementation status, `docs/SECRETS.md` for
secret placement, and `docs/deploy-runbook.md` for the operator deploy steps.
