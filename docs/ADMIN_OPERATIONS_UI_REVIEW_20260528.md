# Admin And Operations UI Review

Date: 2026-05-28

## Status

Production was returned to `DB_PROVIDER=d1` to avoid split-brain behavior.

Reason: many write paths still call `env.DB.prepare(...)` directly. With `DB_PROVIDER=supabase`, reads that moved to the Data Access Layer can use Supabase, while many writes still go to D1 through the retained `DB` binding.

Rollback deployment:

```text
Worker: tarkeeb-pro-edge-api
Version ID: bf236b98-69fa-4d14-804b-ce2250a5119d
DB_PROVIDER=d1
```

Smoke output:

```text
dry-run/production-cutover-20260527-214757/post-rollback-d1-smoke.json
```

## Settings Page Finding

The app did not previously have a unified settings page. A first production version was added and deployed.

New route:

```text
/admin/settings
```

Frontend deployment:

```text
Worker: tarkeeb-pro-frontend
Version ID: 0b16b53c-4fc9-49c1-adb7-49c6fd2f47e2
```

Existing related pages:

- `/admin/homepage`: homepage content editor.
- `/admin`: program/account control workspace.
- `/admin/operations-date`: end-of-day operations report.

Existing backend settings endpoints:

- `GET /api/footer`
- `GET /api/home-settings`
- `GET /api/admin/footer`
- `PUT /api/admin/footer`
- `GET /api/admin/home-settings`
- `PUT /api/admin/home-settings`

Recommended addition:

- Continue expanding `/admin/settings`.
- Group homepage, footer, notifications, API status, Supabase/D1 status, Web Push status, and operational defaults.
- Keep destructive/system-level settings behind admin-only controls.

Implemented in the first version:

- API health status.
- Current database posture note.
- Web Push enabled status.
- Operations order summary.
- Footer settings editor.
- Quick links to homepage editor, account/program control, and operations workspace.
- SPA fallback fix for deep links such as `/admin/settings`.

## Admin UI Finding

The admin UI exists but should be improved.

Update: a first admin analytics dashboard was added and deployed.

New route:

```text
/admin/analytics
```

Frontend deployment:

```text
Worker: tarkeeb-pro-frontend
Version ID: 27e8d4c2-9a3d-48e6-ac7f-130be67fcfa0
```

Implemented in the first version:

- KPI cards for total orders, active orders, total devices, and technicians.
- Order status distribution bars.
- Technician load view.
- Operations alerts for unassigned orders, aging pending orders, missing schedules, and unavailable technicians.
- System health panel showing the current D1 posture and Web Push status.
- Admin sidebar link under `Workspace`.

Current strengths:

- Account management exists.
- Homepage editor exists.
- Program/device control exists.
- Admin-only route protection exists.

Main gaps:

- No unified settings page.
- Program control still depends on a browser-stored admin token.
- Settings are split across pages and API endpoints.
- Admin UX is operational but not yet a clean control center.
- Some labels describe admin and operations together, but routes are role-separated.

## Operations Manager Finding

The operations manager read workflow works in production after D1 rollback.

Smoke-tested endpoints:

| Endpoint | Status |
| --- | ---: |
| `GET /api/health` | 200 |
| `GET /api/notifications/config` | 200 |
| `GET /api/operations/summary` | 200 |
| `GET /api/operations/orders?page=1&pageSize=5&includeTotal=true` | 200 |
| `GET /api/operations/dashboard?includeOrders=false` | 200 |
| `GET /api/notifications` | 200 |

The UI has routes for:

- `/operations-manager`
- `/operations-manager/daily`
- `/operations-manager/weekly`
- `/operations-manager/monthly`

Important caveat:

Write operations still need a full Supabase/Postgres adapter before production can safely run with `DB_PROVIDER=supabase`.

## Technician UI Finding

Technician account linking was checked against the production Supabase copy:

- Technician accounts: 8
- Linked technician profiles: 8
- Technicians without user accounts: 0
- Technician users without profiles: 0

The technician workspace exists and is deployed at:

```text
/technician
/technician/today
/technician/tomorrow
/technician/follow-up
```

Update deployed:

```text
Worker: tarkeeb-pro-frontend
Version ID: 974df6f0-c2ab-415e-b8f8-b2f9addd67b5
```

Improvement added:

- If a technician account cannot load its workspace, the UI now shows a persistent diagnostic panel instead of only a temporary toast.
- The panel distinguishes field access issues from missing technician profile links.

Visual refresh deployed:

```text
Worker: tarkeeb-pro-frontend
Version ID: eafe437a-5f31-4720-a00e-9d45d48838ba
```

Visual improvement added:

- The selected task now appears as a clearer field-work focus strip with task date, route area, and device count.
- Map actions are promoted as the primary action on selected and listed tasks.
- Task cards now have stronger selection state, touch-friendly action sizing, and safer wrapping for long customer/address text.

Desktop/mobile layout hardening deployed:

```text
Worker: tarkeeb-pro-frontend
Version ID: 04d26a11-66e7-4d48-a12b-d6b1e4d39f9c
```

Layout improvement added:

- Desktop workspace pages now use a wider shell for admin, operations, and technician views.
- Sidebar workspace routes can expand up to a larger operational desktop width while regular content remains constrained.
- Mobile layout remains single-column and touch-friendly through the existing responsive breakpoints.

Operations team card refresh deployed:

```text
Worker: tarkeeb-pro-frontend
Version ID: 2c5c1300-cb02-415c-96d0-b7460a3bee2e
```

Team card improvement added:

- Installation team cards now show technician identity, availability, Excel code, coverage, contact, and load in clearer visual groups.
- High and medium workload states get stronger visual emphasis to help the operations manager avoid overloading technicians.
- Edit/delete controls are separated from availability changes, with mobile-friendly full-width actions.

Operations readings hardening deployed:

```text
Worker: tarkeeb-pro-frontend
Version ID: fe381da2-1111-42e4-8a69-36b13acf7644
```

Reading accuracy improvement added:

- The operations manager page now loads every available orders page for today and tomorrow before calculating team workload.

## Excel Uploader UI Finding

The Excel uploader account exists at:

```text
/excel-uploader
```

Excel uploader hardening deployed:

```text
Worker: tarkeeb-pro-frontend
Version ID: ac5c1a97-05ba-4dba-b61d-84a2a1b174e1
```

Improvement added:

- The uploader now validates file type and size before sending the file.
- The import flow is split into upload, review, and sync states.
- Empty previews cannot be imported.
- Imports require confirmation, with an extra warning when invalid rows will be skipped.
- Invalid Excel rows are shown in the page, not only in toast notifications.
- Import progress now has a visible progress bar and batch status.
- The page shows the current account/workspace and clearer handoff rules for operations, notifications, assignment review, and technician workflows.

Smoke checks:

| Check | Result |
| --- | ---: |
| `GET /excel-uploader` | 200 |
| Loaded frontend bundle | `main.59cc4d73.js` |
| Loaded frontend CSS | `main.9629bd5e.css` |
| `GET /api/health` | 200 |

Excel uploader to operations linkage hardening deployed:

```text
API Worker: tarkeeb-pro-edge-api
API Version ID: b505a6c8-a906-47cf-9a67-a1c2bbc4b409
Frontend Worker: tarkeeb-pro-frontend
Frontend Version ID: ac5c1a97-05ba-4dba-b61d-84a2a1b174e1
```

Linkage finding:

- Upload endpoint used by the Excel uploader is `POST /api/operations/excel-import/preview-upload`.
- Upload creates a temporary preview in `import_previews`; it does not write operational orders by itself.
- Saving happens only after `POST /api/operations/orders/import-jobs` and processing `/api/operations/orders/import-jobs/:id/process`.
- Saved/updated operational orders are written to `service_orders`, which is the same table read by `GET /api/operations/orders` and the operations manager workspace.
- The frontend API base URL is `/api` on `kumeelalnahab.com`, so Excel uploader and operations manager now use the same frontend worker and API service binding.
- The frontend worker now tries the bound `tarkeeb-pro-edge-api` first for Excel upload paths. `EXCEL_UPLOAD_ORIGIN` remains only a fallback.
- SO ID matching remains the primary duplicate reference check, before WO ID and request number.
- Operations manager shows active orders for today and tomorrow. Imported orders can be hidden when their task date is outside today/tomorrow or their status is completed/canceled.

Backend logging added:

- Excel preview parsed: rows, valid orders, invalid rows, deduplicated rows, validation errors.
- Import job created: parsed rows, valid rows, skipped rows, chunk size, queue status.
- Import persistence summary: saved orders, updated orders, archived/restored/unchanged/skipped, validation errors.

Dry-run helper added:

```text
scripts/dry-run/verify-excel-import-to-orders.mjs
```

Purpose:

- Upload an Excel file.
- Create/process the import job.
- Read `GET /api/operations/orders` using a parsed SO ID.
- Fail if the SO ID is not visible from the operations orders endpoint.
- The technician card label changed from total active load to board load because the displayed number represents the loaded today/tomorrow board, not all historical active orders.

Admin settings structure refresh deployed:

```text
Worker: tarkeeb-pro-frontend
Version ID: 36ff9ffb-afbc-437c-ad99-cea3720076be
```

Admin settings improvement added:

- The settings page is now divided into system health, site content, admin tools, and current infrastructure sections.
- Admin shortcuts now include analytics, homepage editor, accounts/program control, and operational date/reporting.
- The current D1 production provider and Supabase target path are shown directly in settings to reduce operational confusion.

Admin control structure refresh deployed:

```text
Worker: tarkeeb-pro-frontend
Version ID: 045f14db-cc46-44a5-a026-36af2fe0d756
```

Admin control improvement added:

- `/admin` now has clear sections for control connection, account management, and programs/devices.
- A summary strip shows account totals, technician issues, program count, device count, running programs, and blocked devices.
- Program token management and adding linked programs are grouped away from account management to reduce operational mistakes.

Program control connection check:

- `api.kumeelalnahab.com` is served by the separate `kumeel-program-control` license Worker.
- The license Worker has `ADMIN_TOKEN` configured as a Cloudflare secret.
- The control endpoints require the admin token and correctly reject unauthenticated requests.
- The React admin page now sends the token as both `Authorization: Bearer ...` and `x-admin-token` for compatibility with the license Worker.

Remaining validation:

- Login with a real technician password is still required to fully verify the technician field workflow end to end.

Examples of write-heavy operations that must be migrated before Supabase cutover:

- order create/update/status changes
- technician create/update/delete/status changes
- Excel import preview/process
- notifications read/write and push subscriptions
- admin user create/update
- homepage/footer update
- import jobs and chunks

## Recommendation

Priority order:

1. Keep production on D1 until all write paths move behind the Data Access Layer.
2. Build `/admin/settings` as a real admin control center.
3. Expand the Supabase adapter from reads to writes, one module at a time.
4. Re-run staging write dry-run.
5. Re-cutover to Supabase only after read/write parity passes.
