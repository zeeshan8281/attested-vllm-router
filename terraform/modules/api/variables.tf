variable "name_prefix" { type = string }
variable "vpc_id" { type = string }
variable "public_subnet_ids" { type = list(string) }
variable "private_subnet_ids" { type = list(string) }
variable "image" { type = string }
variable "task_role_arn" { type = string }
variable "execution_role_arn" { type = string }
variable "container_env" {
  type    = map(string)
  default = {}
}
variable "container_secrets" {
  type    = map(string) # env var name -> Secrets Manager secret ARN
  default = {}
}
variable "desired_count" {
  type    = number
  default = 2
}
variable "certificate_arn" {
  type    = string
  default = ""
}
