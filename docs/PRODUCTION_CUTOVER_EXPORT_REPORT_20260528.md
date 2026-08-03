# Production Cutover Export Report

Date: 2026-05-28

## Status

Final D1 export and local Postgres import conversion completed.

No Supabase production import was executed. No deploy was executed. D1 was not deleted or changed.

## Export Location

```text
dry-run/production-cutover-20260527-214757
```

Generated files:

```text
dry-run/production-cutover-20260527-214757/d1-export.sql
dry-run/production-cutover-20260527-214757/d1-schema.sql
dry-run/production-cutover-20260527-214757/d1-data.sql
dry-run/production-cutover-20260527-214757/postgres-staging-import.sql
dry-run/production-cutover-20260527-214757/postgres-staging-import-summary.json
```

File sizes:

| File | Size |
| --- | ---: |
| `d1-export.sql` | 105M |
| `d1-schema.sql` | 15K |
| `d1-data.sql` | 105M |
| `postgres-staging-import.sql` | 98M |
| `postgres-staging-import-summary.json` | 953B |

## Conversion Result

The D1 data export was converted locally into a Postgres import SQL file.

Conversion summary:

| Check | Result |
| --- | --- |
| Parse errors | 0 |
| JSON fallbacks | 0 |
| Empty date conversions to null | 0 |
| Boolean conversions | 5,610 |
| Production DB touched | No |
| Deploy run | No |

Boolean conversions:

| Column | Rows |
| --- | ---: |
| `service_orders.base_included` | 553 |
| `service_order_archives.base_included` | 4,267 |
| `notifications.is_read` | 790 |

## Inserted Row Counts

| Table | Rows |
| --- | ---: |
| `users` | 11 |
| `products` | 6 |
| `home_settings` | 1 |
| `footer_settings` | 1 |
| `technicians` | 8 |
| `service_orders` | 553 |
| `push_subscriptions` | 3 |
| `service_time_standards` | 3 |
| `internal_area_clusters` | 4 |
| `service_order_archives` | 4,267 |
| `user_workspace_roles` | 10 |
| `notifications` | 790 |
| `import_jobs` | 37 |
| `import_job_chunks` | 4,780 |

## Intentionally Skipped

| Table | Rows | Reason |
| --- | ---: | --- |
| `sqlite_sequence` | 11 | SQLite internal metadata; replaced by Postgres identity/sequence handling. |
| `d1_migrations` | 1 | D1 migration metadata; not application data. |
| `import_previews` | 8 | Temporary Excel preview/cache table; excluded from production migration by owner decision. |

## Notes

- `import_previews` remains excluded from the production migration path.
- The generated import file still uses the historical filename `postgres-staging-import.sql`, but in this folder it was generated from the final cutover D1 export.
- The next step is command review for applying schema and importing this converted SQL into Supabase production during a maintenance window.

## Production Gate

Do not proceed to Supabase production import or Cloudflare deploy until the owner explicitly approves the production cutover maintenance window.
