#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT_DIR/.env.production-cutover}"
WRANGLER_BIN="${WRANGLER_BIN:-$ROOT_DIR/edge-api/node_modules/.bin/wrangler}"
WORKER_NAME="${WORKER_NAME:-tarkeeb-pro-edge-api}"
D1_DATABASE_NAME="${D1_DATABASE_NAME:-rentit_db}"

require_command() {
  local command_path="$1"
  local label="$2"

  if [[ "$command_path" == */* ]]; then
    if [ ! -x "$command_path" ]; then
      echo "$label is required but not executable: $command_path" >&2
      exit 1
    fi
    return
  fi

  if ! command -v "$command_path" >/dev/null 2>&1; then
    echo "$label is required but was not found." >&2
    exit 1
  fi
}

load_env_file() {
  local file="$1"
  local line key value

  [ -f "$file" ] || return 0

  while IFS= read -r line || [ -n "$line" ]; do
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"

    if [ -z "$line" ] || [[ "$line" == \#* ]] || [[ "$line" != *=* ]]; then
      continue
    fi

    key="${line%%=*}"
    value="${line#*=}"
    key="${key#"${key%%[![:space:]]*}"}"
    key="${key%"${key##*[![:space:]]}"}"
    value="${value#"${value%%[![:space:]]*}"}"
    value="${value%"${value##*[![:space:]]}"}"

    if [[ "$value" == \"*\" && "$value" == *\" ]]; then
      value="${value:1:${#value}-2}"
    elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
      value="${value:1:${#value}-2}"
    fi

    if [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
      export "$key=$value"
    fi
  done < "$file"
}

if [ -f "$ENV_FILE" ]; then
  load_env_file "$ENV_FILE"
fi

WRANGLER_BIN="${WRANGLER_BIN:-$ROOT_DIR/edge-api/node_modules/.bin/wrangler}"
WORKER_NAME="${WORKER_NAME:-tarkeeb-pro-edge-api}"
D1_DATABASE_NAME="${D1_DATABASE_NAME:-rentit_db}"

mkdir -p "$ROOT_DIR/tmp/wrangler-logs"
export WRANGLER_LOG_PATH="${WRANGLER_LOG_PATH:-$ROOT_DIR/tmp/wrangler-logs}"

echo "Production cutover preflight (read-only)"
echo "Root: $ROOT_DIR"
echo "Env file: $ENV_FILE"
echo "Worker: $WORKER_NAME"
echo "D1 database: ${D1_DATABASE_NAME:-rentit_db}"
echo

require_command "$WRANGLER_BIN" "wrangler"
require_command "psql" "psql"

echo "Checking required local environment names..."
missing=0
for name in \
  SUPABASE_PRODUCTION_DB_URL \
  SUPABASE_URL \
  SUPABASE_SERVICE_ROLE_KEY \
  SUPABASE_SCHEMA \
  WEB_PUSH_PUBLIC_KEY \
  WEB_PUSH_CONTACT_EMAIL
do
  if [ -z "${!name:-}" ]; then
    echo "MISSING: $name"
    missing=1
  else
    echo "SET: $name"
  fi
done
echo

echo "Checking Cloudflare account..."
"$WRANGLER_BIN" whoami
echo

echo "Checking D1 list..."
"$WRANGLER_BIN" d1 list
echo

echo "Checking D1 info for $D1_DATABASE_NAME..."
"$WRANGLER_BIN" d1 info "$D1_DATABASE_NAME"
echo

echo "Checking Worker secret names..."
secret_list="$("$WRANGLER_BIN" secret list --name "$WORKER_NAME")"
echo "$secret_list"
for name in JWT_SECRET INTERNAL_PROXY_SECRET WEB_PUSH_PRIVATE_KEY; do
  if echo "$secret_list" | grep -q "\"name\": \"$name\""; then
    echo "FOUND SECRET: $name"
  else
    echo "MISSING SECRET: $name"
    missing=1
  fi
done
unset secret_list
echo

echo "Checking Supabase production connection..."
if [ -z "${SUPABASE_PRODUCTION_DB_URL:-}" ]; then
  echo "SKIP: SUPABASE_PRODUCTION_DB_URL is not set."
else
  psql "$SUPABASE_PRODUCTION_DB_URL" \
    --set ON_ERROR_STOP=1 \
    --tuples-only \
    --no-align \
    --command "select current_database(), current_user, now();"
fi
echo

echo "Checking local migration files..."
for file in \
  "$ROOT_DIR/supabase/migrations/20260527000000_core_schema_from_d1.sql" \
  "$ROOT_DIR/supabase/migrations/20260527001000_harden_identity_sequences.sql" \
  "$ROOT_DIR/scripts/dry-run/postgres-validation.sql" \
  "$ROOT_DIR/scripts/dry-run/export-d1.sh" \
  "$ROOT_DIR/scripts/dry-run/convert-d1-export-to-postgres.mjs"
do
  if [ -f "$file" ]; then
    echo "FOUND: ${file#$ROOT_DIR/}"
  else
    echo "MISSING: ${file#$ROOT_DIR/}"
    missing=1
  fi
done
echo

if [ "$missing" -ne 0 ]; then
  echo "Preflight completed with missing items. Do not proceed to production cutover."
  exit 2
fi

echo "Preflight completed. This was read-only; no production changes were made."
