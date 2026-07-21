# Secrets — what lives where

Secrets have three homes: **AWS Secrets Manager** (injected into the ECS API task
and read by the EC2 worker daemon), **GitHub Actions** (deploy CI), and **Vercel**
(the UI). No static AWS keys exist anywhere — CI authenticates to AWS via an OIDC
role. This doc lists secret **names and placement only**; real values never go in
the repo. For seeding/injection steps see `docs/deploy-runbook.md` (the
authoritative source; this doc mirrors its "Secret placement summary").

## AWS Secrets Manager

Terraform (`terraform/modules/secrets`) creates one Secrets Manager container per
secret with a `REPLACE_ME` placeholder; operators seed real values out-of-band
after the first apply (see runbook §4). Six app secrets exist:

| Secret | Purpose | API (ECS) | Worker (EC2) |
|--------|---------|-----------|--------------|
| `DATABASE_URL` | Aurora connection string (`postgres://arena:<pw>@<endpoint>:5432/arena`) | ✅ | ✅ |
| `GITHUB_CLIENT_ID` | GitHub OAuth app client id | ✅ | — |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth app client secret | ✅ | — |
| `INTERNAL_API_SECRET` | shared secret for worker → API calls | ✅ | ✅ |
| `ANTHROPIC_API_KEY` | the judge (Claude) | ✅ | — |
| `OPENROUTER_MANAGEMENT_KEY` | mints capped per-run keys + pulls the ledger | — | ✅ |

- **API (ECS):** `DATABASE_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
  `INTERNAL_API_SECRET`, `ANTHROPIC_API_KEY` — injected via the task-def
  `secrets` block. **`OPENROUTER_MANAGEMENT_KEY` is NOT injected into the API
  task.**
- **Worker (EC2):** `DATABASE_URL`, `INTERNAL_API_SECRET`,
  `OPENROUTER_MANAGEMENT_KEY` — read by the daemon (WS-A).

> The **Aurora master password** is a separate, **RDS auto-managed** secret (not
> in the list above). `DATABASE_URL` is assembled from the Aurora endpoint plus
> that master-password secret; see runbook §4 for the exact command.

## GitHub Actions (deploy CI)

`deploy.yml` authenticates to AWS via an **OIDC deploy role — there are no static
AWS access keys**. The role ARN and the Terraform backend config are GitHub
repository **secrets**/**variables**:

| Name | Kind | Purpose |
|------|------|---------|
| `AWS_DEPLOY_ROLE_ARN` | repo variable | OIDC role assumed by `deploy.yml` (`terraform output deploy_role_arn`) |
| `TF_BACKEND_BUCKET` | repo secret | S3 bucket holding the Terraform state |
| `TF_BACKEND_KEY` | repo secret | state object key (e.g. `dev/terraform.tfstate`) |
| `TF_BACKEND_REGION` | repo secret | backend bucket region |
| `TF_BACKEND_DDB_TABLE` | repo secret | DynamoDB state-lock table |

Other deploy inputs (`ECR_REPOSITORY_URL`, `ECS_CLUSTER_ARN`, `ECS_SERVICE`,
`MIGRATE_*`, `AWS_REGION`) are non-secret repo **variables** sourced from
terraform outputs (runbook §3), not credentials.

## Vercel (UI)

The Next.js UI is deployed on Vercel; its config lives in Vercel project **env
vars** (WS-E), not in AWS or GitHub:

- `NEXT_PUBLIC_ARENA_API_URL` — the public API base URL.
- `AUTH_*` / GitHub OAuth — auth config (e.g. `AUTH_SECRET`, GitHub OAuth
  client id/secret for the UI login flow).

## Removed / obsolete — do NOT use

These were part of the previous GitHub-Actions-runner + Neon architecture and are
**no longer used**. Do not add them as active config anywhere:

- `RESULTS_BOT_TOKEN` — old PAT for committing `results/` (replaced by the API/DB).
- `GH_RUNNER_TOKEN` — old self-hosted eval-runner registration token.
- `EVAL_BOX_SSH` — old SSH key for the Hetzner/EC2 eval box provisioning.
- `GH_REPO_URL` — old runner repo URL.
- `NEON_API_KEY`, `NEON_PROJECT_ID`, `DATABASE_URL_UNPOOLED` — Neon Postgres
  (replaced by Aurora + `DATABASE_URL`).
- `RESULTS_BASE` — old results storage base path.
- `EVAL_RUNS_ON` — old repo variable selecting the eval runner label.
