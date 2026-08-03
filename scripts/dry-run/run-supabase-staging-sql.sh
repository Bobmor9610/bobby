#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT_DIR/.env.dry-run}"

if [ "$#" -lt 1 ]; then
  echo "Usage: scripts/dry-run/run-supabase-staging-sql.sh path/to/file.sql [psql args...]" >&2
  exit 1
fi

SQL_FILE="$1"
shift

if [ -f "$ENV_FILE" ]; then
  if grep -q '^SUPABASE_STAGING_DB_URL=' "$ENV_FILE"; then
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    set +a
  else
    FIRST_VALUE="$(grep -v '^[[:space:]]*$' "$ENV_FILE" | grep -v '^[[:space:]]*#' | head -n 1 || true)"
    if [[ "$FIRST_VALUE" == postgresql://* || "$FIRST_VALUE" == postgres://* ]]; then
      export SUPABASE_STAGING_DB_URL="$FIRST_VALUE"
    fi
    unset FIRST_VALUE
  fi
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "psql is required but was not found." >&2
  exit 1
fi

if [ -z "${SUPABASE_STAGING_DB_URL:-}" ]; then
  echo "SUPABASE_STAGING_DB_URL must be set in your local environment." >&2
  exit 1
fi

if [ ! -f "$SQL_FILE" ]; then
  echo "SQL file not found: $SQL_FILE" >&2
  exit 1
fi

psql "$SUPABASE_STAGING_DB_URL" --set ON_ERROR_STOP=1 --file "$SQL_FILE" "$@"
