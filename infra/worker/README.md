# Worker AMI

The worker-pool ASG launches instances from a baked AMI that already contains
everything the daemon needs at runtime. On boot, `user_data` (rendered from
[`bootstrap.sh`](./bootstrap.sh)) fetches secrets from Secrets Manager, writes
`/etc/arena-worker.env`, and starts the daemon under systemd via
[`arena-worker.service`](./arena-worker.service).

## What the AMI must contain

- **Docker** (+ daemon enabled) — Harbor and evaluation containers run under it.
- **Harbor** — the container-eval harness the worker shells out to.
- **Node 20+** at `/usr/bin/node` — runs `worker/src/index.mjs`.
- **Vendored pi** — extracted from `vendor/pi/pi.tgz`.
- **agent/ adapter** on `PYTHONPATH` (include `/opt/arena/agent`).
- This repo (`competition/` + `worker/` + `agent/` + `vendor/`) copied to
  `/opt/arena`.
- Installed worker dependencies (`bun install` / `npm install` in `worker/`).
- The systemd unit installed at `/etc/systemd/system/arena-worker.service`
  (enabled at boot by `bootstrap.sh`, not baked-enabled, so it only starts once
  `/etc/arena-worker.env` exists).

## Bake steps (manual or Packer, base Ubuntu 22.04+)

1. **Base image**: latest Ubuntu 22.04 LTS AMI for the target region/arch.
2. **Docker**:
   ```bash
   curl -fsSL https://get.docker.com | sh
   systemctl enable docker
   ```
3. **Node 20+**:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
   apt-get install -y nodejs
   ```
   Confirm `command -v node` is `/usr/bin/node` (matches the systemd
   `ExecStart`); symlink if your install lands elsewhere.
4. **Harbor**: install per the Harbor docs so the worker can invoke it.
5. **Copy repo**:
   ```bash
   mkdir -p /opt/arena
   # rsync/scp this repo (competition/ worker/ agent/ vendor/) into /opt/arena
   ```
6. **Vendored pi**:
   ```bash
   tar -xzf /opt/arena/vendor/pi/pi.tgz -C /opt/arena/vendor/pi
   ```
7. **PYTHONPATH** (include the agent adapter) — set it system-wide so the
   worker's child processes inherit it:
   ```bash
   echo 'PYTHONPATH=/opt/arena/agent:${PYTHONPATH:-}' >>/etc/environment
   ```
8. **Worker deps**:
   ```bash
   cd /opt/arena/worker && npm install   # or: bun install
   ```
9. **systemd unit** (install, do NOT `enable` here — `bootstrap.sh` enables it
   after the env file is written):
   ```bash
   install -m 644 /opt/arena/infra/worker/arena-worker.service \
     /etc/systemd/system/arena-worker.service
   ```
10. **Create the AMI** from the stopped instance and note the AMI id.

## Register the AMI

Feed the resulting AMI id into Terraform via `worker_ami_ids`, keyed by
benchmark name, e.g.:

```hcl
worker_ami_ids = {
  terminal_bench = "ami-0123456789abcdef0"
}
```

`terraform/modules/worker-pool` renders `bootstrap.sh` into the launch template
`user_data`, substituting `__REGION__`, `__API_BASE__`, `__QUEUE_URL__`,
`__OVERLAY_BUCKET__`, `__TRACES_RAW_BUCKET__`, and `__SECRET_PREFIX__`.

## Secrets

`bootstrap.sh` reads `INTERNAL_API_SECRET` and `OPENROUTER_MANAGEMENT_KEY` from
Secrets Manager under `${secret_prefix}/<name>` and writes them to
`/etc/arena-worker.env` (mode `600`). Both must exist in the Secrets Manager set
for the environment (see the `secrets` module).
