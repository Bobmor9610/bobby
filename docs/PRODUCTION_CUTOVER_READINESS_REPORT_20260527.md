# Production Cutover Readiness Report

Date: 2026-05-27

## Status

Executed on 2026-05-28 after owner approval.

Production API cutover was performed. D1 was not deleted and remains available for rollback.

Execution report:

```text
docs/PRODUCTION_CUTOVER_EXECUTION_REPORT_20260528.md
```

## Readiness Summary

| Area | Status | Notes |
| --- | --- | --- |
| Supabase schema | passed on staging | Core D1 schema converted to Postgres in `supabase/migrations/20260527000000_core_schema_from_d1.sql`. |
| Data import dry run | passed on staging | D1 export imported to Supabase staging with `COMMIT`. |
| Row counts | passed | All source-of-truth tables matched. `import_previews` intentionally excluded. |
| JSON conversion | passed | JSON shape checks returned `0` mismatches. |
| Date/timestamptz conversion | passed | Required date/timestamp checks returned `0` null-readiness issues. |
| FK/integrity checks | passed | Orphan checks returned `0`. |
| Identity/sequence hardening | passed after follow-up migration | `supabase/migrations/20260527001000_harden_identity_sequences.sql` applied on staging. |
| API comparison | passed with accepted note | Requested read endpoints match. `notificationsConfig.enabled` differs due to Web Push env only. |
| Rollback posture | prepared conceptually | D1 must stay bound and available during cutover/rollback window. |

## Evidence

Reports:

```text
docs/DRY_RUN_FINAL_REPORT_20260527.md
docs/API_COMPARISON_REPORT_20260527.md
docs/IDENTITY_SEQUENCE_HARDENING_REPORT_20260527.md
docs/D1_VALIDATION_REPORT_20260527.md
```

Validation outputs:

```text
dry-run/20260527-112721/postgres-validation-output.json
dry-run/20260527-112721/postgres-validation-after-identity-hardening.tsv
dry-run/20260527-112721/api-comparison-output.json
```

## Accepted Notes

- `import_previews` is excluded from production migration because it is temporary Excel preview/cache data and not a source of truth.
- `notificationsConfig.enabled` differs in local/staging because Web Push private key is not configured there. This does not indicate a database mismatch.
- Direct `https://api.kumeelalnahab.com/api` returned Cloudflare HTML `403`; the current usable D1 API comparison path is `https://kumeelalnahab.com/api`.
- Production D1 binding is still required for rollback and must not be deleted during cutover.

## Required Production Environment Names

Values must be set only in local `.env` files or provider dashboards, not in chat or committed files.

```text
DB_PROVIDER
SUPABASE_API_MODE
ALLOW_SUPABASE_STAGING_API
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
SUPABASE_SECRET_KEY
SUPABASE_SCHEMA
JWT_SECRET
INTERNAL_PROXY_SECRET
WEB_PUSH_PUBLIC_KEY
WEB_PUSH_PRIVATE_KEY
WEB_PUSH_CONTACT_EMAIL
D1_DATABASE_NAME
```

For production cutover, expected target values are:

```text
DB_PROVIDER=supabase
SUPABASE_API_MODE=production
```

Do not set these on production until the owner approves the maintenance window and cutover execution.

## Decision Needed

Choose one production path:

### Option A: Full Production Migration From Final D1 Export

Recommended for preserving every production change up to the maintenance window.

Steps:

- Announce maintenance window.
- Freeze writes.
- Export D1 one final time.
- Convert/import final export into Supabase production.
- Run Postgres validation.
- Switch API Worker env to Supabase.
- Smoke test.
- Keep D1 available for rollback.

### Option B: Clean-Start Production From Current Staging Data

Only acceptable if staging already represents the exact desired production dataset and owner accepts losing any D1 changes after the staging export timestamp.

This is faster but riskier for data freshness.

## Recommendation

Use Option A: full production migration from a final D1 export during a short maintenance window.

Reason: D1 is still live, and Cloudflare D1 read/write metrics show current production activity. A final export/import avoids stale staging data and gives the clearest audit trail.

## Production Cutover Gate

Do not execute cutover until all are true:

- Owner approves the maintenance window.
- Final D1 backup/export command is reviewed.
- Supabase production project and env values are ready.
- Web Push values are present in the target Worker environment if notification parity is required.
- Rollback owner and rollback deadline are named.
- The deploy command is approved separately.

## Current Decision

Proceed to cutover planning only.

Production cutover remains blocked until explicit approval.
