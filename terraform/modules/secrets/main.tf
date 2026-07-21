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
