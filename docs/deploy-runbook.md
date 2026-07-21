# Deploy runbook (dev)

Operator runbook for the first deploy of the dev environment plus the manual
secret-seeding steps. Terraform lives in `terraform/environments/dev`. The
routine CI deploy is `.github/workflows/deploy.yml`.

## Prerequisites (manual, one-time)

### 1. Terraform backend + GitHub backend secrets

Create the Terraform state backend before the first `terraform init`:

- An S3 bucket for the state file.
- A DynamoDB table for state locking (partition key `LockID`, type `String`).

Then set these GitHub **repository secrets** (consumed by `deploy.yml`):

- `TF_BACKEND_BUCKET` — the S3 bucket name.
- `TF_BACKEND_KEY` — the state object key (e.g. `dev/terraform.tfstate`).
- `TF_BACKEND_REGION` — the bucket region.
- `TF_BACKEND_DDB_TABLE` — the DynamoDB lock table name.

### 2. First `terraform apply`

Run the first apply locally with admin credentials (or via the deploy workflow
once the OIDC deploy role exists):

```bash
terraform -chdir=terraform/environments/dev init \
  -backend-config="bucket=$TF_BACKEND_BUCKET" \
  -backend-config="key=$TF_BACKEND_KEY" \
  -backend-config="region=$TF_BACKEND_REGION" \
  -backend-config="dynamodb_table=$TF_BACKEND_DDB_TABLE"
terraform -chdir=terraform/environments/dev apply
```

This creates: VPC, S3 (overlay + traces buckets), SQS (one queue per benchmark),
Aurora (with an auto-managed master password secret), ECR, Secrets Manager
containers, IAM (including the OIDC deploy role), and the ECS API service.

### 3. Read outputs, set GitHub repo variables

Read the outputs and set the corresponding GitHub **repository variables**
(`deploy.yml` reads these via `vars.*`):

```bash
terraform -chdir=terraform/environments/dev output
```

| Repo variable          | Source                                                        |
|------------------------|---------------------------------------------------------------|
| `AWS_DEPLOY_ROLE_ARN`  | `terraform output deploy_role_arn`                            |
| `AWS_REGION`           | the `region` variable value (operator-chosen; default `us-east-1`, not a terraform output) |
| `ECR_REPOSITORY_URL`   | `terraform output ecr_repository_url`                        |
| `ECS_CLUSTER_ARN`      | `terraform output ecs_cluster_arn`                           |
| `ECS_SERVICE`          | `terraform output ecs_service_name`                          |
| `MIGRATE_TASK_DEF`     | `terraform output migrate_task_def_arn` (the API task-def, reused for the one-shot migrate) |
| `MIGRATE_SUBNETS`      | `terraform output migrate_subnet_ids` (private subnet ids)   |
| `MIGRATE_SECURITY_GROUP` | `terraform output migrate_security_group_id` (the API service security group) |

> All of the above except `AWS_REGION` map to a dev-level terraform output. Use
> `terraform output -raw <name>` for scalars; `migrate_subnet_ids` is a list, so
> format it for the `subnets=[...]` field of the ECS network configuration.

### 4. Seed real secret values

The first apply creates the Secrets Manager containers but not their values.
Seed real values (Secrets Manager console or `aws secretsmanager put-secret-value`)
for:

- `DATABASE_URL`
- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `INTERNAL_API_SECRET`
- `ANTHROPIC_API_KEY`
- `OPENROUTER_MANAGEMENT_KEY` (worker)

`DATABASE_URL` is assembled from the Aurora endpoint (`db_endpoint` output) plus
the auto-managed master-password secret (`db_master_secret_arn` output; the
Aurora master username is `arena`):

```
postgres://arena:<password>@<endpoint>:5432/arena
```

Read `<password>` from the master-password secret:

```bash
aws secretsmanager get-secret-value \
  --secret-id "$(terraform -chdir=terraform/environments/dev output -raw db_master_secret_arn)" \
  --query SecretString --output text
```

> `db_endpoint` and `db_master_secret_arn` are both dev-level terraform outputs.

### 5. Build the worker AMI (WS-A) and set `worker_ami_ids`

Once WS-A produces a worker AMI, set the per-benchmark AMI map in terraform:

```hcl
worker_ami_ids = { terminal_bench = "ami-..." }
```

## Routine deploy

Merge to `main` → `deploy.yml`:

1. Builds and pushes the API image tagged with the commit SHA to ECR.
2. Runs `terraform apply` with the new image tag (`-var="api_image=<image>"`).
3. Runs the one-shot DB migration as a Fargate ECS task.
4. Forces a new ECS deployment of the API service.

## Secret placement summary (spec WS-G)

- **API (ECS):** `DATABASE_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
  `INTERNAL_API_SECRET`, `ANTHROPIC_API_KEY` — Secrets Manager, injected via the
  task-def `secrets` block.
- **Worker (EC2):** `DATABASE_URL`, `INTERNAL_API_SECRET`,
  `OPENROUTER_MANAGEMENT_KEY` — Secrets Manager, read by the daemon (WS-A).
- **Deploy (CI):** AWS access via the OIDC deploy role (no static keys); the
  Terraform backend config (`TF_BACKEND_*`) as GitHub secrets.
- **UI (Vercel):** `NEXT_PUBLIC_ARENA_API_URL`, `AUTH_*` / GitHub OAuth — Vercel
  env (WS-E).
- **Removed / obsolete:** `RESULTS_BOT_TOKEN`, `GH_RUNNER_TOKEN`, `EVAL_BOX_SSH`,
  `NEON_*`, `DATABASE_URL_UNPOOLED`, `RESULTS_BASE`, `EVAL_RUNS_ON`.

## Terraform outputs for deploy repo variables

All `deploy.yml` repo variables map to a dev-level terraform output (see the
table in step 3), except `AWS_REGION`, which is operator-chosen. Read scalars
with `terraform output -raw <name>`:

- `ecs_cluster_arn`, `ecs_service_name`, `migrate_task_def_arn`,
  `migrate_security_group_id`, `deploy_role_arn`, `ecr_repository_url`,
  `db_endpoint`, `db_master_secret_arn` — scalar outputs.
- `migrate_subnet_ids` — a list; format for the `subnets=[...]` field.

## Ranked-protocol revision (changing the `full` task set)

Spec: `docs/superpowers/specs/2026-07-21-minimal-ranked-protocol-design.md`.
Never mutate the ranked variant in place — official full runs are REFUSED
(`assertRunnable`) until step 4 completes.

1. **Code change (PR):** update `competition.toml` (`[full].tasks`,
   `[full].canary_tasks`, `[smoke].tasks`), the size constants
   `RANKED_TASK_COUNT` / `CANARY_TASK_COUNT` in
   `competition/scoring/config.mjs`, `competition/scoring/config.test.mjs`,
   and `api/drizzle/seed.sql`. Reset `smoke.gate` and `full.eligibility_bar`
   to `-1`. Deploy.
2. **DB revision:** run against the deployed DB (idempotent; archives the old
   variant as `full-rN`, keeping its submissions off the leaderboard but
   queryable via `?variant=full-rN`):

       DATABASE_URL=... bun run api/scripts/revise-ranked-variant.ts \
         --benchmark terminal_bench --tasks <comma-separated [full].tasks>

3. **Baseline run:** submit the calibration run (vanilla pi +
   `[models].baseline_model`, worker `type: "baseline"` — exempt from the
   sentinel guard). Note its median pass count and run id.
4. **Freeze:** commit the observed `smoke.gate` / `full.eligibility_bar`
   values into `competition.toml`, and freeze the DB baseline:

       ARENA_API_BASE=... INTERNAL_API_SECRET=... \
         node scripts/freeze-baseline.mjs --benchmark terminal_bench \
         --variant full --pass <N> [--run-id <uuid>]

5. Official full runs now pass `assertRunnable`; the leaderboard ranks only
   submissions on the new `full` against the new baseline.
