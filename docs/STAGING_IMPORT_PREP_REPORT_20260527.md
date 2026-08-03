# Supabase Staging Import Preparation Report

Date: 2026-05-27

## Status

Prepared locally. Not imported yet.

No Supabase staging connection was used. No secrets were read or written. No `psql` or Supabase CLI installation has been run yet.

## Chosen Import Method

Recommended method for this dry run:

```text
psql client + SUPABASE_STAGING_DB_URL stored locally only
```

Reason:

- It is the simplest tool for applying reviewed SQL files to Supabase staging.
- It does not require linking a Supabase project in the repository.
- It keeps secrets outside chat and outside committed files.
- It can run schema, import, and validation SQL in a repeatable way.

## Generated Import File

Input:

```text
dry-run/20260527-112721/d1-data.sql
```

Generated:

```text
dry-run/20260527-112721/postgres-staging-import.sql
dry-run/20260527-112721/postgres-staging-import-summary.json
```

The generated SQL file is ignored by git because it contains exported data.

## Conversion Summary

Inserted rows prepared for staging:

| Table | Rows |
| --- | ---: |
| users | 11 |
| products | 6 |
| home_settings | 1 |
| footer_settings | 1 |
| technicians | 8 |
| service_orders | 553 |
| push_subscriptions | 3 |
| service_time_standards | 3 |
| internal_area_clusters | 4 |
| service_order_archives | 4267 |
| user_workspace_roles | 10 |
| notifications | 790 |
| import_jobs | 37 |
| import_job_chunks | 4780 |

Skipped rows:

| Table | Rows | Reason |
| --- | ---: | --- |
| import_previews | 8 | Temporary preview/cache data; excluded by migration decision. |
| sqlite_sequence | 11 | SQLite internal sequence table. |
| d1_migrations | 1 | D1 migration bookkeeping, not part of Supabase runtime data. |

Other conversions:

- `service_orders.base_included`: integer flags converted to boolean.
- `service_order_archives.base_included`: integer flags converted to boolean.
- `notifications.is_read`: integer flags converted to boolean.
- JSON fields are emitted as `jsonb`.
- Identity sequences are reset with `setval(...)` after data import.

## Conversion Result

The converter finished with:

```text
parseErrors: 0
jsonFallbacks: 0
```

## Next Required Step

Install or provide a local `psql` client, then run against Supabase staging only:

```text
supabase/migrations/20260527000000_core_schema_from_d1.sql
dry-run/20260527-112721/postgres-staging-import.sql
scripts/dry-run/postgres-validation.sql
```

No production import or production cutover is allowed from this report.

## Prepared Runner

Prepared a local runner:

```text
scripts/dry-run/run-supabase-staging-import.sh
```

It requires:

```text
psql
SUPABASE_STAGING_DB_URL
```

The runner can load local-only values from:

```text
.env.dry-run
```

or another file passed through:

```text
ENV_FILE=/path/to/local/env scripts/dry-run/run-supabase-staging-import.sh
```

It applies schema, imports converted data, then writes Postgres validation output to:

```text
dry-run/20260527-112721/postgres-validation-output.json
```
