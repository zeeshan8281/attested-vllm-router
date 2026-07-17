#!/usr/bin/env bash
# Host-side supervisor for the ephemeral GitHub Actions runner.
#
# Store GH_REGISTRATION_TOKEN_PARAMETER as an SSM SecureString containing a
# dedicated, repo-scoped GitHub credential with only the permission needed to
# mint runner registration tokens. The credential never enters the runner
# container; each loop exchanges it for a fresh one-hour registration token.
set -Eeuo pipefail

: "${AWS_REGION:?set AWS_REGION}"
: "${GH_REPO_URL:?set GH_REPO_URL}"
: "${GH_REGISTRATION_TOKEN_PARAMETER:?set GH_REGISTRATION_TOKEN_PARAMETER}"
: "${HARNESS_ARENA_DIR:?set HARNESS_ARENA_DIR}"
: "${HARNESS_ARENA_WORK_DIR:=/var/lib/harness-arena/runner-work}"
export HARNESS_ARENA_WORK_DIR

compose=(docker compose -f "$HARNESS_ARENA_DIR/infra/docker-compose.yml")

wait_for_proxy() {
  local container="$1" attempts=30 status
  while (( attempts-- > 0 )); do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container" 2>/dev/null || true)"
    if [[ "$status" == "healthy" ]]; then
      return 0
    fi
    sleep 2
  done
  echo "$container did not become healthy" >&2
  return 1
}

mint_runner_token() {
  local github_token curl_config response
  github_token="$(aws ssm get-parameter \
    --region "$AWS_REGION" \
    --name "$GH_REGISTRATION_TOKEN_PARAMETER" \
    --with-decryption \
    --query 'Parameter.Value' \
    --output text)"

  curl_config="$(mktemp)"
  chmod 600 "$curl_config"
  trap 'rm -f "$curl_config"' RETURN
  printf 'header = "Authorization: Bearer %s"\n' "$github_token" > "$curl_config"
  printf 'header = "Accept: application/vnd.github+json"\n' >> "$curl_config"
  response="$(curl --fail --silent --show-error --config "$curl_config" \
    --request POST \
    --url "https://api.github.com/repos/${GH_REPO_URL#https://github.com/}/actions/runners/registration-token")"
  jq --exit-status --raw-output '.token' <<<"$response"
}

cd "$HARNESS_ARENA_DIR"
# Harbor task containers are siblings of the runner because it uses the host
# Docker socket. Its result/log bind-mount sources therefore must exist at the
# same absolute path on the host and inside the runner.
install -d -m 0755 "$HARNESS_ARENA_WORK_DIR"
# Proxy configs are bind-mounted files. A git update can replace their inodes,
# so force recreation is required for running containers to see new configs.
"${compose[@]}" up -d --force-recreate squid runner-squid
wait_for_proxy arena-squid
wait_for_proxy arena-runner-squid

while true; do
  runner_token="$(mint_runner_token)"
  GH_REPO_URL="$GH_REPO_URL" GH_RUNNER_TOKEN="$runner_token" \
    "${compose[@]}" up --force-recreate --no-deps runner
  # The compose command exits after the ephemeral runner consumes one job or
  # encounters an error. systemd restarts this process if the host reboots.
  sleep 2
done
