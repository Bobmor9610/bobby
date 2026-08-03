# Data Export and Dry Run Report

Date: 2026-05-27

## Status

Supabase staging import completed with notes. The detailed final report is:

```text
docs/DRY_RUN_FINAL_REPORT_20260527.md
```

## Completed

- Prepared dry-run runbook and validation tooling.
- Exported the current Cloudflare D1 database using Wrangler read-only export.
- Attempted D1 validation once after approval; the command failed before producing counts with SQLite error `too many terms in compound SELECT`.
- Updated the D1 validation SQL to use separate read-only statements for better Wrangler/D1 compatibility.
- Re-ran D1 validation with read-only `SELECT` statements. Wrangler reported `0` rows written.
- Created the detailed D1 validation report at `docs/D1_VALIDATION_REPORT_20260527.md`.
- Prepared a Postgres staging import SQL file locally from the D1 data export.
- Created the staging import preparation report at `docs/STAGING_IMPORT_PREP_REPORT_20260527.md`.
- Attempted the staging import runner once; it stopped before connecting because `SUPABASE_STAGING_DB_URL` was not visible in the runner environment.
- Updated the runner to load local-only env values from `.env.dry-run` or `ENV_FILE`.
- Supabase staging schema apply and import were run successfully by the owner.
- Postgres validation output was created at `dry-run/20260527-112721/postgres-validation-output.json`.
- Added and applied `supabase/migrations/20260527001000_harden_identity_sequences.sql` on staging only.
- Re-ran Postgres validation after identity hardening and saved `dry-run/20260527-112721/postgres-validation-after-identity-hardening.tsv`.
- Created the final dry run report at `docs/DRY_RUN_FINAL_REPORT_20260527.md`.
- Kept D1 active and unchanged.
- Did not run Supabase import, migration push, deployment, or production cutover.

## Export Snapshot

Export directory:

```text
dry-run/20260527-112721
```

Export files:

```text
d1-export.sql   105M   10812 lines
d1-schema.sql   15K      318 lines
d1-data.sql     105M   10495 lines
```

The export files are intentionally ignored by git because they may contain production data.

## Prepared Tools

```text
scripts/dry-run/export-d1.sh
scripts/dry-run/d1-validation.sql
scripts/dry-run/postgres-validation.sql
scripts/dry-run/compare-api-responses.mjs
```

## Pending Checks Before Production

These checks have not been completed yet:

- Test core API endpoints against Supabase staging.
- Compare dashboard/orders/technicians responses between D1 and Supabase.
- Re-run updated identity/sequence validation checks.

## Current Blockers

- API comparison is blocked because `D1_API_BASE_URL` and `SUPABASE_API_BASE_URL` are not available in the local dry-run environment.

## Approved Data Rule

- Exclude `import_previews` rows from Supabase production migration.
- Reason: `import_previews` is temporary preview/cache data for Excel import only.
- Reason: D1 validation found 8 invalid JSON rows in `import_previews.orders_json`.
- Reason: operational and historical data should come from final durable tables, not preview cache rows.
- Staging-only tests may convert invalid `import_previews.orders_json` values to `[]`, but production cleanup requires separate approval.

## Required Next Approval

Before continuing, choose and approve one staging import path:

1. Use a local `psql` client with `SUPABASE_STAGING_DB_URL` stored only in local environment files.
2. Install/use Supabase CLI locally, then run everything against Supabase local or staging only.
3. Provide another staging-only import mechanism that can run without exposing secrets in chat.

Production remains blocked until a successful dry run report is produced and explicitly approved.
