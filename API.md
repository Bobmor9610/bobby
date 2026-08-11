# API Contract

Last reviewed: 2026-08-03

The executable route inventory is `edge-api/src/routeMatcher.js`; this document explains the stable families and security conventions.

## Base URLs

- Local: `http://127.0.0.1:8787`
- Production API: `https://api.kumeelalnahab.com`
- Production same-origin gateway: `https://kumeelalnahab.com/api/*`
- Staging: `https://api-staging.kumeelalnahab.com` (isolated Worker and resources; kept fail-closed until readiness checks pass).
- Staging same-origin gateway: `https://staging.kumeelalnahab.com/api/*` through the isolated frontend Worker Service Binding.

## Common Conventions

- JSON request bodies use `Content-Type: application/json` unless the endpoint uploads a file.
- Authenticated browser requests use the secure session cookie or bearer token supported by the auth middleware.
- `X-Workspace-Role` selects one of the roles already assigned to the authenticated user; it does not grant a role.
- Responses expose `X-Request-ID`, `Server-Timing`, and `Retry-After` where applicable.
- API responses are private/no-store by default.
- `429` indicates a rate limit; clients should honor `Retry-After`.

## Gateway Credentials

| Flow | Credential |
|---|---|
| Frontend Worker to API Worker | `X-Tarkeeb-Pro-Proxy-Secret` |
| Provider order synchronization | bearer token or `X-Provider-Sync-Token` |
| VPS automatic assignment | `X-VPS-Automation-Token` |
| Technician application | `X-Technician-App-Key` or supported bearer session |

These values are secrets and must never be embedded in public JavaScript.

## Rate Limits

Configured one-minute policies:

- Authentication: 10 requests per IP.
- General API: 100 requests per actor/IP.
- Excel upload/preview: 5 requests per actor/IP.
- Technician routes: 90 requests per actor/IP.

Cloudflare bindings are authoritative in deployed environments. KV is only the fallback path.

## Health and Authentication

- `GET /api/health`
- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`

Example login body:

```json
{
  "email": "user@example.com",
  "password": "replace-with-user-input"
}
```

Successful authentication returns the active user and assigned workspace roles. Never log passwords or raw tokens.

## Operations

- Dashboard and summary: `GET /api/operations/dashboard`, `GET /api/operations/summary`
- Aggregate analytics: `GET /api/operations/analytics?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD` (optional `status`, `technicianId`, `city`, and `slaRisk` filters)
- Canonical daily report: `GET /api/operations/daily-report?date=YYYY-MM-DD&mode=monitoring|end_of_day&limit=40&cursor=...` (admin/operations manager only; exact summary plus deterministic issue pagination; `includeOrders=true` is reserved for an explicit export action)
- Filter references: `GET /api/operations/reference-data`
- Daily snapshots: `GET|POST /api/operations/end-of-day-snapshots`
- Orders: `GET|POST /api/operations/orders`, `GET /api/orders`
- Single order: `GET /api/operations/orders/:id`
- Order update: `PUT /api/operations/orders/:id`, `PATCH /api/orders/:id`. Manual team transfers are manager-only, reject terminal orders, and return `409 ORDER_ASSIGNMENT_CONFLICT` if the current assignment changed before the guarded update.
- Status and lifecycle: `/status`, `/close-request`, `/close-otp`, `/close-approve`, `/cancel`
- Assignment: `/auto-assign`, `/auto-unassign`, `/assignment-review`, `/rematch-excel-codes`
- Assignment configuration: `GET|PUT /api/operations/assignment-settings`
- Planning reference data: `GET|PUT /api/operations/time-standards`, `GET|PUT /api/operations/area-clusters`
- Announcements: `POST /api/operations/announcements`
- Internal messages and WhatsApp chat: `/api/operations/orders/:id/messages` and `/whatsapp-chat`
- Technician export audit: `POST /api/operations/orders/:id/exports`

The export-audit endpoint accepts `format` (`pdf` or `excel`), the active `tabKey`, and the one-based `tabPosition`. It is available only to the assigned technician or that technician's regional manager. The position is a snapshot of the selected view at export time; SO/WO remains the permanent order identity. A successful response returns the updated export summary for the order.

`GET /api/operations/orders` supports bounded pagination plus `search`, `dateFrom`, `dateTo`, `status`, `city`,
`technicianId`, `source`, `sortBy`, and `sortDir`. The `search` value matches approved request, SO/WO, phone,
and customer reference prefixes. Browser-wide search must use this endpoint instead of loading the full order
history into memory.

The internal automation endpoint is `POST /api/internal/operations/orders/auto-assign` and requires the VPS token.

The focused analytics, reference-data, and single-order reads require an `admin` or `operations_manager` session. Analytics ranges are inclusive and limited to 31 calendar days; unknown filters are rejected. Analytics returns aggregate totals and bounded distributions only, never raw order rows. Reference data contains bounded technician and area fields; each technician includes an `assignmentEligible` boolean so the operations assignment control can exclude team members that the guarded update route would reject. The single-order route returns the canonical `{ order }` representation or `404`.

The operations performance acceptance contract measures the initial dashboard at no more than two operations requests and the initial task list at no more than three operations requests or 40 raw rows. Worker latency budgets apply independently to analytics and list endpoints (p95 at most 500 ms and p99 at most 1,000 ms), alongside the per-endpoint 10% p95 no-regression rule. These are acceptance thresholds, not current runtime claims; isolated-Staging evidence has not yet been measured. See `docs/operations-performance-evidence.md`.

## Imports and Provider Synchronization

- Excel preview/upload: `POST /api/operations/excel-import/preview-upload` and `/upload`
- Import job creation/status/process: `/api/operations/orders/import-jobs...`
- Direct bounded import: `POST /api/operations/orders/import`
- Provider sync: `POST /api/provider-sync/orders`
- Android status reconciliation: `POST /api/operations/orders/status-updates` and `/sync-from-android`

Imports are size- and row-bounded. Background jobs may be retried, so clients should use returned job identifiers instead of assuming a single request completes the import.

## Technicians

- Runtime/config: `GET /api/technician/runtime`
- Assigned orders: `GET /api/technician/orders` and `GET /api/operations/technician/orders`. Browser workspaces use bounded `dateFrom`, `dateTo`, `status`, `page`, and `pageSize` parameters; completed history explicitly uses `status=completed`, `includeCompleted=true`, and a bounded `completedLimit` instead of being bundled into every active-task response. Technician follow-up and return views use the allowlisted `workQueue=follow-up|returns` parameter (with `operationalDate` for overdue follow-up work), so queue membership is filtered before pagination, imported exceptions are narrowed to the requesting team codes before their safety limit, and the client consumes `pagination.hasMore`. Deep merged scopes beyond 1,000 candidate rows are rejected and callers must narrow the date or queue scope.
- Work-order lookup: `GET /api/technician/work-orders/search` and `GET /api/technician/work-orders/:id`
- Installation: `POST .../:id/installed`, `/verify-installation-otp`, `/installation-photos`
- Operations management: `POST /api/operations/technicians`, `PUT|DELETE /api/operations/technicians/:id`
- Availability: `PUT /api/operations/technicians/:id/status`

Photo and closure flows validate order ownership before provider or storage actions.
Individual order files are generated by the browser before the export audit is recorded. Export events do not change the operational order status.
Installation photos are optional for the closure flow. Closing an assigned order requests the provider OTP by
changing the provider work order to `installed`, then verifies the OTP through `/close-otp`; the successful OTP
response closes the order in RentIT immediately.

## Customer Service, Products, and Bookings

- Customer file: `GET /api/customer-service/customer-file`
- Complaints: `GET|POST /api/customer-service/complaints`
- Products: `GET|POST /api/products`, `GET|PUT|DELETE /api/products/:id`
- Bookings: `GET|POST /api/bookings`, `GET /api/bookings/:id`, `PUT /api/bookings/:id/cancel`
- Checkout: `POST /api/cart/checkout`

## Notifications

- `GET /api/notifications`
- `GET /api/notifications/config`
- `PUT /api/notifications/read-all`
- `PUT /api/notifications/:id/read`
- `POST /api/notifications/subscribe`
- `POST /api/notifications/fcm-token`
- `POST /api/notifications/push`

Web Push and FCM credentials are server secrets. Expired device tokens are disabled after provider rejection.

## Settings and Administration

Public reads include `GET /api/footer` and `GET /api/home-settings`. Administrative routes under `/api/admin/*` cover users, products, settings, audits, monitoring, order-source control, bookings, and technician-app controls. They require authenticated administrative authorization, not merely the `/admin` path.

Homepage settings use `contentVersion: 4`. Older marketing-oriented payloads fall back to the private-workspace philosophical identity instead of being rendered. The default primary action is `/signin` and the default secondary action is the on-page `#method` section; the public homepage does not expose stored phone or WhatsApp fields.

### Tarkib Pro Android control

Tarkib Pro (`com.tarkibpro.operations`) is controlled independently from the older Kumeeltech application (`com.example.kumeeltech`).

- `POST /api/tarkib-pro/app-status` is the bounded runtime heartbeat. Device and version metadata are sent in a JSON body, never a query string. Production accepts it only through the trusted same-origin frontend proxy; the APK does not embed an administrative secret.
- `GET|PUT /api/admin/tarkib-pro/app-control` reads or updates the global switch, minimum version, disabled message, and check interval.
- `GET /api/admin/tarkib-pro/devices` and `PUT /api/admin/tarkib-pro/devices/:id` list, allow, or block individual installations.
- `GET /api/admin/tarkib-pro/logs` returns a bounded application event log.

The administrative endpoints require the authenticated owner account. A failed runtime-control read is fail-closed and returns `503`; it must never silently enable the Android application.

## Desktop License Control

- `GET /app-status` accepts the application password in `X-App-Password`.
- Desktop administration APIs under `/admin/api/*` accept `Authorization: Bearer <token>` or `X-Admin-Token`.
- The static `/admin` page can receive its initial token in the URL fragment (`/admin#token=...`); it moves the token into same-tab `sessionStorage` and removes the fragment immediately.
- Query parameters `password`, `app_password`, and `token` remain temporarily supported for older clients. Their use emits a value-free deprecation event and must be removed after clients are upgraded and credentials are rotated.

Secrets must not be placed in new query strings. Query strings can be copied into browser history, proxy logs, and trace attributes.

## WhatsApp

- Webhook verification/receive: `GET|POST /api/whatsapp/webhook`
- Configuration status: `GET /api/whatsapp/status`
- Operations send: `POST /api/operations/whatsapp/send`

Webhook verification is public by necessity but validates its provider token/signature rules. Access tokens and app secrets remain Worker secrets.

## Error Model

Clients should depend on HTTP status and a bounded JSON error message, not provider-specific internal details:

- `400`: invalid input.
- `401`: no valid authentication.
- `403`: authenticated but not authorized, or gateway credential rejected.
- `404`: route/entity not found.
- `409`: state or uniqueness conflict.
- `413`: upload/request too large.
- `429`: rate limited.
- `500`: unexpected internal failure.
- `503`: application disabled or required runtime configuration unavailable.

When adding a route, update `routeMatcher.js`, its tests, and this document in the same change.
