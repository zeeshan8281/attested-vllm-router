#!/usr/bin/env bash
set -euo pipefail
# Runs as EC2 user_data on a baked AMI (/opt/arena = this repo; docker/harbor/pi/node present).
REGION="__REGION__"
API_BASE="__API_BASE__"
QUEUE_URL="__QUEUE_URL__"
OVERLAY_BUCKET="__OVERLAY_BUCKET__"
TRACES_RAW_BUCKET="__TRACES_RAW_BUCKET__"
PREFIX="__SECRET_PREFIX__"   # e.g. harness-arena-dev

secret() {
  aws secretsmanager get-secret-value --region "$REGION" \
    --secret-id "${PREFIX}/$1" --query SecretString --output text
}

cat >/etc/arena-worker.env <<EOF
AWS_REGION=${REGION}
ARENA_API_BASE=${API_BASE}
QUEUE_URL=${QUEUE_URL}
OVERLAY_BUCKET=${OVERLAY_BUCKET}
TRACES_RAW_BUCKET=${TRACES_RAW_BUCKET}
INTERNAL_API_SECRET=$(secret INTERNAL_API_SECRET)
OPENROUTER_MANAGEMENT_KEY=$(secret OPENROUTER_MANAGEMENT_KEY)
EOF
chmod 600 /etc/arena-worker.env

systemctl daemon-reload
systemctl enable --now arena-worker.service
