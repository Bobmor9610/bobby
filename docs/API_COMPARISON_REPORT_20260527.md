# API Comparison Report

Date: 2026-05-27

## Scope

No deploy was run. No production cutover was performed. D1 was not deleted or changed.

The Supabase-backed API was started locally from the Worker code with:

```text
DB_PROVIDER=supabase
SUPABASE_API_MODE=staging
ALLOW_SUPABASE_STAGING_API=true
```

For local comparison, the Supabase API staging URL is:

```text
SUPABASE_API_BASE_URL=http://127.0.0.1:8788/api
```

The D1 comparison in this run used a local D1 Worker at:

```text
D1_API_BASE_URL=http://127.0.0.1:8787/api
```

If comparing against the current Cloudflare API, use the frontend-proxied API URL and keep `SUPABASE_API_BASE_URL` pointed at the local Supabase-backed Worker:

```text
D1_API_BASE_URL=https://kumeelalnahab.com/api
SUPABASE_API_BASE_URL=http://127.0.0.1:8788/api
```

The direct API subdomain was tested but is not usable for this comparison:

```text
D1_API_BASE_URL=https://api.kumeelalnahab.com/api
```

It returned Cloudflare HTML `403` before reaching the Worker.

## Adapter Status

Implemented for low-risk read endpoints:

| Area | Status |
| --- | --- |
| `health` | No DB access; working locally |
| `notifications/config` | No DB read; working locally |
| `settings` / footer + home | Supabase adapter implemented |
| `operations summary` | Supabase adapter implemented |
| `orders list` | Supabase adapter implemented for comparison reads |
| `technicians list` | Supabase adapter implemented via dashboard read |
| `notifications list` | Supabase and D1 adapter methods implemented |

Supabase runtime remains gated to local/staging only. D1 remains the default provider.

## Endpoints Tested

| Name | Path | Result |
| --- | --- | --- |
| health | `/api/health` | match |
| notificationsConfig | `/api/notifications/config` | match |
| footer | `/api/footer` | different |
| homeSettings | `/api/home-settings` | different |
| operationsSummary | `/api/operations/summary` | different |
| operationsOrders | `/api/operations/orders?page=1&pageSize=20&includeTotal=true` | different |
| techniciansList | `/api/operations/dashboard?includeOrders=false` | D1 local failed, Supabase passed |
| technicianOrders | `/api/operations/technician/orders` | both 403, expected for non-technician token |
| notifications | `/api/notifications` | match |

Full machine output from the local-D1 comparison:

```text
dry-run/20260527-112721/api-comparison-output.json
```

Full machine output from the Cloudflare-current vs Supabase-local comparison:

```text
dry-run/20260527-112721/api-comparison-cloudflare-frontend-vs-supabase-local.json
```

The direct API subdomain attempt is saved at:

```text
dry-run/20260527-112721/api-comparison-cloudflare-vs-supabase-local.json
```

## Difference Review

### Accepted / expected differences

- `footer` and `homeSettings`: both returned 200 with the same response shape, but content differs. This appears to be data drift between local D1 and Supabase staging/default content, not an adapter failure.
- `operationsSummary` and `operationsOrders`: both returned 200 with the same response shape, but row counts and first-page order data differ. The local D1 database has 12 orders while Supabase staging has 553 orders, so this is not a valid data-equivalence comparison.
- `technicianOrders`: both returned 403 because the comparison token uses `operations_manager`, not `technician`.

### Needs attention before final API signoff

- `techniciansList`: local D1 returned 500 because the local D1 state is missing `technicians.coverage_json`. The schema file contains this column, and Supabase staging has it. Re-run local D1 migration or compare against the current Cloudflare D1 API instead.
- For a true D1 vs Supabase comparison, both sides must point to equivalent datasets. Current local D1 and Supabase staging are not equivalent.

## Cloudflare Current API Comparison

The Cloudflare frontend-proxied API was reachable at `https://kumeelalnahab.com/api`.

| Name | Cloudflare D1 | Supabase local | Result |
| --- | --- | --- | --- |
| health | 200 | 200 | match |
| notificationsConfig | 200 | 200 | different: web push env differs |
| footer | 200 | 200 | match |
| homeSettings | 200 | 200 | match |
| operationsSummary | 200 | 200 | match |
| operationsOrders | 200 | 200 | match |
| techniciansList | 200 | 200 | match |
| technicianOrders | 403 | 403 | match for non-technician token |
| notifications | 200 | 200 | match |

The comparison script uses the Cloudflare-issued dry-run token for D1 and generates a local Supabase token with the same claims for the Supabase staging API. No tokens or secrets are printed or committed.

`notificationsConfig.enabled` differs because Cloudflare has Web Push configured while the local Supabase-backed Worker does not have the Web Push private key configured. This is an environment configuration difference, not a database adapter failure.

## Current Decision

The Supabase API staging worker is now buildable and runnable locally at `http://127.0.0.1:8788/api`.

API comparison is partially complete:

- Adapter smoke test: passed for the requested read endpoints.
- Response shape comparison: passed for all requested low-risk endpoints.
- Cloudflare current vs Supabase staging comparison: passed for `health`, `footer`, `homeSettings`, `operationsSummary`, `operationsOrders`, `techniciansList`, and `notifications`.
- Remaining difference: `notificationsConfig.enabled`, expected until Web Push private key is configured in local/staging Supabase API.
- Data equality comparison against local D1 remains non-conclusive because local D1 and Supabase staging use different datasets, but the Cloudflare-current comparison now uses the production D1 API dataset.

No production cutover should start yet.
