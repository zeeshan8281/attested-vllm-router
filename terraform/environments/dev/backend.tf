terraform {
  backend "s3" {
    # bucket / key / region / dynamodb_table supplied via -backend-config in CI.
    # Left partial so `terraform init -backend=false` works for static validation.
  }
}
