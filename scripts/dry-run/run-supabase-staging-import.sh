#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DRY_RUN_DIR="${DRY_RUN_DIR:-$ROOT_DIR/dry-run/20260527-112721}"
SCHEMA_SQL="${SCHEMA_SQL:-$ROOT_DIR/supabase/migrations/20260527000000_core_schema_from_d1.sql}"
IMPORT_SQL="${IMPORT_SQL:-$DRY_RUN_DIR/postgres-staging-import.sql}"
VALIDATION_SQL="${VALIDATION_SQL:-$ROOT_DIR/scripts/dry-run/postgres-validation.sql}"
VALIDATION_OUT="${VALIDATION_OUT:-$DRY_RUN_DIR/postgres-validation-output.json}"
ENV_FILE="${ENV_FILE:-$ROOT_DIR/.env.dry-run}"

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

if [ ! -f "$SCHEMA_SQL" ]; then
  echo "Schema SQL not found: $SCHEMA_SQL" >&2
  exit 1
fi

if [ ! -f "$IMPORT_SQL" ]; then
  echo "Import SQL not found: $IMPORT_SQL" >&2
  exit 1
fi

if [ ! -f "$VALIDATION_SQL" ]; then
  echo "Validation SQL not found: $VALIDATION_SQL" >&2
  exit 1
fi

echo "Applying schema to Supabase staging..."
psql "$SUPABASE_STAGING_DB_URL" --set ON_ERROR_STOP=1 --file "$SCHEMA_SQL"

echo "Importing converted D1 data into Supabase staging..."
psql "$SUPABASE_STAGING_DB_URL" --set ON_ERROR_STOP=1 --file "$IMPORT_SQL"

echo "Running Postgres validation..."
psql "$SUPABASE_STAGING_DB_URL" --set ON_ERROR_STOP=1 --tuples-only --no-align --field-separator $'\t' --file "$VALIDATION_SQL" > "$VALIDATION_OUT"

echo "Postgres validation output written to $VALIDATION_OUT"
