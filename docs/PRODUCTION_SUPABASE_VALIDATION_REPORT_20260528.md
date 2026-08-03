# Production Supabase Validation Report

Date: 2026-05-28

## Status

Read-only production validation completed successfully.

No Supabase production import was executed. No deploy was executed. D1 was not deleted or changed.

## Inputs

Supabase production was checked using the local-only `SUPABASE_PRODUCTION_DB_URL` from `.env.production-cutover`.

Validation output:

```text
dry-run/production-cutover-20260527-214757/postgres-production-validation.tsv
```

## Result

Supabase production already contains the expected migrated data shape and row counts for the core tables.

| Check | Result |
| --- | --- |
| Production connection | Passed |
| Core row counts | Passed |
| JSON shape checks | Passed |
| Date/timestamptz readiness | Passed |
| FK/orphan checks | Passed |
| Identity/sequence health | Passed |

## Row Counts

| Table | Rows |
| --- | ---: |
| `users` | 11 |
| `user_workspace_roles` | 10 |
| `products` | 6 |
| `bookings` | 0 |
| `footer_settings` | 1 |
| `home_settings` | 1 |
| `technicians` | 8 |
| `service_time_standards` | 3 |
| `internal_area_clusters` | 4 |
| `service_orders` | 553 |
| `service_order_archives` | 4,267 |
| `service_order_photos` | 0 |
| `notifications` | 790 |
| `import_jobs` | 37 |
| `import_previews` | 0 |
| `import_job_chunks` | 4,780 |
| `push_subscriptions` | 3 |
| `desktop_license_apps` | 0 |
| `desktop_license_devices` | 0 |

## Validation Highlights

All JSON shape checks returned `0` invalid rows.

All date readiness checks returned `0` unexpected null rows.

All FK/orphan checks returned `0` orphan rows.

Identity and sequence checks returned `1` for:

```text
users
products
service_orders
technicians
```

## Important Finding

Supabase production is not empty. It already has the migrated core data counts that match the final D1 export.

Because of this, running the generated production import again could duplicate rows or fail on primary/unique keys. The next step should not be another import unless production is intentionally reset or a fresh migration strategy is approved.

## Recommended Next Step

Proceed to API cutover readiness:

1. Confirm no new D1 writes should be preserved after the current export.
2. Keep D1 available as rollback.
3. Confirm Cloudflare Worker secrets include Supabase service credentials.
4. Review `edge-api/wrangler.toml` vars for `DB_PROVIDER=supabase` and production Supabase settings.
5. Deploy only during an approved maintenance window.
6. Run smoke tests immediately after deploy.

Production deploy remains blocked until explicit owner approval.

## API Cutover Readiness Update

Local Worker configuration was prepared for Supabase production without deploying:

```text
edge-api/wrangler.toml
edge-api/src/db/index.js
edge-api/src/db/README.md
```

Changes prepared:

- `DB_PROVIDER=supabase`
- `SUPABASE_API_MODE=production`
- `SUPABASE_URL` set to the Supabase project URL
- `SUPABASE_SCHEMA=public`
- D1 binding kept in place for rollback
- Supabase adapter gate updated to allow explicit production mode

Lightweight module checks passed:

```text
supabase production gate ok
d1 default gate ok
```

No Cloudflare deploy was executed.
