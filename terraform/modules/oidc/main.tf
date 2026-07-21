# The GitHub Actions OIDC provider is account-wide and may already exist (shared
# across repos). Look it up instead of creating it to avoid EntityAlreadyExists.
data "aws_iam_openid_connect_provider" "github" {
  url = "https://token.actions.githubusercontent.com"
}

# GitHub switched repos created after 2026-07-15 (and renamed/transferred repos)
# to "immutable subject claims", where the sub embeds numeric owner/repo IDs:
#   repo:OWNER@OWNER-ID/REPO@REPO-ID:ref:refs/heads/BRANCH
# (see https://docs.github.com/en/actions/reference/security/oidc). The legacy
# format is repo:OWNER/REPO:... . We accept BOTH so the role works regardless of
# which format GitHub emits. The "@" separator cannot appear in GitHub owner or
# repo names, so "OWNER@*/REPO@*" only matches the immutable form for this repo.
locals {
  github_owner = split("/", var.github_repo)[0]
  github_name  = split("/", var.github_repo)[1]
  # Legacy sub + immutable (ID-suffixed) sub for the same owner/repo.
  allowed_subs = [
    "repo:${var.github_repo}:*",
    "repo:${local.github_owner}@*/${local.github_name}@*:*",
  ]
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [data.aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = local.allowed_subs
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
