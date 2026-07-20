variable "region" {
  type    = string
  default = "us-east-1"
}

variable "benchmarks" {
  type        = list(string)
  description = "Benchmark names; one SQS queue and one worker ASG per entry."
  default     = ["terminal_bench", "harness_bench"]
}
