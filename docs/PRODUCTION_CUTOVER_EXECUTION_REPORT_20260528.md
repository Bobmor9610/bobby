# Production Cutover Execution Report

Date: 2026-05-28

## Status

Production API cutover to Supabase was executed.

D1 was not deleted. D1 binding remains available in the Worker as rollback support.

## Executed Steps

1. Re-ran production preflight.
2. Confirmed Supabase production row counts and validation.
3. Added Cloudflare Worker secret names:
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SUPABASE_SECRET_KEY`
4. Deployed `tarkeeb-pro-edge-api`.
5. Ran post-cutover smoke tests against the live site API.

## Deployed Worker

```text
Worker: tarkeeb-pro-edge-api
Version ID: d04da4ed-3205-465f-acb2-4f8db39c6859
Route: api.kumeelalnahab.com
Effective site API smoke base: https://kumeelalnahab.com/api
```

Runtime vars prepared in `edge-api/wrangler.toml`:

```text
DB_PROVIDER=supabase
SUPABASE_API_MODE=production
SUPABASE_URL=https://favffspeoofhftswqzdd.supabase.co
SUPABASE_SCHEMA=public
```

## Supabase Production Validation

Validation report:

```text
docs/PRODUCTION_SUPABASE_VALIDATION_REPORT_20260528.md
```

Validation output:

```text
dry-run/production-cutover-20260527-214757/postgres-production-validation.tsv
```

Result:

- Row counts matched expected core tables.
- JSON checks passed.
- Date readiness checks passed.
- FK/orphan checks passed.
- Identity/sequence checks passed.

## Post-Cutover Smoke Test

Smoke output:

```text
dry-run/production-cutover-20260527-214757/post-cutover-smoke.json
```

| Endpoint | Status |
| --- | ---: |
| `GET /health` | 200 |
| `GET /notifications/config` | 200 |
| `GET /footer` | 200 |
| `GET /home-settings` | 200 |
| `GET /operations/summary` | 200 |
| `GET /operations/orders?page=1&pageSize=20&includeTotal=true` | 200 |
| `GET /operations/dashboard?includeOrders=false` | 200 |
| `GET /notifications` | 200 |

## Notes

- Direct requests to `https://api.kumeelalnahab.com/api/...` still hit a Cloudflare security challenge. The working application API path is `https://kumeelalnahab.com/api/...`.
- Public root-style requests to `https://api.kumeelalnahab.com/...` return Worker 404 for non-matching paths.
- Protected endpoint tests required a valid dry-run/auth token and proxy secret headers.
- Excel import write flows, order mutation flows, maps rendering, and browser login were not modified in this step and should be manually smoke-tested from the UI.

## Rollback Position

D1 remains available:

```text
binding = DB
database_id = d25b479d-41f9-4775-87ca-4a2d60d87e30
```

Rollback remains possible by switching:

```text
DB_PROVIDER=d1
```

and redeploying the Worker.

Do not remove D1 bindings, D1 scripts, or old backups until production has been stable through the agreed retention window.
