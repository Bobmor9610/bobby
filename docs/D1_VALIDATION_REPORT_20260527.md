# D1 Validation Report

Date: 2026-05-27

## Scope

Read-only validation against the current Cloudflare D1 database.

No Supabase import was run. No `psql` or Supabase CLI installation was attempted. No secrets were used or documented.

## Execution Summary

Wrangler confirmed the validation statements were read-only:

```text
Rows written: 0
Database size: 113.02 MB
```

The first file-based run executed 47 read-only queries and returned only a Wrangler execution summary. The detailed results below were collected with separate `SELECT` statements.

## Row Counts

| Table | Rows |
| --- | ---: |
| users | 11 |
| user_workspace_roles | 10 |
| products | 6 |
| bookings | 0 |
| footer_settings | 1 |
| home_settings | 1 |
| technicians | 8 |
| service_time_standards | 3 |
| internal_area_clusters | 4 |
| service_orders | 553 |
| service_order_archives | 4267 |
| service_order_photos | 0 |
| notifications | 790 |
| import_jobs | 37 |
| import_previews | 8 |
| import_job_chunks | 4780 |
| push_subscriptions | 3 |

## JSON Validity

All checked JSON fields are valid except:

| Field | Invalid Rows |
| --- | ---: |
| import_previews.orders_json | 8 |

Empty JSON string checks returned `0` for all checked JSON fields.

Array-shape checks returned `0` mismatches for checked array-style JSON fields:

- footer settings link arrays
- technicians coverage
- service order audit logs
- service order service items
- service order archive audit logs
- service order archive service items
- import jobs order arrays
- import job chunks order arrays

Note: `home_settings.stats_json` is valid JSON, but it is an object-shaped settings payload rather than a simple array. The API parser already supports object payloads, so the Supabase import should preserve it as `jsonb` without forcing it into an array.

## Date And Timestamp Readiness

No invalid non-empty date/timestamp values were found in the checked fields.

Fields checked include:

- `service_orders`: `work_started_at`, `preferred_date`, `scheduled_date`, `canceled_at`, `completed_at`, `created_at`, `updated_at`, `approved_at`, `zamil_close_requested_at`, `zamil_otp_submitted_at`, `zamil_closed_at`, `suspended_at`
- `service_order_archives`: `work_started_at`, `preferred_date`, `scheduled_date`, `canceled_at`, `completed_at`, `original_created_at`, `original_updated_at`, `archived_at`
- `import_jobs`: `started_at`, `completed_at`, `created_at`, `updated_at`
- `import_previews`: `created_at`, `updated_at`
- `import_job_chunks`: `processed_at`, `created_at`

These empty date/timestamp strings must be converted to `NULL` during Supabase import:

| Field | Empty Rows |
| --- | ---: |
| service_orders.work_started_at | 553 |
| service_orders.canceled_at | 553 |
| service_orders.completed_at | 553 |
| service_orders.approved_at | 553 |
| service_orders.zamil_close_requested_at | 553 |
| service_orders.zamil_otp_submitted_at | 553 |
| service_orders.zamil_closed_at | 553 |
| service_orders.suspended_at | 552 |
| service_order_archives.work_started_at | 4267 |
| service_order_archives.canceled_at | 4127 |
| service_order_archives.completed_at | 140 |
| import_jobs.started_at | 5 |
| import_jobs.completed_at | 20 |
| import_job_chunks.processed_at | 4084 |

These date fields had no empty rows:

- `service_orders.preferred_date`
- `service_orders.scheduled_date`
- `service_order_archives.preferred_date`
- `service_order_archives.scheduled_date`
- `service_order_archives.original_created_at`
- `service_order_archives.original_updated_at`
- `service_order_archives.archived_at`

## FK And Integrity Checks

All checked orphan relationship counts were `0`:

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

## Fields Requiring Cleanup Before Supabase Import

Required:

- `import_previews.orders_json`: 8 invalid JSON rows. These rows must not be migrated to Supabase production.
- Empty date/timestamp strings listed above must be normalized to `NULL`.

Recommended:

- Preserve valid JSON values as JSON, not escaped text.
- Preserve `home_settings.stats_json` as an object-shaped `jsonb` payload.
- Re-run the same checks after importing into Supabase staging.
- Compare these row counts against Supabase staging before API comparisons.

## Decision

D1 validation is complete enough to plan the staging import approach.

Approved handling rule for `import_previews`:

- Exclude `import_previews` rows from the Supabase production data migration.
- Reason: the table contains temporary Excel import preview/cache data only.
- Reason: it has 8 invalid `orders_json` rows.
- Reason: it is not treated as an operational or historical source of truth.
- Source-of-truth migration data should come from durable tables such as `service_orders`, `service_order_archives`, `import_jobs`, `import_job_chunks`, notifications, technicians, and users.
- For staging-only testing, invalid `import_previews.orders_json` may be converted to `[]`, but this is not approved as a production cleanup rule unless separately approved.
