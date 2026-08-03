# Production Cutover Command Review

Date: 2026-05-27

## Status

Review only. Do not execute.

No production command in this document is approved yet. Do not run deploy, import, migration, secret update, or environment update commands until the owner explicitly approves the maintenance window and execution.

## Local Environment Names

Create or update local-only files. Do not commit values.

```text
.env.production-cutover
```

Required names:

```text
D1_DATABASE_NAME=rentit_db
SUPABASE_PRODUCTION_DB_URL=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_SCHEMA=public
JWT_SECRET=
INTERNAL_PROXY_SECRET=
WEB_PUSH_PUBLIC_KEY=
WEB_PUSH_PRIVATE_KEY=
WEB_PUSH_CONTACT_EMAIL=
```

Notes:

- Cloudflare Worker binding is `DB`.
- Current Cloudflare D1 database id is `d25b479d-41f9-4775-87ca-4a2d60d87e30`.
- Current Cloudflare D1 database name from Cloudflare is `rentit_db`.
- The old `edge-api/wrangler.toml` value may still show `tarkeeb_pro_db`; review before cutover.

## 0. Preflight Checks

Review only:

```bash
scripts/production-cutover/preflight.sh
```

Equivalent manual checks:

```bash
npm --prefix edge-api exec -- wrangler whoami
npm --prefix edge-api exec -- wrangler d1 list
npm --prefix edge-api exec -- wrangler d1 info rentit_db
npm --prefix edge-api exec -- wrangler secret list --name tarkeeb-pro-edge-api
psql "$SUPABASE_PRODUCTION_DB_URL" --set ON_ERROR_STOP=1 --command "select current_database(), current_user, now();"
```

Expected:

- Wrangler is logged in to the correct Cloudflare account.
- `rentit_db` exists and has production data.
- Supabase production connection works.
- No secret values are printed.

## 1. Maintenance Freeze

Review only:

```text
START_TIME=
EXPECTED_END_TIME=
ROLLBACK_DEADLINE=
CONTACT_PERSON=
IMPACT_SUMMARY=Order creation, Excel import, and operations updates may pause during database switch.
```

Operational actions:

- Announce maintenance start.
- Pause writes in the application if available.
- Do not delete D1.
- Keep D1 available as rollback.

## 2. Final D1 Backup / Export

Completed export for the current cutover review:

```text
dry-run/production-cutover-20260527-214757
```

Report:

```text
docs/PRODUCTION_CUTOVER_EXPORT_REPORT_20260528.md
```

Repeat this step only if production D1 changes after this export or the maintenance window is delayed.

Review command:

```bash
export CUTOVER_ID="$(date -u +%Y%m%d-%H%M%S)"
export D1_DATABASE_NAME="rentit_db"
export DRY_RUN_DIR="$PWD/dry-run/production-cutover-$CUTOVER_ID"
scripts/dry-run/export-d1.sh
```

Expected output:

```text
dry-run/production-cutover-<timestamp>/d1-export.sql
dry-run/production-cutover-<timestamp>/d1-schema.sql
dry-run/production-cutover-<timestamp>/d1-data.sql
```

Do not continue if export fails.

## 3. Convert D1 Export To Postgres Import

Completed local conversion for the current cutover review:

```text
dry-run/production-cutover-20260527-214757/postgres-staging-import.sql
dry-run/production-cutover-20260527-214757/postgres-staging-import-summary.json
```

Review command:

```bash
node scripts/dry-run/convert-d1-export-to-postgres.mjs \
  "$DRY_RUN_DIR/d1-data.sql" \
  "$DRY_RUN_DIR"
```

Expected output:

```text
$DRY_RUN_DIR/postgres-staging-import.sql
$DRY_RUN_DIR/postgres-staging-import-summary.json
```

Review summary:

```bash
cat "$DRY_RUN_DIR/postgres-staging-import-summary.json"
```

Expected:

```text
parseErrors: []
jsonFallbacks: {}
import_previews skipped
```

`import_previews` must remain excluded unless separately approved.

## 4. Apply Schema To Supabase Production

Current production validation shows the target already has the migrated core schema and matching row counts.

Report:

```text
docs/PRODUCTION_SUPABASE_VALIDATION_REPORT_20260528.md
```

Do not re-run schema/import commands against this production database unless the owner explicitly approves a reset/re-import strategy.

Review only:

```bash
psql "$SUPABASE_PRODUCTION_DB_URL" \
  --set ON_ERROR_STOP=1 \
  --file supabase/migrations/20260527000000_core_schema_from_d1.sql
```

Do not run this until the Supabase production database target has been confirmed.

## 5. Import Final Data Into Supabase Production

Review only:

```bash
psql "$SUPABASE_PRODUCTION_DB_URL" \
  --set ON_ERROR_STOP=1 \
  --file "$DRY_RUN_DIR/postgres-staging-import.sql"
```

Do not continue if import does not end with `COMMIT`.

## 6. Harden Identity / Sequences

Review only:

```bash
psql "$SUPABASE_PRODUCTION_DB_URL" \
  --set ON_ERROR_STOP=1 \
  --file supabase/migrations/20260527001000_harden_identity_sequences.sql
```

## 7. Run Production Postgres Validation

Review only:

```bash
psql "$SUPABASE_PRODUCTION_DB_URL" \
  --set ON_ERROR_STOP=1 \
  --tuples-only \
  --no-align \
  --field-separator $'\t' \
  --file scripts/dry-run/postgres-validation.sql \
  > "$DRY_RUN_DIR/postgres-production-validation.tsv"
```

Review:

```bash
cat "$DRY_RUN_DIR/postgres-production-validation.tsv"
```

Expected:

- Row counts match final D1 export for source-of-truth tables.
- JSON shape checks are `0`.
- Required date readiness checks are `0`.
- Orphan FK checks are `0`.
- Identity/sequence checks are `1`.

## 8. Cloudflare Environment Updates

Review only.

Set secrets interactively or via Cloudflare dashboard. Do not paste values into commands or chat.

```bash
npm --prefix edge-api exec -- wrangler secret put SUPABASE_SERVICE_ROLE_KEY --name tarkeeb-pro-edge-api
npm --prefix edge-api exec -- wrangler secret put SUPABASE_SECRET_KEY --name tarkeeb-pro-edge-api
```

If `JWT_SECRET`, `INTERNAL_PROXY_SECRET`, or Web Push values need to be copied to the new environment, confirm they already exist first:

```bash
npm --prefix edge-api exec -- wrangler secret list --name tarkeeb-pro-edge-api
```

Plain-text vars must be reviewed in `edge-api/wrangler.toml` before deploy:

```toml
[vars]
DB_PROVIDER = "supabase"
SUPABASE_API_MODE = "production"
SUPABASE_URL = "<set in dashboard or reviewed config>"
SUPABASE_SCHEMA = "public"
```

Important: keep D1 binding in `wrangler.toml` during rollback window.

## 9. Deploy API Worker

Review only. Requires separate approval.

```bash
npm --prefix edge-api exec -- wrangler deploy --config edge-api/wrangler.toml
```

Do not deploy until:

- Final export succeeded.
- Supabase production import succeeded.
- Production validation passed.
- Rollback path is ready.
- Owner explicitly approves deployment.

## 10. Smoke Tests

Review only:

```bash
export PROD_API_BASE_URL="https://kumeelalnahab.com/api"
node scripts/dry-run/compare-api-responses.mjs
```

Manual smoke test checklist:

- Auth login works.
- Dashboard summary loads.
- Orders list loads.
- Orders filters and pagination work.
- Technicians list loads.
- Notifications list and unread count work.
- Excel import preview works with controlled sample.
- Excel import commit works with controlled sample.
- Maps/address links render.
- Web Push config is enabled if production Web Push secrets are present.

## 11. Rollback Commands

Review only. Requires separate approval if used.

Rollback env target:

```toml
[vars]
DB_PROVIDER = "d1"
```

Rollback deploy:

```bash
npm --prefix edge-api exec -- wrangler deploy --config edge-api/wrangler.toml
```

Rollback rules:

- Do not delete Supabase production data.
- Do not delete D1.
- Keep final D1 export.
- Record exact rollback time and reason.

## Final Approval Phrase

Execution should only begin after the owner sends an explicit message like:

```text
Approved: start production cutover maintenance window.
```

Until then, this document is a review artifact only.
