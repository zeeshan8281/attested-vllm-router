# WS-F + WS-G — Deploy Pipeline & Secrets Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the arena API deployable to AWS end-to-end — a Bun container image in ECR, all runtime secrets injected from AWS Secrets Manager, Aurora reachable via `DATABASE_URL`, migrations run on deploy, Terraform placeholders fixed, and a GitHub-OIDC `terraform`/ECR pipeline that can `plan` on PR and `apply` on merge.

**Architecture:** The API is a Bun app (`Bun.serve`) that reads all config from env via `loadEnv()`. We containerize it with an `oven/bun` image and push to ECR. Terraform's ECS task definition gains a `secrets` block (separate from plaintext `environment`) sourcing `DATABASE_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `INTERNAL_API_SECRET`, and `ANTHROPIC_API_KEY` from Secrets Manager, and the ECS **execution role** is granted `secretsmanager:GetSecretValue` on those secrets. Aurora already auto-manages its master password secret; a dedicated `DATABASE_URL` secret is assembled by Terraform from the cluster endpoint + master secret. Migrations run as a one-shot ECS task in the deploy workflow. Worker instances receive the same secrets via SSM/instance metadata (their daemon is built in WS-A; this plan only prepares the secret plumbing + AMI variable wiring). Deploy auth uses a GitHub OIDC role — no long-lived AWS keys.

**Tech Stack:** Bun 1.3.13, Docker, AWS ECR, ECS Fargate, AWS Secrets Manager, AWS RDS Aurora PostgreSQL Serverless v2 (16.4), Terraform `>= 1.9` / AWS provider `~> 5.0`, GitHub Actions with `aws-actions/configure-aws-credentials` (OIDC).

## Global Constraints

- All work lands in a single PR off the shared feature branch/worktree. (spec Delivery model)
- Aurora is the single production DB; the API connects via `node-postgres` using `DATABASE_URL`. (spec Locked decision 2; WS-D)
- No long-lived AWS keys in GitHub — deploy auth is a GitHub OIDC role. (spec WS-G G2)
- Terraform: `required_version >= 1.9`, AWS provider `~> 5.0` (`terraform/versions.tf`); CI pins Terraform `1.14.9` (`.github/workflows/terraform-ci.yml:16`).
- Bun version pin: `1.3.13` (`.github/workflows/api-ci.yml:32`).
- The API env schema (`api/src/env.ts`) requires (`.min(1)`): `DATABASE_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `INTERNAL_API_SECRET`, `AWS_REGION`, `OVERLAY_BUCKET`, `TRACES_RAW_BUCKET`, `QUEUE_URL_PREFIX`; `TEMPLATE_REVISION` optional. `PORT` defaults 8080. Any container missing a required var crashes at boot.
- `terraform init -backend=false` MUST continue to succeed for static validation (the S3 backend is intentionally partial in `environments/dev/backend.tf`). (`.github/workflows/terraform-ci.yml:18`)
- Real secret *values* are seeded manually into Secrets Manager (never committed). Terraform creates the secret containers and a lifecycle-ignore on their values.

---

### Task 1: Add a Bun Dockerfile for the API

The API runs on Bun (`api/src/index.ts:24` `Bun.serve`; `api/package.json` scripts use `bun run`). Containerize with the official Bun image. The image must run migrations-then-serve is handled by a separate one-shot task (Task 8), so the default command just serves.

**Files:**
- Create: `api/Dockerfile`
- Create: `api/.dockerignore`
- Test: `api/test/docker-build.test.sh` (create — a shell smoke test invoked manually/in CI)

**Interfaces:**
- Consumes: the repo-root Bun workspace (`package.json` workspaces `["api","shared","cli"]`); `@harness-arena/shared` is a workspace dep of `api`.
- Produces: a runnable image whose default `CMD` is `bun run start` (serves on `:8080`), and which contains `bunx drizzle-kit` for the migration task (Task 8).

- [ ] **Step 1: Write the Dockerfile**

Create `api/Dockerfile`. Because `api` depends on the `@harness-arena/shared` workspace, the build context is the **repo root** (not `api/`), so the workspace symlink resolves:

```dockerfile
# syntax=docker/dockerfile:1
FROM oven/bun:1.3.13 AS base
WORKDIR /app

# Install workspace deps from the root manifest so @harness-arena/shared resolves.
COPY package.json bun.lock ./
COPY shared/package.json ./shared/package.json
COPY api/package.json ./api/package.json
COPY cli/package.json ./cli/package.json
RUN bun install --frozen-lockfile

# Copy the workspaces the API needs.
COPY shared ./shared
COPY api ./api

WORKDIR /app/api
ENV PORT=8080
EXPOSE 8080
CMD ["bun", "run", "start"]
```

- [ ] **Step 2: Write `.dockerignore`**

Create `api/.dockerignore` (this file is relative to the `api/` dir but the build context is root; create a root-effective ignore by adding entries — see Step 4 for the context note). Content:

```
node_modules
**/node_modules
.worktrees
.git
ui
web
kit
legacy
results
terraform
```

Note: because the build context is the repo root, place a `.dockerignore` at the **repo root** with the above content. Create `/.dockerignore` (repo root) rather than `api/.dockerignore` if one does not already exist; if a root `.dockerignore` exists, append these entries. Verify with Step 4.

- [ ] **Step 3: Write the build smoke test**

Create `api/test/docker-build.test.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail
# Build the API image from the repo root context and assert it boots far enough
# to fail ONLY on missing env (proving the runtime + entrypoint are wired).
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
docker build -f "$ROOT/api/Dockerfile" -t arena-api:test "$ROOT"
# With no env, loadEnv() must throw (Zod). We assert a non-zero exit + a Zod-ish message.
set +e
OUT="$(docker run --rm arena-api:test 2>&1)"
CODE=$?
set -e
echo "$OUT"
test "$CODE" -ne 0
echo "$OUT" | grep -qiE "DATABASE_URL|invalid|required"
echo "docker-build smoke: OK"
```

Make it executable: `chmod +x api/test/docker-build.test.sh`.

- [ ] **Step 4: Run the build smoke test to verify it passes**

Run: `bash api/test/docker-build.test.sh`
Expected: image builds; `docker run` with no env exits non-zero and prints a Zod validation error mentioning a missing required var (`DATABASE_URL`). If the build fails on the `@harness-arena/shared` symlink, confirm the context is the repo root and `shared/` was copied before `bun install` resolves it — adjust the COPY order so `shared/package.json` is present at install time (already the case above).

- [ ] **Step 5: Commit**

```bash
git add api/Dockerfile .dockerignore api/test/docker-build.test.sh
git commit -m "feat(api): Bun Dockerfile + build smoke test (repo-root context for workspace deps)"
```

---

### Task 2: Fix the `QUEUE_URL_PREFIX` placeholder account id in Terraform

`environments/dev/main.tf:44` hardcodes `PLACEHOLDER` as the AWS account id in the SQS URL prefix. Derive it from the caller identity.

**Files:**
- Modify: `terraform/environments/dev/main.tf`

**Interfaces:**
- Consumes: AWS provider (`data.aws_caller_identity`).
- Produces: a correct `QUEUE_URL_PREFIX` in the API container env.

- [ ] **Step 1: Add the caller-identity data source and use it**

In `terraform/environments/dev/main.tf`, add near the top (after `locals`):

```hcl
data "aws_caller_identity" "current" {}
```

Replace the `QUEUE_URL_PREFIX` line (`main.tf:44`):

```hcl
    QUEUE_URL_PREFIX  = "https://sqs.${var.region}.amazonaws.com/${data.aws_caller_identity.current.account_id}/${local.name_prefix}-"
```

- [ ] **Step 2: Verify Terraform validates**

Run: `terraform -chdir=terraform/environments/dev init -backend=false && terraform -chdir=terraform/environments/dev validate`
Expected: `Success! The configuration is valid.`

- [ ] **Step 3: Verify formatting**

Run: `terraform -chdir=terraform/environments/dev fmt -check -recursive ../..`
Expected: no diff. If it reports changes, run without `-check` to apply, then re-run.

- [ ] **Step 4: Commit**

```bash
git add terraform/environments/dev/main.tf
git commit -m "fix(terraform): derive SQS account id from caller identity (drop PLACEHOLDER)"
```

---

### Task 3: Create the Secrets Manager secret containers (app + DATABASE_URL)

Aurora already auto-manages its master-password secret (`manage_master_user_password = true`, exposed as `module.database.secret_arn`). The app needs `DATABASE_URL` (a full connection string), plus `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `INTERNAL_API_SECRET`, and `ANTHROPIC_API_KEY` (judge, WS-C). Create these as Secrets Manager secrets with placeholder values that operators overwrite; Terraform ignores value drift.

**Files:**
- Create: `terraform/modules/secrets/main.tf`
- Create: `terraform/modules/secrets/variables.tf`
- Create: `terraform/modules/secrets/outputs.tf`
- Modify: `terraform/environments/dev/main.tf` (instantiate the module)

**Interfaces:**
- Consumes: `var.name_prefix`.
- Produces: `secret_arns` — a `map(string)` of logical name → Secrets Manager secret ARN, for: `DATABASE_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `INTERNAL_API_SECRET`, `ANTHROPIC_API_KEY`, `OPENROUTER_MANAGEMENT_KEY`. Consumed by the API module (Task 5, API-scoped subset) and IAM (Task 4). `OPENROUTER_MANAGEMENT_KEY` is worker-only and is NOT injected into the ECS API task.

- [ ] **Step 1: Write the secrets module**

Create `terraform/modules/secrets/variables.tf`:

```hcl
variable "name_prefix" { type = string }
```

Create `terraform/modules/secrets/main.tf`:

```hcl
locals {
  # Logical env-var name -> whether Terraform seeds a placeholder version.
  app_secrets = [
    "DATABASE_URL",
    "GITHUB_CLIENT_ID",
    "GITHUB_CLIENT_SECRET",
    "INTERNAL_API_SECRET",
    "ANTHROPIC_API_KEY",
    "OPENROUTER_MANAGEMENT_KEY", # worker-only: mints capped per-run keys + pulls the ledger (WS-A/WS-B)
  ]
}

resource "aws_secretsmanager_secret" "app" {
  for_each = toset(local.app_secrets)
  name     = "${var.name_prefix}/${each.value}"
}

# Seed a placeholder so the ECS task can start referencing it; operators overwrite
# the real value out-of-band. Ignore value drift so `apply` never clobbers it.
resource "aws_secretsmanager_secret_version" "app" {
  for_each      = aws_secretsmanager_secret.app
  secret_id     = each.value.id
  secret_string = "REPLACE_ME"
  lifecycle {
    ignore_changes = [secret_string]
  }
}
```

Create `terraform/modules/secrets/outputs.tf`:

```hcl
output "secret_arns" {
  value = { for k, s in aws_secretsmanager_secret.app : k => s.arn }
}
```

- [ ] **Step 2: Instantiate the module in the dev environment**

In `terraform/environments/dev/main.tf`, add after the `storage` module:

```hcl
module "secrets" {
  source      = "../../modules/secrets"
  name_prefix = local.name_prefix
}
```

- [ ] **Step 3: Validate + format**

Run: `terraform -chdir=terraform/environments/dev init -backend=false && terraform -chdir=terraform/environments/dev validate && terraform -chdir=terraform/environments/dev fmt -check -recursive ../..`
Expected: valid; no fmt diff (run `fmt` without `-check` first if needed).

- [ ] **Step 4: tflint**

Run: `cd terraform && tflint --init && tflint --recursive`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add terraform/modules/secrets terraform/environments/dev/main.tf
git commit -m "feat(terraform): Secrets Manager containers for API app secrets + DATABASE_URL"
```

---

### Task 4: Grant the ECS execution role + worker role read access to the secrets

ECS injects secrets via the **execution role** (`AmazonECSTaskExecutionRolePolicy` alone does NOT grant `secretsmanager:GetSecretValue` on custom secrets). The worker role (built out in WS-A) also needs to read `DATABASE_URL`, `INTERNAL_API_SECRET`, and the OpenRouter key — grant the secret reads here so WS-A only adds the OpenRouter secret.

**Files:**
- Modify: `terraform/modules/iam/variables.tf` (add `secret_arns`)
- Modify: `terraform/modules/iam/main.tf` (execution-role secret policy + worker secret reads + worker overlay-bucket read)
- Modify: `terraform/environments/dev/main.tf` (pass `secret_arns` + overlay arn into iam)

**Interfaces:**
- Consumes: `module.secrets.secret_arns` (Task 3); `module.storage.overlay_bucket` (existing).
- Produces: execution role can `GetSecretValue` on all app secrets; worker role can `GetSecretValue` on them and `s3:GetObject` on the overlay bucket (WS-A A7).

- [ ] **Step 1: Add the variable**

In `terraform/modules/iam/variables.tf`, add:

```hcl
variable "secret_arns" {
  type    = list(string)
  default = []
}
```

- [ ] **Step 2: Grant the execution role secret access**

In `terraform/modules/iam/main.tf`, add after the execution-role attachment (line 29):

```hcl
data "aws_iam_policy_document" "api_execution_secrets" {
  statement {
    actions   = ["secretsmanager:GetSecretValue"]
    resources = var.secret_arns
  }
}

resource "aws_iam_role_policy" "api_execution_secrets" {
  count  = length(var.secret_arns) > 0 ? 1 : 0
  name   = "${var.name_prefix}-api-exec-secrets"
  role   = aws_iam_role.api_execution.id
  policy = data.aws_iam_policy_document.api_execution_secrets.json
}
```

- [ ] **Step 3: Grant the worker role secret + overlay reads**

Extend the existing `data "aws_iam_policy_document" "worker"` (lines 58-67) with two statements — add `s3:GetObject` on the overlay bucket and `secretsmanager:GetSecretValue`. Replace the block with:

```hcl
data "aws_iam_policy_document" "worker" {
  statement {
    actions   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
    resources = var.queue_arns
  }
  statement {
    actions   = ["s3:PutObject"]
    resources = ["${var.traces_raw_bucket_arn}/*"]
  }
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${var.overlay_bucket_arn}/*"]
  }
  dynamic "statement" {
    for_each = length(var.secret_arns) > 0 ? [1] : []
    content {
      actions   = ["secretsmanager:GetSecretValue"]
      resources = var.secret_arns
    }
  }
}
```

(`var.overlay_bucket_arn` already exists in `iam/variables.tf`.)

- [ ] **Step 4: Wire the arns from the environment**

In `terraform/environments/dev/main.tf`, update the `iam` module block to pass the secret arns:

```hcl
module "iam" {
  source                = "../../modules/iam"
  name_prefix           = local.name_prefix
  overlay_bucket_arn    = "arn:aws:s3:::${module.storage.overlay_bucket}"
  traces_raw_bucket_arn = "arn:aws:s3:::${module.storage.traces_raw_bucket}"
  queue_arns            = values(module.queue.queue_arns)
  secret_arns           = values(module.secrets.secret_arns)
}
```

- [ ] **Step 5: Validate + format + lint**

Run: `terraform -chdir=terraform/environments/dev init -backend=false && terraform -chdir=terraform/environments/dev validate && terraform -chdir=terraform/environments/dev fmt -check -recursive ../.. && cd terraform && tflint --recursive`
Expected: valid, no fmt diff, no lint errors.

- [ ] **Step 6: Commit**

```bash
git add terraform/modules/iam terraform/environments/dev/main.tf
git commit -m "feat(terraform): grant ECS exec + worker roles Secrets Manager + overlay reads"
```

---

### Task 5: Inject secrets into the ECS task definition

The task definition (`modules/api/main.tf:76-84`) only sets plaintext `environment`. Add a `secrets` block (name → Secrets Manager ARN) so the required app secrets are injected at runtime.

**Files:**
- Modify: `terraform/modules/api/variables.tf` (add `container_secrets`)
- Modify: `terraform/modules/api/main.tf` (task-def `secrets`)
- Modify: `terraform/environments/dev/main.tf` (pass `container_secrets`)

**Interfaces:**
- Consumes: `module.secrets.secret_arns` (Task 3).
- Produces: an ECS task whose container gets `DATABASE_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `INTERNAL_API_SECRET`, `ANTHROPIC_API_KEY` from Secrets Manager, plus the existing plaintext env (`AWS_REGION`, `OVERLAY_BUCKET`, `TRACES_RAW_BUCKET`, `QUEUE_URL_PREFIX`).

- [ ] **Step 1: Add the variable**

In `terraform/modules/api/variables.tf`, add:

```hcl
variable "container_secrets" {
  type    = map(string) # env var name -> Secrets Manager secret ARN
  default = {}
}
```

- [ ] **Step 2: Add the `secrets` block to the container definition**

In `terraform/modules/api/main.tf`, update the container definition (lines 76-84) to add `secrets`:

```hcl
  container_definitions = jsonencode([
    {
      name         = "api"
      image        = var.image
      essential    = true
      portMappings = [{ containerPort = 8080 }]
      environment  = [for k, v in var.container_env : { name = k, value = v }]
      secrets      = [for k, v in var.container_secrets : { name = k, valueFrom = v }]
    }
  ])
```

- [ ] **Step 3: Wire the secrets from the environment**

In `terraform/environments/dev/main.tf`, add `container_secrets` to the `api` module block:

```hcl
  container_secrets = {
    DATABASE_URL         = module.secrets.secret_arns["DATABASE_URL"]
    GITHUB_CLIENT_ID     = module.secrets.secret_arns["GITHUB_CLIENT_ID"]
    GITHUB_CLIENT_SECRET = module.secrets.secret_arns["GITHUB_CLIENT_SECRET"]
    INTERNAL_API_SECRET  = module.secrets.secret_arns["INTERNAL_API_SECRET"]
    ANTHROPIC_API_KEY    = module.secrets.secret_arns["ANTHROPIC_API_KEY"]
  }
```

Note: `ANTHROPIC_API_KEY` is not in `api/src/env.ts`'s required schema — WS-C adds it. Injecting it now is harmless (extra env is ignored by Zod). Leave it so WS-C needs no Terraform change.

- [ ] **Step 4: Validate + format + lint**

Run: `terraform -chdir=terraform/environments/dev init -backend=false && terraform -chdir=terraform/environments/dev validate && terraform -chdir=terraform/environments/dev fmt -check -recursive ../.. && cd terraform && tflint --recursive`
Expected: valid, no fmt diff, no lint errors.

- [ ] **Step 5: Commit**

```bash
git add terraform/modules/api terraform/environments/dev/main.tf
git commit -m "feat(terraform): inject API app secrets into ECS task from Secrets Manager"
```

---

### Task 6: Add an ECR repository for the API image

Terraform must own the ECR repo the deploy pipeline pushes to and the ECS service pulls from.

**Files:**
- Create: `terraform/modules/ecr/main.tf`
- Create: `terraform/modules/ecr/variables.tf`
- Create: `terraform/modules/ecr/outputs.tf`
- Modify: `terraform/environments/dev/main.tf`
- Modify: `terraform/environments/dev/outputs.tf`

**Interfaces:**
- Consumes: `var.name_prefix`.
- Produces: `repository_url` output (used by the deploy workflow, Task 9).

- [ ] **Step 1: Write the ECR module**

Create `terraform/modules/ecr/variables.tf`:

```hcl
variable "name_prefix" { type = string }
```

Create `terraform/modules/ecr/main.tf`:

```hcl
resource "aws_ecr_repository" "api" {
  name                 = "${var.name_prefix}-api"
  image_tag_mutability = "MUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
}
```

Create `terraform/modules/ecr/outputs.tf`:

```hcl
output "repository_url" { value = aws_ecr_repository.api.repository_url }
```

- [ ] **Step 2: Instantiate + output**

In `terraform/environments/dev/main.tf`, add:

```hcl
module "ecr" {
  source      = "../../modules/ecr"
  name_prefix = local.name_prefix
}
```

In `terraform/environments/dev/outputs.tf`, add:

```hcl
output "ecr_repository_url" { value = module.ecr.repository_url }
```

- [ ] **Step 3: Validate + format + lint**

Run: `terraform -chdir=terraform/environments/dev init -backend=false && terraform -chdir=terraform/environments/dev validate && terraform -chdir=terraform/environments/dev fmt -check -recursive ../.. && cd terraform && tflint --recursive`
Expected: valid, no fmt diff, no lint errors.

- [ ] **Step 4: Commit**

```bash
git add terraform/modules/ecr terraform/environments/dev/main.tf terraform/environments/dev/outputs.tf
git commit -m "feat(terraform): ECR repository for the API image"
```

---

### Task 7: Add HTTPS listener support (ACM cert) to the API ALB

The ALB currently serves plain HTTP on :80 (`modules/api/main.tf:58-66`). Add an optional HTTPS :443 listener gated on a supplied ACM certificate ARN, keeping :80 as an HTTP→HTTPS redirect when the cert is present. Gated so static validation still passes with no cert (dev/no-domain).

**Files:**
- Modify: `terraform/modules/api/variables.tf` (add `certificate_arn`)
- Modify: `terraform/modules/api/main.tf` (conditional HTTPS listener + redirect)
- Modify: `terraform/environments/dev/variables.tf` (add `api_certificate_arn`)
- Modify: `terraform/environments/dev/main.tf` (pass it through)

**Interfaces:**
- Consumes: `var.api_certificate_arn` (empty by default).
- Produces: HTTPS termination at the ALB when a cert is provided.

- [ ] **Step 1: Add the module variable**

In `terraform/modules/api/variables.tf`, add:

```hcl
variable "certificate_arn" {
  type    = string
  default = ""
}
```

- [ ] **Step 2: Make the HTTP listener conditional + add HTTPS**

In `terraform/modules/api/main.tf`, replace the `aws_lb_listener "http"` resource (lines 58-66) with:

```hcl
locals {
  https_enabled = var.certificate_arn != ""
}

# When HTTPS is enabled, :80 redirects to :443; otherwise :80 forwards directly.
resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.this.arn
  port              = 80
  protocol          = "HTTP"

  dynamic "default_action" {
    for_each = local.https_enabled ? [1] : []
    content {
      type = "redirect"
      redirect {
        port        = "443"
        protocol    = "HTTPS"
        status_code = "HTTP_301"
      }
    }
  }

  dynamic "default_action" {
    for_each = local.https_enabled ? [] : [1]
    content {
      type             = "forward"
      target_group_arn = aws_lb_target_group.this.arn
    }
  }
}

resource "aws_lb_listener" "https" {
  count             = local.https_enabled ? 1 : 0
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.certificate_arn
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.this.arn
  }
}
```

Update the ECS service `depends_on` (line 102) to tolerate either listener:

```hcl
  depends_on = [aws_lb_listener.http]
```

(Leave as-is — the HTTP listener always exists.)

- [ ] **Step 3: Thread the cert arn through the environment**

In `terraform/environments/dev/variables.tf`, add:

```hcl
variable "api_certificate_arn" {
  type        = string
  description = "ACM certificate ARN for the API ALB HTTPS listener; empty = HTTP only (dev)."
  default     = ""
}
```

In `terraform/environments/dev/main.tf`, add to the `api` module block:

```hcl
  certificate_arn = var.api_certificate_arn
```

- [ ] **Step 4: Validate (no cert) + format + lint**

Run: `terraform -chdir=terraform/environments/dev init -backend=false && terraform -chdir=terraform/environments/dev validate && terraform -chdir=terraform/environments/dev fmt -check -recursive ../.. && cd terraform && tflint --recursive`
Expected: valid with `api_certificate_arn=""` (HTTP-only path), no fmt diff, no lint errors.

- [ ] **Step 5: Commit**

```bash
git add terraform/modules/api terraform/environments/dev/variables.tf terraform/environments/dev/main.tf
git commit -m "feat(terraform): optional HTTPS listener on the API ALB (ACM cert-gated)"
```

---

### Task 8: Add a one-shot migration script for deploy

Migrations run via `drizzle-kit migrate` (`api/package.json:11`). Provide a container-runnable entrypoint the deploy pipeline invokes as a one-shot ECS task (same image, overridden command) so Aurora is migrated on deploy (spec WS-F F6).

**Files:**
- Create: `api/scripts/migrate.sh`
- Modify: `api/package.json` (add a `db:migrate:deploy` script alias — optional convenience)

**Interfaces:**
- Consumes: `DATABASE_URL` from env (injected as a secret in the one-shot task, Task 9).
- Produces: an idempotent migration entrypoint runnable as `bun run db:migrate` or `bash scripts/migrate.sh` inside the image.

- [ ] **Step 1: Write the migration entrypoint**

Create `api/scripts/migrate.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required for migration}"
cd "$(dirname "$0")/.."
bun run db:migrate
echo "migrations applied"
```

Make it executable: `chmod +x api/scripts/migrate.sh`.

- [ ] **Step 2: Verify it runs against the test Postgres**

Run:
```bash
docker compose -f api/docker-compose.test.yml up -d
DATABASE_URL=postgres://arena:arena@localhost:5433/arena bash api/scripts/migrate.sh
```
Expected: `migrations applied` (uses the existing test DB from WS-D Task 7 / api-ci; port per `api/docker-compose.test.yml`). If the compose file maps a different host port, use it.

- [ ] **Step 3: Confirm the migration is a no-op on second run**

Run the same command again.
Expected: `migrations applied` with drizzle reporting no pending migrations (idempotent).

- [ ] **Step 4: Commit**

```bash
git add api/scripts/migrate.sh
git commit -m "feat(api): one-shot migration entrypoint for deploy"
```

---

### Task 9: GitHub OIDC + ECR build/push + Terraform plan/apply deploy workflow

Add the deploy pipeline: OIDC auth to AWS (no static keys), build+push the API image to ECR, `terraform plan` on PR and `apply` on merge to `main`, then run the one-shot migration task and force a new ECS deployment. The OIDC IAM role itself is created in Terraform (Task 10) — this task consumes its ARN via a repo variable.

**Files:**
- Create: `.github/workflows/deploy.yml`

**Interfaces:**
- Consumes: repo variables `AWS_DEPLOY_ROLE_ARN`, `AWS_REGION`, `ECR_REPOSITORY_URL`, `ECS_CLUSTER_ARN`, `ECS_SERVICE`, `MIGRATE_TASK_DEF`, `MIGRATE_SUBNETS`, `MIGRATE_SECURITY_GROUP` (set post-first-apply from Terraform outputs); the S3 backend config secrets (`TF_BACKEND_BUCKET`, `TF_BACKEND_KEY`, `TF_BACKEND_REGION`, `TF_BACKEND_DDB_TABLE`).
- Produces: an image tagged with the commit SHA in ECR + an updated ECS service.

- [ ] **Step 1: Write the deploy workflow**

Create `.github/workflows/deploy.yml`:

```yaml
name: Deploy
on:
  pull_request:
    paths: ['api/**', 'terraform/**', 'shared/**', '.github/workflows/deploy.yml']
  push:
    branches: ['main']
    paths: ['api/**', 'terraform/**', 'shared/**']

permissions:
  id-token: write   # OIDC
  contents: read

concurrency:
  group: deploy-${{ github.ref }}
  cancel-in-progress: false

jobs:
  plan:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ vars.AWS_DEPLOY_ROLE_ARN }}
          aws-region: ${{ vars.AWS_REGION }}
      - uses: hashicorp/setup-terraform@v3
        with:
          terraform_version: '1.14.9'
      - name: terraform plan
        run: |
          terraform -chdir=terraform/environments/dev init \
            -backend-config="bucket=${{ secrets.TF_BACKEND_BUCKET }}" \
            -backend-config="key=${{ secrets.TF_BACKEND_KEY }}" \
            -backend-config="region=${{ secrets.TF_BACKEND_REGION }}" \
            -backend-config="dynamodb_table=${{ secrets.TF_BACKEND_DDB_TABLE }}"
          terraform -chdir=terraform/environments/dev plan -input=false

  deploy:
    if: github.event_name == 'push' && github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ vars.AWS_DEPLOY_ROLE_ARN }}
          aws-region: ${{ vars.AWS_REGION }}
      - uses: aws-actions/amazon-ecr-login@v2
        id: ecr
      - name: Build + push API image
        run: |
          IMAGE="${{ vars.ECR_REPOSITORY_URL }}:${GITHUB_SHA}"
          docker build -f api/Dockerfile -t "$IMAGE" .
          docker push "$IMAGE"
          echo "IMAGE=$IMAGE" >> "$GITHUB_ENV"
      - uses: hashicorp/setup-terraform@v3
        with:
          terraform_version: '1.14.9'
      - name: terraform apply (image tag)
        run: |
          terraform -chdir=terraform/environments/dev init \
            -backend-config="bucket=${{ secrets.TF_BACKEND_BUCKET }}" \
            -backend-config="key=${{ secrets.TF_BACKEND_KEY }}" \
            -backend-config="region=${{ secrets.TF_BACKEND_REGION }}" \
            -backend-config="dynamodb_table=${{ secrets.TF_BACKEND_DDB_TABLE }}"
          terraform -chdir=terraform/environments/dev apply -input=false -auto-approve \
            -var="api_image=${IMAGE}"
      - name: Run DB migration (one-shot ECS task)
        run: |
          aws ecs run-task \
            --cluster "${{ vars.ECS_CLUSTER_ARN }}" \
            --launch-type FARGATE \
            --task-definition "${{ vars.MIGRATE_TASK_DEF }}" \
            --network-configuration "awsvpcConfiguration={subnets=[${{ vars.MIGRATE_SUBNETS }}],securityGroups=[${{ vars.MIGRATE_SECURITY_GROUP }}],assignPublicIp=DISABLED}" \
            --overrides '{"containerOverrides":[{"name":"api","command":["bash","scripts/migrate.sh"]}]}' \
            --region "${{ vars.AWS_REGION }}"
      - name: Force new ECS deployment
        run: |
          aws ecs update-service --cluster "${{ vars.ECS_CLUSTER_ARN }}" \
            --service "${{ vars.ECS_SERVICE }}" --force-new-deployment \
            --region "${{ vars.AWS_REGION }}"
```

Note: the migration task definition (`MIGRATE_TASK_DEF`) reuses the API image with an overridden command; it is registered by Terraform or a bootstrap step. If a dedicated migrate task-def is not yet defined, the one-shot can run the API task-def with the command override shown. Document this in the workflow comment.

- [ ] **Step 2: Lint the workflow YAML**

Run: `bunx --yes js-yaml .github/workflows/deploy.yml >/dev/null && echo "yaml ok"`
Expected: `yaml ok`. (Per the project gotcha: expression literals must use single quotes; verify no double-quoted `${{ }}` literals exist.)

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/deploy.yml
git commit -m "ci: OIDC deploy pipeline (ECR build/push + terraform plan/apply + migrate)"
```

---

### Task 10: Terraform for the GitHub OIDC deploy role

Create the GitHub OIDC provider + a deploy role the workflow assumes, scoped to this repo. The role needs broad-ish permissions for `terraform apply` (it manages the whole stack) + ECR push + ECS run-task/update-service.

**Files:**
- Create: `terraform/modules/oidc/main.tf`
- Create: `terraform/modules/oidc/variables.tf`
- Create: `terraform/modules/oidc/outputs.tf`
- Modify: `terraform/environments/dev/main.tf`
- Modify: `terraform/environments/dev/variables.tf`
- Modify: `terraform/environments/dev/outputs.tf`

**Interfaces:**
- Consumes: `var.github_repo` (e.g. `mcclurejt/harness-arena`).
- Produces: `deploy_role_arn` output → set as the repo variable `AWS_DEPLOY_ROLE_ARN` consumed by Task 9.

- [ ] **Step 1: Write the OIDC module**

Create `terraform/modules/oidc/variables.tf`:

```hcl
variable "name_prefix" { type = string }
variable "github_repo" {
  type        = string
  description = "owner/repo allowed to assume the deploy role via OIDC"
}
```

Create `terraform/modules/oidc/main.tf`:

```hcl
data "aws_caller_identity" "current" {}

resource "aws_iam_openid_connect_provider" "github" {
  url             = "https://token.actions.githubusercontent.com"
  client_id_list  = ["sts.amazonaws.com"]
  thumbprint_list = ["6938fd4d98bab03faadb97b34396831e3780aea1"]
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${var.github_repo}:*"]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name               = "${var.name_prefix}-deploy"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}

# Deploy needs to manage the full stack via terraform apply, push images, and
# roll ECS. Scope to the account; tighten later if needed.
# FOLLOW-UP: PowerUserAccess + IAMFullAccess is intentionally broad for a
# single-env deploy role. Tighten to a least-privilege policy scoped to the
# resources this stack manages (ECS, ECR, RDS, SQS, S3, Secrets Manager, the
# specific IAM roles) once the resource set is stable. Tracked as a follow-up.
resource "aws_iam_role_policy_attachment" "deploy_power" {
  role       = aws_iam_role.deploy.name
  policy_arn = "arn:aws:iam::aws:policy/PowerUserAccess"
}

resource "aws_iam_role_policy_attachment" "deploy_iam" {
  role       = aws_iam_role.deploy.name
  policy_arn = "arn:aws:iam::aws:policy/IAMFullAccess"
}
```

Create `terraform/modules/oidc/outputs.tf`:

```hcl
output "deploy_role_arn" { value = aws_iam_role.deploy.arn }
```

- [ ] **Step 2: Instantiate + variable + output**

In `terraform/environments/dev/variables.tf`, add:

```hcl
variable "github_repo" {
  type    = string
  default = "mcclurejt/harness-arena"
}
```

In `terraform/environments/dev/main.tf`, add:

```hcl
module "oidc" {
  source      = "../../modules/oidc"
  name_prefix = local.name_prefix
  github_repo = var.github_repo
}
```

In `terraform/environments/dev/outputs.tf`, add:

```hcl
output "deploy_role_arn" { value = module.oidc.deploy_role_arn }
```

- [ ] **Step 3: Validate + format + lint**

Run: `terraform -chdir=terraform/environments/dev init -backend=false && terraform -chdir=terraform/environments/dev validate && terraform -chdir=terraform/environments/dev fmt -check -recursive ../.. && cd terraform && tflint --recursive`
Expected: valid, no fmt diff, no lint errors.

- [ ] **Step 4: Commit**

```bash
git add terraform/modules/oidc terraform/environments/dev/main.tf terraform/environments/dev/variables.tf terraform/environments/dev/outputs.tf
git commit -m "feat(terraform): GitHub OIDC provider + deploy role"
```

---

### Task 11: Wire the worker AMI variable + operator runbook (WS-A handoff)

WS-A builds the worker daemon + AMI. This task prepares the Terraform variable wiring and an operator runbook so WS-A only needs to set an AMI id, plus documents the manual secret-seeding steps (spec WS-G G1/G3).

**Files:**
- Create: `docs/deploy-runbook.md`
- Modify: `terraform/environments/dev/variables.tf` (document `worker_ami_ids` usage — already exists; add a per-benchmark example in a comment)

**Interfaces:**
- Consumes: Terraform outputs from prior tasks.
- Produces: a step-by-step operator runbook for first deploy + secret seeding.

- [ ] **Step 1: Write the deploy runbook**

Create `docs/deploy-runbook.md` documenting, in order:

```markdown
# Deploy runbook (dev)

Prerequisites (manual, one-time):
1. Create the Terraform S3 backend bucket + DynamoDB lock table; set GitHub
   secrets TF_BACKEND_BUCKET / TF_BACKEND_KEY / TF_BACKEND_REGION /
   TF_BACKEND_DDB_TABLE.
2. First `terraform apply` (locally with admin creds, or via the deploy
   workflow once the OIDC role exists) creates: VPC, S3, SQS, Aurora, ECR,
   Secrets Manager containers, IAM (incl. OIDC deploy role), ECS API service.
3. Read `terraform output deploy_role_arn` and set the repo variable
   AWS_DEPLOY_ROLE_ARN. Set AWS_REGION, ECR_REPOSITORY_URL (`ecr_repository_url`
   output), ECS_CLUSTER_ARN, ECS_SERVICE, and the MIGRATE_* variables from
   outputs.
4. Seed real secret values (Secrets Manager console or CLI) for:
   DATABASE_URL, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, INTERNAL_API_SECRET,
   ANTHROPIC_API_KEY. DATABASE_URL is assembled from the Aurora endpoint
   (`db_endpoint` output) + the auto-managed master-password secret
   (module.database.secret_arn): `postgres://arena:<password>@<endpoint>:5432/arena`.
5. Build the worker AMI (WS-A) and set `worker_ami_ids = { terminal_bench = "ami-..." }`.

Routine deploy: merge to main → deploy.yml builds+pushes the image, applies
terraform with the new tag, runs the one-shot migration task, forces a new
ECS deployment.

Secret placement summary (spec WS-G):
- API (ECS): DATABASE_URL, GITHUB_CLIENT_*, INTERNAL_API_SECRET, ANTHROPIC_API_KEY — Secrets Manager, injected via task-def `secrets`.
- Worker (EC2): DATABASE_URL, INTERNAL_API_SECRET, OPENROUTER_MANAGEMENT_KEY — Secrets Manager, read by the daemon (WS-A).
- Deploy (CI): AWS via OIDC role (no static keys); TF backend config as GitHub secrets.
- UI (Vercel): NEXT_PUBLIC_ARENA_API_URL, AUTH_* / GitHub OAuth — Vercel env (WS-E).
- Removed/obsolete: RESULTS_BOT_TOKEN, GH_RUNNER_TOKEN, EVAL_BOX_SSH, NEON_* , DATABASE_URL_UNPOOLED, RESULTS_BASE, EVAL_RUNS_ON.
```

- [ ] **Step 2: Add the per-benchmark AMI comment**

In `terraform/environments/dev/variables.tf`, update the `worker_ami_ids` description/comment to include an example:

```hcl
variable "worker_ami_ids" {
  type        = map(string)
  description = "benchmark name -> AMI id for that benchmark's worker pool. Example: { terminal_bench = \"ami-0123\" }. Built in WS-A."
  default     = {}
}
```

- [ ] **Step 3: Validate + format**

Run: `terraform -chdir=terraform/environments/dev init -backend=false && terraform -chdir=terraform/environments/dev validate && terraform -chdir=terraform/environments/dev fmt -check -recursive ../..`
Expected: valid, no fmt diff.

- [ ] **Step 4: Commit**

```bash
git add docs/deploy-runbook.md terraform/environments/dev/variables.tf
git commit -m "docs: deploy runbook + secret placement; document worker_ami_ids (WS-A handoff)"
```

---

### Task 12: Full-stack Terraform validation sweep

Confirm the whole configuration validates, formats, and lints as one, and that the deploy workflow YAML parses.

**Files:**
- None modified. Verification only.

- [ ] **Step 1: Validate + format + lint the full stack**

Run:
```bash
terraform -chdir=terraform/environments/dev init -backend=false
terraform -chdir=terraform/environments/dev validate
terraform -chdir=terraform/environments/dev fmt -check -recursive ../..
cd terraform && tflint --init && tflint --recursive
```
Expected: valid, no fmt diff, no lint errors.

- [ ] **Step 2: Confirm the API image build still works**

Run: `bash api/test/docker-build.test.sh`
Expected: `docker-build smoke: OK`.

- [ ] **Step 3: Confirm no PLACEHOLDER account id remains**

Run: `grep -rn "PLACEHOLDER" terraform/`
Expected: no matches (the `ami-00000000000000000` default is intentional until WS-A supplies an AMI, and is not a PLACEHOLDER token).

- [ ] **Step 4: No commit (verification only)**

If Steps 1–3 surfaced a fix, commit it with an explanatory message; otherwise this task produces no commit.

---

## Self-Review

**Spec coverage (WS-F F1–F6, WS-G G1–G4):**
- F1 (api/Dockerfile, Bun): Task 1. ✅
- F2 (CI build+push to ECR, set `api_image`): Task 6 (ECR repo) + Task 9 (build/push + `-var api_image`). ✅
- F3 (worker AMI → `worker_ami_ids`): variable wiring + runbook in Task 11; the AMI *build* is WS-A (correctly deferred, handoff documented). ✅ (foundation)
- F4 (QUEUE_URL_PREFIX, ALB HTTPS, inject DATABASE_URL/GITHUB_CLIENT_*/INTERNAL_API_SECRET): Task 2 (queue prefix), Task 7 (HTTPS), Tasks 3–5 (secret injection). ✅
- F5 (terraform apply via OIDC): Task 9 (workflow) + Task 10 (OIDC role). ✅
- F6 (migration on deploy): Task 8 (entrypoint) + Task 9 (one-shot task step). ✅
- G1 (Secrets Manager entries wired to ECS + worker env): Tasks 3–5 (ECS) + Task 4 (worker read grant) + Task 11 (worker daemon consumption handoff to WS-A). ✅
- G2 (GitHub OIDC role): Task 10. ✅
- G3 (UI secrets in Vercel): documented in the Task 11 runbook; the UI env change is WS-E/WS-D Task 6. Noted (out-of-scope config op). ✅ (documented)
- G4 (purge obsolete secrets): the runbook (Task 11) lists them as removed; deleting them from GitHub environments is a manual op shared with WS-H. Documented. ✅ (documented)

**Placeholder scan:** No unresolved TODO/TBD as work. The `MIGRATE_TASK_DEF` note in Task 9 is an operational config value set from Terraform outputs (documented in the runbook), not a code placeholder. The `ami-00000000000000000` default is a deliberate, spec-acknowledged WS-A handoff, verified excluded in Task 12 Step 3.

**Type/name consistency:** Terraform var/output names are consistent across modules and the environment: `secret_arns` (secrets module output, iam input), `container_secrets` (api module var), `repository_url`/`ecr_repository_url`, `deploy_role_arn`. The five app-secret env names (`DATABASE_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `INTERNAL_API_SECRET`, `ANTHROPIC_API_KEY`) match `api/src/env.ts` required names (plus `ANTHROPIC_API_KEY` for WS-C, intentionally pre-provisioned). Docker `CMD ["bun","run","start"]` matches `api/package.json` `start`; migration override `bash scripts/migrate.sh` matches Task 8's file path.

**Dependencies noted:** WS-A consumes the worker secret grants (Task 4), the AMI variable (Task 11), and the overlay-bucket read (Task 4 Step 3, satisfying spec WS-A A7). WS-C consumes the pre-provisioned `ANTHROPIC_API_KEY`. WS-D Task 6 already sets the UI `NEXT_PUBLIC_ARENA_API_URL` env; this plan's runbook references it, no conflict.

**Follow-ups surfaced:**
- Tighten the OIDC deploy role from `PowerUserAccess` + `IAMFullAccess` to a least-privilege policy once the managed resource set is stable (noted inline in Task 10).
