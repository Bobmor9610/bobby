# Data Export and Dry Run Runbook

Date: 2026-05-27

## Scope

This runbook is for phase 4: D1 export plus Supabase local/staging dry run.

No production cutover is allowed in this phase.

## Hard Rules

- Export from D1 must be read-only.
- Import must target Supabase local or staging only.
- Do not run against Supabase production.
- Do not remove or disable D1.
- Do not change production `DB_PROVIDER`.
- Produce a dry run report before any production cutover.

## Required Inputs

Keep real values in local `.env` files or shell environment only.

```text
D1_DATABASE_NAME=
SUPABASE_STAGING_DB_URL=
D1_API_BASE_URL=
SUPABASE_API_BASE_URL=
DRY_RUN_AUTH_TOKEN=
DRY_RUN_WORKSPACE_ROLE=
```

## Dry Run Steps

1. Apply Supabase schema to local/staging only.
2. Export D1 data using the read-only export script.
3. Import the exported data into Supabase local/staging after conversion/normalization.
4. Run D1 validation queries.
5. Run Postgres validation queries.
6. Compare row counts.
7. Check JSON validity and shape.
8. Check date/timestamp conversion results.
9. Check foreign key relationships.
10. Compare API responses between D1 and Supabase staging.
11. Document all differences.
12. Review the dry run report before any production change.

## Data Migration Rules

- Do not migrate `import_previews` rows to Supabase production.
- `import_previews` is temporary Excel preview/cache data, not an operational or historical source of truth.
- The current D1 validation found 8 invalid JSON rows in `import_previews.orders_json`.
- Staging may either exclude `import_previews` rows or convert invalid `orders_json` values to `[]` for test-only coverage.
- Converting invalid preview JSON to `[]` is not approved as a production cleanup rule without separate approval.
- Durable data must come from final tables such as `service_orders`, `service_order_archives`, `import_jobs`, `import_job_chunks`, notifications, technicians, and users.

## Prepared Files

```text
scripts/dry-run/export-d1.sh
scripts/dry-run/convert-d1-export-to-postgres.mjs
scripts/dry-run/run-supabase-staging-import.sh
scripts/dry-run/d1-validation.sql
scripts/dry-run/postgres-validation.sql
scripts/dry-run/compare-api-responses.mjs
```

## D1 Export

The export script uses Wrangler with logs redirected inside the repository workspace:

```bash
scripts/dry-run/export-d1.sh
```

Expected output location:

```text
dry-run/YYYYMMDD-HHMMSS/d1-export.sql
```

## Validation

Convert the D1 data export into a Postgres staging import file:

```bash
node scripts/dry-run/convert-d1-export-to-postgres.mjs dry-run/YYYYMMDD-HHMMSS/d1-data.sql
```

Generated files:

```text
dry-run/YYYYMMDD-HHMMSS/postgres-staging-import.sql
dry-run/YYYYMMDD-HHMMSS/postgres-staging-import-summary.json
```

D1 validation SQL:

```bash
npx wrangler d1 execute "$D1_DATABASE_NAME" --remote --file=scripts/dry-run/d1-validation.sql
```

Postgres staging validation SQL:

```bash
psql "$SUPABASE_STAGING_DB_URL" -f scripts/dry-run/postgres-validation.sql
```

Full staging import runner:

```bash
scripts/dry-run/run-supabase-staging-import.sh
```

## API Comparison

Compare the same endpoints against the D1-backed API and Supabase-staging API:

```bash
node scripts/dry-run/compare-api-responses.mjs
```

The script expects:

```text
D1_API_BASE_URL
SUPABASE_API_BASE_URL
DRY_RUN_AUTH_TOKEN
DRY_RUN_WORKSPACE_ROLE
```

The script also reads `.env.dry-run` or `ENV_FILE=/path/to/local/env` and writes:

```text
dry-run/20260527-112721/api-comparison-output.json
```

## Required Report Sections

The final dry run report must include:

- Export file path and timestamp.
- Supabase local/staging target used.
- Row count comparison table.
- JSON validity issues.
- Date/timestamp conversion issues.
- Foreign key/orphan relationship issues.
- API response differences.
- Dashboard/orders/technicians comparison.
- Decision: pass, pass with notes, or blocked.
