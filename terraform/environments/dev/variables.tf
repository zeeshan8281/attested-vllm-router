variable "region" {
  type    = string
  default = "us-east-1"
}

variable "benchmarks" {
  type        = list(string)
  description = "Benchmark names; one SQS queue and one worker ASG per entry."
  default     = ["terminal_bench", "harness_bench"]
}

variable "api_image" {
  type = string
  # Default to the last-known-good image so a bare `terraform apply` never reverts
  # the service to a placeholder or an older tag. CI (deploy.yml) overrides this
  # with the fresh commit-SHA tag via -var on every push to main.
  default = "129166769348.dkr.ecr.us-east-1.amazonaws.com/harness-arena-dev-api:ab62efe1a7f04da4149516ab944dd47db30a80a0"
}

variable "worker_ami_ids" {
  type        = map(string)
  description = "benchmark name -> AMI id for that benchmark's worker pool. Example: { terminal_bench = \"ami-0123\" }. Built in WS-A."
  default     = {}
}

variable "api_certificate_arn" {
  type        = string
  description = "ACM certificate ARN for the API ALB HTTPS listener; empty = HTTP only (dev)."
  default     = ""
}

variable "github_repo" {
  type    = string
  default = "mcclurejt/harness-arena"
}
