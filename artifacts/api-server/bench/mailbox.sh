#!/usr/bin/env bash
# Run from the workspace root. Private Unix socket, no application DB access.
set -euo pipefail
scratch=$(mktemp -d /tmp/shreemail.XXXXXX)
trap 'pg_ctl -D "$scratch/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$scratch"' EXIT
initdb -D "$scratch/db" -U bench -A trust --no-locale -E UTF8 >/dev/null
pg_ctl -D "$scratch/db" -o "-k $scratch -h ''" -l "$scratch/log" start >/dev/null
export DATABASE_URL="postgresql://bench@localhost/postgres?host=$scratch"
pnpm --filter @workspace/db run push >/dev/null
node artifacts/api-server/bench/build.mjs "$scratch/mailbox.mjs"
node "$scratch/mailbox.mjs" "$scratch"
