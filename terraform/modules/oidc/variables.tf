variable "name_prefix" { type = string }

variable "github_repo" {
  type        = string
  description = "owner/repo allowed to assume the deploy role via OIDC"
}
