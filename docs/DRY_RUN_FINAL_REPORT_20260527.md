# Dry Run Final Report

Date: 2026-05-27

## Status

Staging data import, identity/sequence hardening, and API comparison completed with notes.

No production cutover was performed. No deploy was performed. D1 was not deleted or changed.

## Scope

This report covers:

- D1 export.
- D1 read-only validation.
- D1-to-Postgres staging import preparation.
- Supabase staging schema apply and data import.
- Postgres validation results.

API comparison was completed against the current Cloudflare API and a local Supabase-backed API.

## Schema Apply Status

Status: passed, based on the staging run completing through import and validation.

Applied schema:

```text
supabase/migrations/20260527000000_core_schema_from_d1.sql
```

Initial note: The first `identity_health` validation returned `0` for checked tables. This likely happened because the existing staging tables were not defined as SQL-standard `identity` columns, or were created before this migration, because `create table if not exists` does not retrofit existing `id` columns.

Follow-up: Added and applied a separate hardening migration on staging only:

```text
supabase/migrations/20260527001000_harden_identity_sequences.sql
```

The validation query was also updated to add `auto_id_health` and `sequence_position` checks.

## Import Status

Status: passed.

The staging import completed with `COMMIT`.

Import file:

```text
dry-run/20260527-112721/postgres-staging-import.sql
```

Converter summary:

```text
parseErrors: 0
jsonFallbacks: 0
```

## Row Counts Comparison

| Table | D1 Rows | Supabase Staging Rows | Status |
| --- | ---: | ---: | --- |
| users | 11 | 11 | match |
| user_workspace_roles | 10 | 10 | match |
| products | 6 | 6 | match |
| bookings | 0 | 0 | match |
| footer_settings | 1 | 1 | match |
| home_settings | 1 | 1 | match |
| technicians | 8 | 8 | match |
| service_time_standards | 3 | 3 | match |
| internal_area_clusters | 4 | 4 | match |
| service_orders | 553 | 553 | match |
| service_order_archives | 4267 | 4267 | match |
| service_order_photos | 0 | 0 | match |
| notifications | 790 | 790 | match |
| import_jobs | 37 | 37 | match |
| import_previews | 8 | 0 | expected excluded |
| import_job_chunks | 4780 | 4780 | match |
| push_subscriptions | 3 | 3 | match |
| desktop_license_apps | n/a | 0 | new table |
| desktop_license_devices | n/a | 0 | new table |

## JSON Conversion Results

Postgres JSON shape checks all returned `0` mismatches:

- footer settings link arrays.
- technicians coverage arrays.
- service order audit logs.
- service order service items.
- service order archive audit logs.
- service order archive service items.
- import job order arrays.
- import job skipped order arrays.
- import job chunk order arrays.

`import_previews` rows were intentionally excluded from production migration scope and staging import because they are temporary preview/cache data and contained 8 invalid D1 JSON rows.

## Date And Timestamp Results

Postgres validation returned:

| Check | Value |
| --- | ---: |
| service_orders.scheduled_date_null | 0 |
| service_orders.preferred_date_null | 0 |
| service_orders.created_at_null | 0 |
| service_orders.updated_at_null | 0 |

The staging import completed, so Postgres accepted the imported `date` and `timestamptz` values. Nullable timestamp fields remain allowed to be `NULL`.

## FK And Integrity Checks

All checked orphan counts returned `0`:

- `user_workspace_roles.user_id`
- `products.owner_user_id`
- `bookings.user_id`
- `bookings.product_id`
- `technicians.user_id`
- `service_orders.technician_id`
- `service_orders.created_by_user_id`
- `service_order_photos.order_id`
- `notifications.user_id`
- `notifications.related_order_id`

## Failed Or Skipped Rows

Failed rows:

```text
0 known converter parse failures
0 known JSON fallbacks
```

Skipped rows:

| Table | Rows | Reason |
| --- | ---: | --- |
| import_previews | 8 | Temporary preview/cache data; excluded by migration decision. |
| sqlite_sequence | 11 | SQLite internal sequence metadata. |
| d1_migrations | 1 | D1 migration bookkeeping. |

## Identity And Sequence Review

Initial validation output:

| Check | Value |
| --- | ---: |
| users.id_has_identity | 0 |
| service_orders.id_has_identity | 0 |
| technicians.id_has_identity | 0 |

Hardening migration:

```text
supabase/migrations/20260527001000_harden_identity_sequences.sql
```

Validation after hardening:

| Check | Value |
| --- | ---: |
| users.id_has_identity | 1 |
| products.id_has_identity | 1 |
| service_orders.id_has_identity | 1 |
| technicians.id_has_identity | 1 |
| users.id_has_identity_or_sequence | 1 |
| products.id_has_identity_or_sequence | 1 |
| service_orders.id_has_identity_or_sequence | 1 |
| technicians.id_has_identity_or_sequence | 1 |
| users.id_sequence_after_max | 1 |
| products.id_sequence_after_max | 1 |
| service_orders.id_sequence_after_max | 1 |
| technicians.id_sequence_after_max | 1 |

Output file:

```text
dry-run/20260527-112721/postgres-validation-after-identity-hardening.tsv
```

Assessment: identity/sequence hardening passed on staging.

## API Comparison

Status: passed with one accepted environment-only difference.

Report:

```text
docs/API_COMPARISON_REPORT_20260527.md
```

Current D1 API:

```text
D1_API_BASE_URL=https://kumeelalnahab.com/api
```

Supabase-backed local/staging API:

```text
SUPABASE_API_BASE_URL=http://127.0.0.1:8788/api
```

Results:

- `health`: match
- `footer`: match
- `homeSettings`: match
- `operationsSummary`: match
- `operationsOrders`: match
- `techniciansList`: match
- `notifications`: match
- `technicianOrders`: match as expected for a non-technician token (`403` on both sides)
- `notificationsConfig.enabled`: different because Cloudflare has Web Push configured while local/staging does not have the Web Push private key configured.

The comparison script uses a Cloudflare-issued dry-run token for D1 and creates a local Supabase token with matching claims for the local/staging Supabase API. Tokens and secrets are not printed or committed.

Command:

```bash
node scripts/dry-run/compare-api-responses.mjs
```

Output:

```text
dry-run/20260527-112721/api-comparison-output.json
```

Assessment: API comparison passed for the requested read endpoints. The remaining `notificationsConfig.enabled` difference is an environment configuration gap, not a data adapter failure.

## Final Dry Run Decision

Status: pass with documented notes.

Production cutover is still not approved. The next step is production cutover readiness planning only.

Required endpoint groups:

- auth / current user.
- dashboard summary and order list.
- orders.
- technicians.
- notifications.
- Excel import preview/commit flow using a controlled staging sample.
- maps-related UI/API behavior.

## Decision

Dry run data migration status: pass with API comparison pending.

Do not proceed to production cutover until:

1. API comparison between D1 and Supabase staging passes or all differences are approved.
2. A final dry run report version is marked fully passed.
