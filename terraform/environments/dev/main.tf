# Module blocks are added by later tasks (network, storage, queue, database, api, worker-pool, iam).
locals {
  project = "harness-arena"
  env     = "dev"
}
