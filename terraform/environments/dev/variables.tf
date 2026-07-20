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
  description = "benchmark name -> AMI id for that benchmark's worker pool"
  default     = {}
}
