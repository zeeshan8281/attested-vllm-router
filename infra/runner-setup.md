# Eval-box provisioning runbook (impl-spec §6.3 / §6.4)

Provisioning + operation of the single dedicated eval box for AutoRouter Arena
v2. Everything here is scripted where practical; this doc is the authoritative
sequence. One box runs both the smoke gate and the full 89-task benchmark.

## 1. Box

- **Class:** Hetzner AX52 or equivalent bare metal.
- **Specs:** 16 cores / 64 GB RAM / NVMe.
- **Sizing rationale (§6.3):** TB tasks are ~1 CPU / 2 GB each; Harbor runs
  concurrency 4, plus the runner + squid. That fits inside 16c/64G with
  headroom. A future Harness-Bench tier (offline Docker tasks, no GPU) runs on
  the same box with no infra change.
- **Single point of failure is accepted for v1.** A second box is a scaling
  decision, not a design change — do not build HA plumbing now.
- **OS:** current Ubuntu LTS.

## 2. Base install

```bash
# Docker Engine + compose plugin (official repo)
curl -fsSL https://get.docker.com | sh
sudo systemctl enable --now docker

# Unattended security updates; NTP for accurate proxy-log timestamps
sudo apt-get install -y unattended-upgrades chrony
```

Do NOT install a host firewall as an egress backstop — see §6, it is
deliberately unnecessary under this topology.

## 3. GitHub Actions self-hosted runner

The runner and two scoped Squid proxies come up together via `docker compose`
(see `docker-compose.yml`). It is registered **to the repo**, not the org.

### 3a. Runner image (build first)

The runner runs `arena-eval-runner` (see `infra/runner/Dockerfile`):
`myoung34/github-runner` plus node 22 and a python 3.12 venv holding
**harbor 0.1.18 with two build-time patches** applied fail-closed by
`infra/runner/patch-harbor.py`:

1. **`upload_dir` docker-cp fix** — unpatched, an agent that pre-creates
   `/tests` sends verifier files to `/tests/tests/…` and every task fails.
2. **Compose-template swap** — harbor's task-container compose templates are
   replaced with `infra/runner/compose-templates/*`, which attach every task
   container to the external `arena-internal` network and inject the dedicated
   `HARBOR_TASK_*` proxy settings. They deliberately do not inherit the runner's
   GitHub control-plane proxy. This is what
   implements the "Harbor MUST attach task containers to `internal`" invariant
   (§6.4) — harbor upstream has no flag for it.

Build on the box from the repo root, then reference the tag in
`docker-compose.yml`:

```bash
docker build -f infra/runner/Dockerfile -t arena-eval-runner:v1 .
```

`patch-harbor.py` sha256-verifies the pristine harbor files before touching
them, so a harbor version bump fails the image build instead of silently
running unpatched.

- **Label:** `eval` (only). `smoke.yml` and `full-run.yml` target
  `runs-on: [self-hosted, eval]`; **no other workflow may land here.** The
  static/judge `checks.yml` and `leaderboard.yml` run on GitHub-hosted runners
  — keep them off this box.
- **Ephemeral:** the runner is configured ephemeral so each job starts from a
  clean runner and cannot inherit state from a prior run.
- **Secrets:** provided by the `eval-runner` GitHub environment
  (`OPENROUTER_MANAGEMENT_KEY`, `ANTHROPIC_API_KEY`, `RESULTS_BOT_TOKEN` per §3). They are injected by Actions at job time — do NOT
  bake them into the box image or compose env.

Bring-up:

```bash
# The ubuntu/squid image drops privileges to its `proxy` user. The bind-mounted
# log directory must therefore be owned by that image user before first start.
PROXY_UID="$(docker run --rm --entrypoint sh ubuntu/squid:latest -c 'id -u proxy')"
PROXY_GID="$(docker run --rm --entrypoint sh ubuntu/squid:latest -c 'id -g proxy')"
sudo install -d -o "$PROXY_UID" -g "$PROXY_GID" -m 0750 \
  /var/log/arena-squid /var/log/arena-runner-squid

export GH_REPO_URL="https://github.com/<org>/<repo>"
export GH_RUNNER_TOKEN="<short-lived registration token>"   # Settings → Actions → Runners → New
docker compose -f infra/docker-compose.yml up -d
```

### 3b. Keep the ephemeral runner available

An Actions registration token is single-use and expires quickly. Docker must
not restart an ephemeral runner with the original token. Instead, install the
host supervisor in `infra/runner/runner-supervisor.sh`; it retrieves a
dedicated GitHub credential from an SSM SecureString, exchanges it for a fresh
registration token, and recreates the runner after every job. The long-lived
credential never enters the runner container.

The credential must be a dedicated fine-grained PAT or GitHub App installation
token limited to this repository and permitted to create runner registration
tokens. Do **not** use a personal general-purpose token.

```bash
sudo install -D -m 0755 infra/runner/runner-supervisor.sh /usr/local/sbin/harness-arena-runner-supervisor
sudo install -D -m 0644 infra/runner/harness-arena-runner.service /etc/systemd/system/harness-arena-runner.service
sudo install -D -m 0600 infra/runner/runner-supervisor.env.example /etc/harness-arena/runner-supervisor.env
# Fill in /etc/harness-arena/runner-supervisor.env, then store the dedicated
# credential in the named SecureString and grant only ssm:GetParameter on it
# to the instance role.
sudo systemctl daemon-reload
sudo systemctl enable --now harness-arena-runner
```

Confirm the runner shows up under Settings → Actions → Runners with the `eval`
label and is idle.

### 3c. Updating the proxy topology

Changes to the Harbor compose templates are baked into `arena-eval-runner:v1`.
After merging a proxy-topology update, refresh the checkout on the evaluation
box, rebuild that image, create both proxy log directories, then restart the
supervisor. The supervisor force-recreates both proxies (a git update can
replace a bind-mounted config inode), waits for their health checks, and then
registers a new ephemeral runner.

```bash
cd /opt/harness-arena
git pull --ff-only origin main
docker build -f infra/runner/Dockerfile -t arena-eval-runner:v1 .
PROXY_UID="$(docker run --rm --entrypoint sh ubuntu/squid:latest -c 'id -u proxy')"
PROXY_GID="$(docker run --rm --entrypoint sh ubuntu/squid:latest -c 'id -g proxy')"
sudo install -d -o "$PROXY_UID" -g "$PROXY_GID" -m 0750 \
  /var/log/arena-squid /var/log/arena-runner-squid
sudo install -D -m 0755 infra/runner/runner-supervisor.sh /usr/local/sbin/harness-arena-runner-supervisor
sudo systemctl restart harness-arena-runner
```

## 4. Persistent Docker image cache + pre-pull of the 89 pinned images

The 89 pinned Verified images are large; pulling them per run is wasteful. The
host Docker daemon's image store on NVMe IS the persistent cache — once warm,
Harbor's task-container starts are near-instant (§6.3). Warm it once at
provisioning (and again whenever `competition.toml`'s `image_tag` bumps).

- **Image source of truth:** each task's `docker_image` pin in its `task.toml`
  at the git commit the **harbor registry** pins for `terminal-bench@2.0` —
  that is exactly what Harbor pulls at run time. As of registry commit
  `69671fba` these are `alexgshaw/<task>:20251031` for all 89 tasks.
  (`competition.toml`'s `image_tag = "20260204"` / `xiangyangli` names a
  different image set that harbor's default registry does NOT use; switching to
  it requires a registry/task.toml override that isn't built — reconcile before
  freeze, see the OPEN note below.)
- **Task list source:** the 89 task names come from the harbor registry
  manifest, NOT a list hardcoded here; the script cross-checks them against
  `competition/anti-abuse/task-ids.txt` and fails on any diff.

Pre-pull: run `infra/prepull-images.sh` (in this directory). It derives the 89
`task.toml`-pinned image refs live from the registry and pulls each one.

The loop is idempotent — re-running only pulls changed layers. Run it after
first provisioning and after any dataset/registry bump. The cache survives
across runs because it lives in the host daemon, not in ephemeral runner work
dirs.

> **OPEN (pre-freeze):** `competition.toml`'s `image_tag = "20260204"`
> (`xiangyangli/<task>`, the Verified/2.1 set) vs the registry's
> `alexgshaw/<task>:20251031` pins. Both exist on Docker Hub, but harbor 0.1.18
> resolves images from the registry-pinned `task.toml`s, so today the
> `alexgshaw` set is what actually runs. Either point the runner at a forked
> registry/task set that pins `xiangyangli/<task>:20260204`, or fix
> `competition.toml` to record reality.

**Node runtime in task images (SEC M7).** `agent/install-pi.sh.j2` installs a
Node runtime at task-setup time by fetching nvm from `raw.githubusercontent.com`
and the Node tarball from `nodejs.org`. Those two hosts are allowlisted in
`squid.conf` **as install-time-only** so the install path works behind the
enforcing proxy. **Preferred:** pre-bake Node 22 into the pinned eval images so
the runtime `curl … | bash` drops off the critical path entirely — then the
install script only runs `npm install -g /installed-agent/pi.tgz` (whose deps
come from `registry.npmjs.org`) and the nvm/nodejs.org allowlist entries can be
removed. Track this with the `image_tag` bump procedure below.

## 5. Scoped Squid proxies

Two separate proxies come up as part of `docker compose up -d` (§3):

- `arena-squid` is the sole egress path off the internal-only **task** network
  (§6.4). Its allowlist stays limited to inference and task setup.
- `arena-runner-squid` is reachable only from the runner's separate internal
  network. It permits the GitHub Actions endpoints required for release assets,
  log upload, and artifact storage, plus `raw.githubusercontent.com` for
  Harbor's trusted registry fetch and `openrouter.ai` for key-management
  requests; tasks cannot reach it.

- Config: `infra/squid/squid.conf` (CONNECT-hostname allowlist; seed list per
  §6.4, WP7 finalizes it via a log-only run over all 89 tasks).
- Verify config before/after edits:
  `docker exec arena-squid squid -k parse` and
  `docker exec arena-runner-squid squid -k parse`.
- Reload after an allowlist change (no restart needed):
  `docker exec arena-squid squid -k reconfigure` or
  `docker exec arena-runner-squid squid -k reconfigure`.
- Sanity check the fail-closed default from inside the internal network:
  an allowlisted host (`openrouter.ai:443`) should CONNECT; a non-listed host
  (`api.anthropic.com:443`, `example.com:443`) should be denied.

### Proxy-log retention — 90 days (§6.4)

Access logs are archived per run for incident forensics and retained **90 days**
on the box. Task and runner-proxy logs land on the host bind-mounts
`/var/log/arena-squid` and `/var/log/arena-runner-squid`. Enforce retention
with host logrotate:

```
# /etc/logrotate.d/arena-squid
/var/log/arena-squid/access.log /var/log/arena-runner-squid/access.log {
    daily
    rotate 90
    compress
    delaycompress
    missingok
    notifempty
    copytruncate
}
```

`copytruncate` lets squid keep writing without a reopen signal. `rotate 90` +
`daily` gives the 90-day window. Rotated logs stay on the NVMe; pull them for
incident review as needed.

## 6. Egress model — why this fails closed (§6.4)

The security property is topological, not enforced by a firewall:

- Task containers run on an **internal-only Docker network**
  (`internal: true`) that has **no route out**. Their only reachable off-box
  peer is squid (the dual-homed proxy).
- **The runner itself is on a separate internal-only network (SEC C2c).** It is
  NOT on the egress bridge. It holds the key-minting `OPENROUTER_MANAGEMENT_KEY`
  and `RESULTS_BOT_TOKEN` and runs `runner.mjs` from the PR merge ref, so it is
  attacker-influenced; giving it an unrestricted bridge would let a compromised
  runner exfiltrate those secrets to any host and bypass the squid allowlist
  entirely. Instead it egresses ONLY through `runner-squid` via
  `HTTP(S)_PROXY=http://runner-squid:3128` (set in `docker-compose.yml`), with
  `NO_PROXY` covering loopback/the proxy/the Docker socket. GitHub Actions
  control-plane, release-asset, and result-storage hosts are allowlisted only
  there (see `runner-squid.conf`), so registration, job polling, and log
  streaming work without widening task egress.
- squid forwards **only** allowlisted CONNECT hosts and denies everything else
  (`http_access deny all`).
- Therefore a harness that **ignores the proxy env vars gets no connectivity at
  all** — with no proxy and no route, its packets go nowhere. "Ignore the
  proxy" **fails closed**, not open. There is nothing to leak to.
- **No firewall backstop is needed** under this topology, and we deliberately
  don't add one: the internal network already denies-by-default at the routing
  layer, and the proxy denies-by-default at the application layer. A firewall
  would be redundant belt-and-suspenders with no failure mode it uniquely
  covers. (This is the §6.4 "known gap, accepted for v1" reasoning, written out
  here as required.)
- **Anthropic is not on the allowlist.** The judge never runs inside eval — it
  only reads the PR diff via the GitHub API in a separate `pull_request_target`
  job (§3). Inference inside eval is OpenRouter-only.

### Defense-in-depth, not the primary RCE control (SEC C2c / M6)

The network lockdown above is a **backstop**. The primary control against a
malicious submission exfiltrating the management key is architectural and lives
outside this box:

- **Runner does not execute untrusted PR code with secrets in scope.** The
  smoke/full jobs check out the trusted default branch for `runner.mjs`, actions,
  and all harness tooling. They separately check out the exact PR SHA that passed
  the gate, reject submission symlinks, and copy only
  `submissions/<author>/` into that trusted checkout. The full-run dispatch also
  carries that SHA and repeats the no-secret static/judge gate, so a manual
  dispatch cannot bypass it. This keeps PR-authored harness/tooling out of every
  process that can receive `OPENROUTER_MANAGEMENT_KEY`. `RESULTS_BOT_TOKEN` is
  scoped only to the post-evaluation results-commit step, so Harbor and its task
  containers never inherit it. `runner.mjs` also removes both credentials from
  Harbor's child-process environment and injects only the capped per-run
  inference key into the benchmark.
- **Key scope + isolation (SEC M6).** `openrouter.ai` also serves the
  key-provisioning API (`/api/v1/keys`), and CONNECT-hostname allowlisting cannot
  separate inference from key-minting (the path is inside the TLS tunnel). So the
  controls that actually matter are: the per-run `OPENROUTER_API_KEY` injected
  into task containers is a **capped inference key with no provisioning scope**,
  and the `OPENROUTER_MANAGEMENT_KEY` is held **only by `runner.mjs` in the
  trusted runner step** and is **never** injected into a task container. Confirm
  both invariants in `runner.mjs`. See the loud comment on the `openrouter.ai`
  line in `squid.conf`.

## 7. Operational notes

- **WP7 allowlist finalization:** before locking the allowlist, run the full 89
  against a log-only proxy (comment out squid's final `http_access deny all` or
  temporarily `http_access allow CONNECT`, keep logging on) and diff observed
  CONNECT hosts against the §6.4 seed. Add only legitimate observed hosts.
- **Bump procedure (image_tag change):** update `competition.toml`, re-run
  `prepull-images.sh`, re-run the WP7 log-only diff (new images may fetch new
  hosts).
- **Recovery:** the box is stateless apart from the image cache and proxy logs.
  On rebuild, re-run §2–§5; re-pulling images restores the cache.
