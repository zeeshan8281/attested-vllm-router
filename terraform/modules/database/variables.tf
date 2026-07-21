variable "name_prefix" { type = string }
variable "vpc_id" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "ingress_security_group_ids" {
  type    = list(string)
  default = []
}
variable "min_acu" {
  type    = number
  default = 0.5
}
variable "max_acu" {
  type    = number
  default = 4
}
variable "engine_version" {
  type        = string
  description = "aurora-postgresql engine version (must be an available standard version, e.g. 16.13)."
  default     = "16.13"
}
