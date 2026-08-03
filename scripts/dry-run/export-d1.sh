#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DATABASE_NAME="${D1_DATABASE_NAME:-tarkeeb_pro_db}"
TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
OUT_DIR="${DRY_RUN_DIR:-$ROOT_DIR/dry-run/$TIMESTAMP}"
WRANGLER_BIN="${WRANGLER_BIN:-$ROOT_DIR/edge-api/node_modules/.bin/wrangler}"

mkdir -p "$OUT_DIR" "$ROOT_DIR/tmp/wrangler-logs"

export WRANGLER_LOG_PATH="${WRANGLER_LOG_PATH:-$ROOT_DIR/tmp/wrangler-logs}"

"$WRANGLER_BIN" d1 export "$DATABASE_NAME" \
  --config "$ROOT_DIR/edge-api/wrangler.toml" \
  --remote \
  --output "$OUT_DIR/d1-export.sql"

"$WRANGLER_BIN" d1 export "$DATABASE_NAME" \
  --config "$ROOT_DIR/edge-api/wrangler.toml" \
  --remote \
  --no-data \
  --output "$OUT_DIR/d1-schema.sql"

"$WRANGLER_BIN" d1 export "$DATABASE_NAME" \
  --config "$ROOT_DIR/edge-api/wrangler.toml" \
  --remote \
  --no-schema \
  --output "$OUT_DIR/d1-data.sql"

printf 'D1 export completed in %s\n' "$OUT_DIR"
