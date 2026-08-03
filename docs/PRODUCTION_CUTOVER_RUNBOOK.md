# Production Cutover Runbook

Date: 2026-05-27

## Status

Not approved for execution.

This runbook is for phase 5 only. It must not be executed until phase 4 dry run has passed and the owner gives explicit approval.

Current recommendation: use a full production migration from a final D1 export during the maintenance window. Do not use stale staging data as production unless the owner explicitly chooses a clean-start cutover.

## Entry Gate

Production cutover is blocked until all of these are true:

- Supabase schema was applied successfully to local or staging.
- D1 data was imported successfully into Supabase staging.
- Row counts match or every mismatch is documented and approved.
- JSON fields converted from `TEXT` to `jsonb` were validated.
- Date and timestamp fields converted from `TEXT` were validated.
- Foreign key and orphan checks passed or every issue is documented and approved.
- API response comparisons passed for dashboard, orders, and technicians.
- `notificationsConfig.enabled` difference is resolved or accepted as an environment-only Web Push difference.
- Dry run report has status `pass` or `pass with approved notes`.
- Production cutover readiness report has been reviewed.
- A named maintenance window is announced.
- Final approval is given for production cutover.

## Maintenance Window

Use a short announced window.

Recommended window:

```text
30 to 60 minutes
```

Required announcement fields:

```text
START_TIME=
EXPECTED_END_TIME=
ROLLBACK_DEADLINE=
CONTACT_PERSON=
IMPACT_SUMMARY=
```

Impact summary should state that order creation/import and operational updates may be paused during the database switch.

## Required Environment Names

Values must stay in local environment files or provider dashboards only.

```text
DB_PROVIDER=
SUPABASE_API_MODE=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_SECRET_KEY=
SUPABASE_SCHEMA=
SUPABASE_PRODUCTION_DB_URL=
D1_DATABASE_NAME=
D1_BACKUP_DIR=
JWT_SECRET=
INTERNAL_PROXY_SECRET=
WEB_PUSH_PUBLIC_KEY=
WEB_PUSH_PRIVATE_KEY=
WEB_PUSH_CONTACT_EMAIL=
```

## Cutover Steps

### 1. Freeze Writes

- Announce maintenance has started.
- Pause order creation and Excel import in the application layer if available.
- Keep D1 reachable.
- Treat D1 as read-only during the window.

### 2. Final D1 Backup

Create a final D1 export before any production change.

Required output:

```text
d1-final-export.sql
d1-final-schema.sql
d1-final-data.sql
```

Store the backup outside git or in an encrypted/private backup location.

Do not proceed if the final export fails or if the exported row counts differ unexpectedly from production API behavior.

### 3. Import Into Supabase Production

- Apply the reviewed production schema to Supabase production.
- Import the final D1 data export into Supabase production.
- Normalize JSON/date/identity values using the same process proven in staging.
- Exclude `import_previews` rows from the production data import because they are temporary Excel preview/cache data and are not a source of truth.
- Run production Postgres validation queries.
- Run identity/sequence hardening after import.
- Re-run Postgres validation after hardening.

Do not proceed if row counts, JSON checks, timestamp checks, or FK checks fail unexpectedly.

### 4. Switch API Worker Environment

Update production environment variables:

```text
DB_PROVIDER=supabase
SUPABASE_API_MODE=production
SUPABASE_URL=<provider dashboard value>
SUPABASE_SERVICE_ROLE_KEY=<provider dashboard value>
```

Keep old D1 binding and D1 environment values during the rollback period.

### 5. Deploy API Worker

Deploy only after the production import and validation pass.

The deployment command must be approved separately before it is run.

### 6. Smoke Tests

Run these tests against production immediately after deployment:

- `auth`: login, current user, workspace role access.
- `dashboard`: summary, daily order list, filters, dashboard photos.
- `orders`: create, read, update, assign, cancel/complete where safe.
- `Excel import`: preview, validation, import commit using a controlled sample.
- `notifications`: list, unread count, mark read, order-related notification creation.
- `technicians`: list, assignment visibility, technician workspace order list.
- `maps`: address/map rendering and coordinate-dependent UI.

Record pass/fail results in the cutover report.

### 7. Rollback Plan

Keep D1 bindings and the final D1 backup during the rollback period.

Rollback trigger examples:

- Login or role checks fail.
- Dashboard or order endpoints are unavailable.
- Order writes fail.
- Excel import corrupts or drops data.
- Notifications fail for operational roles.
- Technician workspace cannot load assigned orders.

Rollback action:

```text
DB_PROVIDER=d1
```

Redeploy the API Worker with the previous known-good D1 configuration.

Do not delete Supabase production data during rollback without a separate approval.

### 8. Post-Cutover Monitoring

For the first day:

- Watch API errors.
- Compare newly created order counts.
- Check notification delivery.
- Check Excel imports.
- Check technician workflow.
- Keep D1 read-only and untouched.

## Exit Criteria

Production cutover is complete only when:

- Smoke tests pass.
- No critical production errors are open.
- New writes are confirmed in Supabase production.
- D1 remains available for rollback.
- Owner approves the cutover report.

## Explicit Non-Goals

- Do not delete D1.
- Do not remove old D1 bindings immediately.
- Do not remove D1 backup/export scripts.
- Do not change rollback retention without approval.
