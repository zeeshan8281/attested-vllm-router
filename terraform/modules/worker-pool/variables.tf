variable "name_prefix" { type = string }
variable "benchmark" { type = string }
variable "vpc_id" { type = string }
variable "private_subnet_ids" { type = list(string) }
variable "ami_id" { type = string }
variable "instance_type" {
  type    = string
  default = "m6i.4xlarge"
}
variable "instance_profile_name" { type = string }
variable "queue_name" { type = string }
variable "min_size" {
  type    = number
  default = 0
}
variable "max_size" {
  type    = number
  default = 4
}
variable "region" { type = string }
variable "api_base" { type = string }
variable "queue_url" { type = string }
variable "overlay_bucket" { type = string }
variable "traces_raw_bucket" { type = string }
variable "secret_prefix" { type = string }
