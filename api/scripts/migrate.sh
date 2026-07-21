#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required for migration}"
cd "$(dirname "$0")/.."
bun run db:migrate
echo "migrations applied"
