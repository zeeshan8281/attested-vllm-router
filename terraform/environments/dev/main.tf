locals {
  project     = "harness-arena"
  env         = "dev"
  name_prefix = "${local.project}-${local.env}"
}

data "aws_caller_identity" "current" {}

module "oidc" {
  source      = "../../modules/oidc"
  name_prefix = local.name_prefix
  github_repo = var.github_repo
}

module "network" {
  source = "../../modules/network"
  name   = local.name_prefix
}

module "storage" {
  source      = "../../modules/storage"
  name_prefix = local.name_prefix
}

module "secrets" {
  source      = "../../modules/secrets"
  name_prefix = local.name_prefix
}

module "ecr" {
  source      = "../../modules/ecr"
  name_prefix = local.name_prefix
}

module "queue" {
  source      = "../../modules/queue"
  name_prefix = local.name_prefix
  benchmarks  = var.benchmarks
}

module "iam" {
  source                = "../../modules/iam"
  name_prefix           = local.name_prefix
  overlay_bucket_arn    = "arn:aws:s3:::${module.storage.overlay_bucket}"
  traces_raw_bucket_arn = "arn:aws:s3:::${module.storage.traces_raw_bucket}"
  queue_arns            = values(module.queue.queue_arns)
  secret_arns           = values(module.secrets.secret_arns)
}

module "api" {
  source             = "../../modules/api"
  name_prefix        = local.name_prefix
  vpc_id             = module.network.vpc_id
  public_subnet_ids  = module.network.public_subnet_ids
  private_subnet_ids = module.network.private_subnet_ids
  image              = var.api_image
  task_role_arn      = module.iam.api_task_role_arn
  execution_role_arn = module.iam.api_execution_role_arn
  certificate_arn    = var.api_certificate_arn
  container_env = {
    AWS_REGION        = var.region
    OVERLAY_BUCKET    = module.storage.overlay_bucket
    TRACES_RAW_BUCKET = module.storage.traces_raw_bucket
    QUEUE_URL_PREFIX  = "https://sqs.${var.region}.amazonaws.com/${data.aws_caller_identity.current.account_id}/${local.name_prefix}-"
  }
  container_secrets = {
    DATABASE_URL         = module.secrets.secret_arns["DATABASE_URL"]
    GITHUB_CLIENT_ID     = module.secrets.secret_arns["GITHUB_CLIENT_ID"]
    GITHUB_CLIENT_SECRET = module.secrets.secret_arns["GITHUB_CLIENT_SECRET"]
    INTERNAL_API_SECRET  = module.secrets.secret_arns["INTERNAL_API_SECRET"]
    ANTHROPIC_API_KEY    = module.secrets.secret_arns["ANTHROPIC_API_KEY"]
  }
}

module "database" {
  source                     = "../../modules/database"
  name_prefix                = local.name_prefix
  vpc_id                     = module.network.vpc_id
  private_subnet_ids         = module.network.private_subnet_ids
  ingress_security_group_ids = [module.api.service_security_group_id]
}

module "worker_pool" {
  source = "../../modules/worker-pool"
  # Only stand up a pool for benchmarks that have a real AMI. Before an AMI is
  # baked (WS-A / runbook step 5) the map is empty, so no pool is created — the
  # launch template rejects a placeholder AMI id, so we cannot pre-create at
  # desired=0. Set worker_ami_ids to add the pool.
  for_each              = { for b in var.benchmarks : b => var.worker_ami_ids[b] if contains(keys(var.worker_ami_ids), b) }
  name_prefix           = local.name_prefix
  benchmark             = each.key
  vpc_id                = module.network.vpc_id
  private_subnet_ids    = module.network.private_subnet_ids
  ami_id                = each.value
  instance_profile_name = module.iam.worker_instance_profile_name
  queue_name            = "${local.name_prefix}-${each.key}"
  region                = var.region
  api_base              = "http://${module.api.alb_dns_name}"
  queue_url             = "https://sqs.${var.region}.amazonaws.com/${data.aws_caller_identity.current.account_id}/${local.name_prefix}-${each.key}"
  overlay_bucket        = module.storage.overlay_bucket
  traces_raw_bucket     = module.storage.traces_raw_bucket
  secret_prefix         = local.name_prefix
}
