variable "name_prefix" { type = string }
variable "overlay_bucket_arn" { type = string }
variable "traces_raw_bucket_arn" { type = string }
variable "queue_arns" { type = list(string) }
variable "secret_arns" {
  type    = list(string)
  default = []
}
