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
  type    = string
  default = "public.ecr.aws/nginx/nginx:latest" # placeholder until the api image pipeline exists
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
