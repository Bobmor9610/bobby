# Infrastructure Audit

Date: 2026-05-27

## Target Architecture

- Frontend: Cloudflare Pages or Cloudflare static assets worker for the React app.
- API: Cloudflare Workers.
- Database: Supabase Postgres.
- Rule: no production data migration or mutation before a D1 export/backup is created and verified.
- Rule: no secrets in chat or committed files.

## Current State

The repository is currently a mixed-state codebase:

- `frontend/` is a React app with Cloudflare worker routing in `frontend/cloudflare/worker.js`.
- `edge-api/` is the production-style Cloudflare Worker API.
- `edge-api/wrangler.toml` still binds Cloudflare D1 as `DB`.
- `edge-api/src/index.js`, `edge-api/src/serviceOrders.js`, and `edge-api/src/notifications.js` still use D1 directly.
- `supabase/` exists, but it is migration scaffolding only. Runtime code is not using Supabase yet.
- Vercel files and docs existed from an older or attempted migration path and are now archived under `docs/archive/deprecated-vercel/`.
- There are local generated/vendor folders in the workspace, including `node_modules`, `.wrangler`, `.vercel`, `build`, and `dist`.

## Main Findings

### 1. D1 is still the real database runtime

The API has direct D1 calls throughout the code:

- `edge-api/src/index.js`: 144 direct `DB.prepare` calls.
- `edge-api/src/serviceOrders.js`: 5 direct `DB.prepare` calls.
- `edge-api/src/notifications.js`: 10 direct `DB.prepare` calls.

This means Supabase migration cannot be done by changing a connection string. The API needs a Postgres data access layer or a staged adapter.

### 2. The API core is too concentrated

`edge-api/src/index.js` is about 7,510 lines. It contains routing dependencies, auth, database access, imports, orders, technicians, notifications, desktop license control, and email handling. This makes migration and regression testing harder.

Recommended split:

- `auth`
- `db`
- `orders`
- `technicians`
- `imports`
- `notifications`
- `settings`
- `desktopLicense`
- `email`

### 3. Supabase schema is incomplete compared with D1 schema

`edge-api/migrations/schema.sql` is the most complete D1 schema. `edge-api/migrations/supabase_schema.sql` and `supabase/migrations/*` are partial.

Important gaps or mismatches include:

- `user_workspace_roles` is present in D1 schema but missing from `edge-api/migrations/supabase_schema.sql`.
- `service_order_archives` is present in D1 schema but missing from `edge-api/migrations/supabase_schema.sql`.
- Some newer technician fields such as `coverage_json` and `excel_technician_code` are not fully represented in the older Supabase schema.
- D1 stores many JSON fields as `TEXT`; Supabase should use `jsonb`.
- D1 timestamps are mostly `TEXT`; Supabase should use `timestamptz`.
- D1 autoincrement integer IDs need a Postgres identity strategy.

### 4. Old Vercel path is deprecated and archived

Files that conflicted with the final deployment decision were archived under `docs/archive/deprecated-vercel/`:

- `root/vercel.json`
- `frontend/vercel.json`
- `.env.vercel` remains ignored as local secret/config state and should not be archived or committed.
- `github-workflows/vercel-deploy.yml`
- `api/proxy.js`
- `frontend/api-proxy.js`
- `VERCEL_DEPLOYMENT.md`
- `VERCEL_MIGRATION.md`
- `VERCEL_READY.md`
- `COMPLETE_DELIVERY.md`
- `docs/BACKEND_MIGRATION.md`

Recommended action: keep the archive for historical reference only. Do not use it as active deployment guidance.

### 5. Frontend still has demo/local fallback data paths

`frontend/src/services/api.js` has local fallback services controlled by `REACT_APP_ALLOW_DEMO_FALLBACK`.

This is useful for development, but production should explicitly set:

```text
REACT_APP_ALLOW_DEMO_FALLBACK=false
```

Recommended action: keep local fallback only for development and make production fail closed when API/database calls fail.

### 6. Secrets and generated state exist locally

Local files exist:

- `.env` variants
- `edge-api/.env`
- `frontend/.env`
- `backend/.env`
- `.vercel`
- `.wrangler` folders
- `node_modules` folders
- build output folders

Do not commit these. The cleanup phase should verify `.gitignore` covers them.

### 7. Password hashing is not production-grade yet

The API hashes passwords with salted SHA-256 using email as salt. That is better than plain text, but it is not a password hashing algorithm.

Recommended target:

- Use Supabase Auth, or
- Use a Workers-compatible password hashing approach such as PBKDF2 with high iteration count, scrypt/argon2 if practical in the runtime, and a per-user random salt.

For a clean Supabase migration, Supabase Auth is the stronger long-term direction, but it requires a careful role/claims design.

### 8. API gateway protection depends on an optional secret

`edge-api/src/index.js` allows direct API calls if `INTERNAL_PROXY_SECRET` is not configured. In production, this must always be configured.

Required production rule:

- Frontend worker injects `X-Tarkeeb-Pro-Proxy-Secret`.
- API worker requires matching `INTERNAL_PROXY_SECRET`.
- Direct public API access is blocked except explicit public endpoints, if any.

### 9. There are existing uncommitted changes

Current dirty files:

- `edge-api/src/index.js`
- `edge-api/src/routeHandlers.js`
- `edge-api/src/routeMatcher.js`

Do not overwrite these without reviewing the diff first.

## Files To Keep

Core production path:

- `frontend/`
- `frontend/cloudflare/worker.js`
- `frontend/wrangler.toml` or future Cloudflare Pages config
- `edge-api/`
- `edge-api/wrangler.toml`
- `edge-api/src/`
- `edge-api/migrations/schema.sql` as the source reference for current D1 schema
- `supabase/` after replacing partial migrations with complete Postgres migrations
- `docs/`
- `scripts/` after removing obsolete deployment scripts

## Deprecated Files Archived

Vercel path archived under `docs/archive/deprecated-vercel/`:

- `root/vercel.json`
- `frontend/vercel.json`
- `.env.vercel` remains ignored local state and should not be committed.
- `github-workflows/vercel-deploy.yml`
- `api/proxy.js`
- `frontend/api-proxy.js`
- `frontend/setup-vercel.sh`
- `frontend/API_ENDPOINTS.md`
- `VERCEL_DEPLOYMENT.md`
- `VERCEL_MIGRATION.md`
- `VERCEL_READY.md`
- `COMPLETE_DELIVERY.md`
- `docs/BACKEND_MIGRATION.md`

Generated/local folders:

- `.vercel`
- `edge-api/.wrangler`
- `frontend/.wrangler`
- `node_modules`
- `frontend/build`
- `dist` folders

Keep these locally if needed, but do not commit them.

## Required Environment Variables

Names only. Values should stay local or in Cloudflare/Supabase dashboards.

### Cloudflare API Worker

```text
JWT_SECRET
INTERNAL_PROXY_SECRET
CORS_ALLOWED_ORIGINS
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
SUPABASE_ANON_KEY
SUPABASE_DB_URL
SUPABASE_SCHEMA
WEB_PUSH_PUBLIC_KEY
WEB_PUSH_PRIVATE_KEY
WEB_PUSH_CONTACT_EMAIL
INBOUND_EMAIL_ALLOWED_TO
INBOUND_EMAIL_FORWARD_TO
INBOUND_EMAIL_ALERT_TO
EMAIL_ALERT_FROM
SEND_EMAIL
```

Optional only during transition:

```text
D1_DATABASE_NAME
D1_SYNC_REMOTE
SUPABASE_SYNC_BATCH_SIZE
```

### Cloudflare Frontend

```text
API_ORIGIN
INTERNAL_PROXY_SECRET
EXCEL_UPLOAD_ORIGIN
```

### React Build

```text
REACT_APP_API_URL
REACT_APP_ALLOW_DEMO_FALLBACK
REACT_APP_LICENSE_API_ORIGIN
REACT_APP_SUPABASE_URL
REACT_APP_SUPABASE_PUBLISHABLE_KEY
```

Only expose publishable/anonymous keys to React. Never expose `SUPABASE_SERVICE_ROLE_KEY` in frontend code.

### Supabase

```text
SUPABASE_PROJECT_REF
SUPABASE_DB_PASSWORD
SUPABASE_URL
SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
SUPABASE_DB_URL
```

## Backup Requirement Before Migration

Before any production migration:

1. Export current D1 schema.
2. Export current D1 data.
3. Store the export outside the repo or in an encrypted/private backup location.
4. Verify the export can be imported into a scratch database.
5. Only then run Supabase import or cutover scripts.

No production mutation should happen before this checklist is complete.

## Recommended Migration Plan

### Phase 1: Stabilize and document

- Freeze the final architecture decision in `docs/ARCHITECTURE.md`.
- Mark Vercel docs/config as deprecated or archive them.
- Confirm `.gitignore` excludes secrets, generated folders, `.wrangler`, `.vercel`, and build artifacts.
- Add a production env checklist with variable names only.
- Review the current uncommitted changes before touching API files.

### Phase 2: Build the Supabase/Postgres schema

- Generate a complete Postgres migration from `edge-api/migrations/schema.sql`.
- Convert SQLite types and syntax to Postgres.
- Convert JSON text columns to `jsonb`.
- Convert timestamps to `timestamptz`.
- Add identity/default sequences for IDs.
- Add missing tables and indexes.
- Add constraints carefully after data import validation.

### Phase 3: Add a data access layer

- Introduce a database adapter boundary in `edge-api/src`.
- Start with read-heavy endpoints:
  - health/config checks
  - settings
  - users/workspace roles
  - service orders list/dashboard
- Then migrate write-heavy endpoints:
  - order create/update/import
  - technician assignment
  - notifications
  - photo metadata
  - import jobs

### Phase 4: Data export and dry run

- Export D1 production data.
- Import into a Supabase staging project.
- Run row counts and key integrity checks.
- Compare dashboard/order/technician/API responses between D1 and Supabase.
- Fix differences before production cutover.

### Phase 5: Cutover

- Put the app in a short maintenance window.
- Export fresh D1 backup.
- Import into Supabase production.
- Switch API Worker env to Supabase.
- Smoke test auth, dashboard, order updates, Excel import, notifications, and technician workspace.
- Keep D1 read-only for rollback during the transition period.

### Phase 6: Cleanup

- Remove D1 binding from production `wrangler.toml`.
- Remove D1-only scripts after backup retention is confirmed.
- Remove Vercel configs/workflows/docs.
- Remove production fallback to local/demo data.
- Update docs to reflect Cloudflare + Supabase only.

## Suggested First Implementation Tasks

1. Create a complete Supabase migration file from the D1 schema.
2. Add `.env.example` files that match the final architecture.
3. Create `edge-api/src/db/` with an explicit adapter interface.
4. Move low-risk settings queries to the adapter first.
5. Add a backup/export script that only reads D1 and writes timestamped SQL/JSON dumps.
