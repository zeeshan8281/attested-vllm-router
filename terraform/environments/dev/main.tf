locals {
  project     = "harness-arena"
  env         = "dev"
  name_prefix = "${local.project}-${local.env}"
}

module "network" {
  source = "../../modules/network"
  name   = local.name_prefix
}

module "storage" {
  source      = "../../modules/storage"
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
  container_env = {
    AWS_REGION        = var.region
    OVERLAY_BUCKET    = module.storage.overlay_bucket
    TRACES_RAW_BUCKET = module.storage.traces_raw_bucket
    QUEUE_URL_PREFIX  = "https://sqs.${var.region}.amazonaws.com/PLACEHOLDER/${local.name_prefix}-"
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
  source                = "../../modules/worker-pool"
  for_each              = toset(var.benchmarks)
  name_prefix           = local.name_prefix
  benchmark             = each.value
  vpc_id                = module.network.vpc_id
  private_subnet_ids    = module.network.private_subnet_ids
  ami_id                = lookup(var.worker_ami_ids, each.value, "ami-00000000000000000")
  instance_profile_name = module.iam.worker_instance_profile_name
  queue_name            = "${local.name_prefix}-${each.value}"
}
