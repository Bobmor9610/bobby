# Work Projects, Plan 1 of 6: Foundation (projects, sites, import) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The operations manager can create an installation project, add sites (form, Excel, local-app export), edit them, change quantities, and cancel/close/restore sites and projects, with full history, behind `WORK_PROJECTS_HTTP_ENABLED`.

**Architecture:** New `work_*` tables and `security definer` RPCs in Postgres hold every rule (invariants, history, idempotency). A thin Worker service (`workProjectsService.js`) validates input shape, checks the flag and roles, and calls the RPCs through `supabaseAdapter.js`. A new frontend area (`frontend/src/pages/workProjects/`) implements the approved mockup screens for projects and sites.

**Tech Stack:** Supabase Postgres (plpgsql), Cloudflare Worker (JS, `node:test`), CRA React 18 (Jest + RTL), `read-excel-file` internals already used by `projectSiteImportParser.js`.

**Spec:** `docs/superpowers/specs/2026-12-31-installation-projects-module-design.md` (§6, §7.1–7.4, §8, §9, §12, §13.5 readiness storage only). Mockups: `/home/bob/rentit-projects-design/mockups-v1.html` (screens 1 and 3).

## Roadmap (one plan each, written after the previous one ships to Staging)

1. **Foundation** (this plan): projects, areas, equipment types, sites, contacts, lines, site events, import, sites UI.
2. Readiness (8 conditions, mandatory set, override), deliveries, project teams (technician managers, cross-project capacity).
3. Planning board: plan items, drag/split, suggest (Tarkeeb Pro `planningAllocation`, Haversine), approve, notifications.
4. Recording: install records, team days (delay reasons), offline queue, phone screen, daily screen and home read model.
5. Site threads: notes, problems, blockers, push/in-app notifications.
6. Inspection checklists, serial numbers, certificates and documents-receipt, serial export; hide old projects UI.

## Global Constraints

- No Production deploy, migration, flag change or DB write in this plan. Staging only, after `npm run ops:staging-gate:remote`.
- `WORK_PROJECTS_HTTP_ENABLED = "false"` in the default (Production) section of `edge-api/wrangler.toml`; Staging section `"false"` until Task 10's Staging check, then `"true"` only in the Staging section.
- Table prefix `work_`; RLS enabled on every `work_*` table; `revoke all ... from public, anon, authenticated`; grants to `service_role` only; no `delete` grant to anyone.
- Every RPC: `security definer`, `set search_path = ''`, re-checks the actor's role (`admin` or `operations_manager`, active user), raises codes prefixed `WORK_`.
- Error codes and HTTP status: `WORK_DISABLED` 503, `WORK_ACTOR_INVALID` 403, `WORK_NOT_FOUND` 404, `WORK_INPUT_INVALID` 400, `WORK_PAYLOAD_TOO_LARGE` 413, `WORK_CONTENT_TYPE_REQUIRED` 415, `WORK_SITE_CODE_TAKEN` 409, `WORK_QTY_BELOW_INSTALLED` 409, `WORK_SITE_NOT_OPEN` 409, `WORK_PROJECT_NOT_ACTIVE` 409, `WORK_REQUEST_CONFLICT` 409, `WORK_UNAVAILABLE` 503.
- Site types: `school`, `building`, `other`. Location precision: `exact`, `approximate`, `unknown`. Site lifecycle: `open`, `cancelled`, `closed`. Project status: `active`, `completed`, `cancelled`. Site source: `manual`, `excel`, `local_export`.
- System site codes: per project, starting at `90001`, used only when no code is given.
- Seeded equipment types per project: `split` («سبليت», capacity 4), `window` («شباك», capacity 7).
- A quantity change needs a reason (1–500 chars). Cancel, close and restore need a reason (1–500 chars).
- Duplicate warning distance: 150 m. Saudi bounds for coordinates: latitude 16–33, longitude 34–56 (outside → warning, stored).
- Max sites per add/commit call: 500. Max workbook: reuse `MAX_PROJECT_SITE_WORKBOOK_BYTES` (5 MiB), max 5000 rows, single sheet.
- Phone numbers stored as E.164 (`+9665XXXXXXXX` for mobiles, `+9661XXXXXXXX` landlines, i.e. 1 + 8 digits; DB check `^\+966(5\d{8}|1\d{8})$|^\+(?!966)\d{8,15}$`) plus the display text as typed.
- UI: Arabic RTL, labels as in the mockups. Times in Asia/Riyadh.
- Reply to the owner in Arabic; commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Lowering a quantity to exactly the installed quantity must succeed; one below must fail with `WORK_QTY_BELOW_INSTALLED` (pinned in Task 2 SQL checks).
2. The same `clientRequestId` sent twice (double tap, retry after timeout) must return the first result and create nothing new; the same id with a different body must fail `WORK_REQUEST_CONFLICT` (Task 2).
3. An Excel file with Arabic header variants, empty rows, Arabic-Indic digits in quantities and phones, and duplicate rows inside the same file must preview without crashing and mark each row (Task 6).
4. Cancelling a site that has installs must close it instead and keep installed records; restoring a closed site is refused (Task 3).
5. Two operations managers editing the same site: the second save with a stale `expectedVersion` fails `WORK_REQUEST_CONFLICT` instead of silently overwriting (Task 3, Task 9).

---

## File Structure

- `supabase/migrations/20261231120000_work_projects_foundation.sql` — tables, constraints, invariant triggers, RLS, grants, helper functions.
- `supabase/migrations/20261231121000_work_projects_site_commands.sql` — write and read RPCs.
- `supabase/tests/work_projects_foundation.sql`, `supabase/tests/run_work_projects_checks.sh` — rolled-back behavioural checks (pattern: `run_field_guide_checks.sh`).
- `edge-api/src/services/workProjectsInput.js` — pure normalizers (no I/O).
- `edge-api/src/services/workSiteImport.js` — workbook → candidate rows + per-row issues + duplicate marks.
- `edge-api/src/services/workProjectsService.js` — flag, roles, body limits, error mapping, calls store.
- `edge-api/src/db/supabaseAdapter.js` (modify) — `workProjects` store.
- `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`, `edge-api/src/services/applicationService.js` (modify) — wiring.
- `edge-api/src/services/projectSiteImportParser.js` (modify) — export `readSingleSheetRows(arrayBuffer)`.
- `edge-api/test/workProjectsInput.test.js`, `edge-api/test/workSiteImport.test.js`, `edge-api/test/workProjectsService.test.js`.
- `frontend/src/services/workProjectsApi.js` (+ `.test.js`) — client, client-side validation mirror, Arabic error messages.
- `frontend/src/pages/workProjects/WorkProjectsList.jsx`, `WorkProjectCreate.jsx`, `WorkProjectShell.jsx`, `WorkSitesPage.jsx`, `WorkSiteForm.jsx`, `WorkSiteImport.jsx`, `WorkSitePage.jsx`, `workProjects.css` (+ tests next to each).
- `frontend/src/App.js`, `frontend/src/utils/workspaceNavigation.js` (modify).
- `API.md`, `DATABASE.md`, `edge-api/wrangler.toml` (modify).

---

### Task 1: Foundation tables and invariants

**Files:**
- Create: `supabase/migrations/20261231120000_work_projects_foundation.sql`
- Create: `supabase/tests/work_projects_foundation.sql`, `supabase/tests/run_work_projects_checks.sh`

**Interfaces:**
- Produces tables (columns per spec §6; listed here only where the plan decides):
  - `work_projects(id bigint identity pk, name text not null 1–200, customer_account_id bigint null fk customer_accounts, status text check in (active,completed,cancelled) default active, start_date date, target_date date check target_date >= start_date, timezone text default 'Asia/Riyadh', next_site_code int not null default 90001, version int not null default 1, created_by bigint fk users, created_at timestamptz default now(), cancelled_at, cancelled_by, cancel_reason)`
  - `work_areas(id, project_id fk, name 1–120, sort_order int, unique(project_id, name))`
  - `work_equipment_types(id, project_id fk, code text check '^[a-z][a-z0-9_]{1,31}$', label_ar 1–60, default_daily_capacity int > 0, unique(project_id, code))`
  - `work_sites(id, project_id, area_id fk, site_type, site_code text 1–40, name 1–200, normalized_name text not null, address, latitude numeric(9,6), longitude numeric(9,6), location_precision, work_window text ≤ 120, notes ≤ 2000, lifecycle default open, lifecycle_at, lifecycle_by, lifecycle_reason, source, version int default 1, created_by, created_at, unique(project_id, site_code))`, check `(latitude is null) = (longitude is null)`
  - `work_site_contacts(id, site_id fk, role_label 1–60, name ≤ 120, phone_e164 text check '^\+9665\d{8}$|^\+9661\d{7}$|^\+\d{8,15}$', phone_display ≤ 40, sort_order)`
  - `work_site_lines(id, site_id, equipment_type_id, planned_qty int ≥ 0, cancelled_qty int ≥ 0, unique(site_id, equipment_type_id))`
  - `work_site_readiness(site_id, condition_key text, state text check in (not_checked, ok, missing, n_a) default not_checked, set_by, set_at, note, primary key(site_id, condition_key))` — storage only; rules come in Plan 2.
  - `work_install_records(id, project_id, site_id, equipment_type_id, work_date date, qty int > 0, recorded_by_user_id, client_request_id text unique, created_at, voided_at, voided_by, void_reason)` — table only; written by Plan 4, used here by invariants and tests.
  - `work_site_events(id, project_id, site_id null, actor_user_id, action text, before jsonb, after jsonb, reason text, created_at)`
  - `work_command_receipts(request_id text pk 8–100, actor_user_id, command text, body_hash text, result jsonb, created_at)`
- Produces functions:
  - `public.work_actor_is_manager(p_user_id bigint) returns boolean` — active user with role `admin` or `operations_manager`.
  - `public.work_line_installed_qty(p_site_id bigint, p_equipment_type_id bigint) returns int` — sum of non-voided records.
  - Trigger `work_site_lines_guard` (before update): raises `WORK_QTY_BELOW_INSTALLED` when `planned_qty - cancelled_qty < installed`.
  - Trigger `work_install_records_guard` (before insert): raises `WORK_SITE_NOT_OPEN` for a non-open site, `WORK_QTY_BELOW_INSTALLED` when qty exceeds remaining.
  - Trigger `work_events_immutable` on `work_site_events` and `work_command_receipts`: refuses update/delete.

- [ ] **Step 1: Write failing SQL checks** in `supabase/tests/work_projects_foundation.sql` (synthetic users 990101 admin, 990102 operations_manager, 990103 technician; pattern from `supabase/tests/field_guide.sql`):
  - insert project + area + split type + site + line(planned 10); insert install 6 → ok; update line planned 6 → ok; planned 5 → `sqlerrm = 'WORK_QTY_BELOW_INSTALLED'`; set cancelled_qty 5 with planned 10 → raises (10−5 < 6).
  - install qty 5 more (would make 11 > 10) → `WORK_QTY_BELOW_INSTALLED`.
  - set site lifecycle `cancelled`, insert install → `WORK_SITE_NOT_OPEN`.
  - `update public.work_site_events ...` → raises; `delete from public.work_sites` as `service_role` → permission denied.
  - `select relrowsecurity from pg_class where relname like 'work\_%'` → all true.
  - `work_actor_is_manager(990102)` true, `(990103)` false.
- [ ] **Step 2: Write `run_work_projects_checks.sh`** copying the guards of `run_field_guide_checks.sh`, concatenating both migrations (second file may not exist yet: skip missing) and the test file inside `begin; … rollback;`.
- [ ] **Step 3: Run** `sh supabase/tests/run_work_projects_checks.sh` — Expected: FAIL (relation `work_projects` does not exist).
- [ ] **Step 4: Write the migration** with the tables, checks, triggers, RLS and grants above.
- [ ] **Step 5: Run** `sh supabase/tests/run_work_projects_checks.sh` — Expected: no output, exit 0.
- [ ] **Step 6: Commit** `feat(work-projects): foundation tables and invariants`.

### Task 2: Project and site write RPCs, idempotency

**Files:**
- Create: `supabase/migrations/20261231121000_work_projects_site_commands.sql`
- Modify: `supabase/tests/work_projects_foundation.sql`

**Interfaces:**
- Consumes: Task 1 tables and functions.
- Produces (all return `jsonb`, all take `p_actor_user_id bigint` first and `p_request_id text` last where they write):
  - `create_work_project(p_actor_user_id, p_name, p_customer_account_id, p_start_date, p_target_date, p_areas text[], p_request_id) → {project}` — seeds `split`/`window` types, one area per name (≥ 1 area required).
  - `add_work_areas(p_actor_user_id, p_project_id, p_names text[], p_request_id) → {areas}`
  - `add_work_sites(p_actor_user_id, p_project_id, p_sites jsonb, p_source text, p_request_id) → {created: [{id, siteCode, name}], count}` — `p_sites` is an array (1–500) of `{areaId, siteType, siteCode|null, name, address, latitude, longitude, locationPrecision, workWindow, notes, contacts:[{roleLabel,name,phoneE164,phoneDisplay}], lines:[{equipmentTypeCode, plannedQty}]}`; at least one line with qty > 0; missing code takes `next_site_code` and increments it; one `site_added` event per site; all-or-nothing.
  - Receipt rule for every write: `body_hash = md5(command || canonical args)`. Existing receipt with same hash → return stored `result`; different hash → `WORK_REQUEST_CONFLICT`.
- [ ] **Step 1: Add failing checks:** create project as 990102 returns 2 equipment types; as 990103 → `WORK_ACTOR_INVALID`; add 2 sites, one without code → codes `90001` and the given code; same request id + same body → same `created` ids and still 2 sites; same id + changed body → `WORK_REQUEST_CONFLICT`; duplicate given code → `WORK_SITE_CODE_TAKEN`; site with all lines qty 0 → `WORK_INPUT_INVALID`; add to a cancelled project → `WORK_PROJECT_NOT_ACTIVE`; 501 sites → `WORK_INPUT_INVALID`.
- [ ] **Step 2: Run** the check script — Expected: FAIL (function does not exist).
- [ ] **Step 3: Implement** the three RPCs and a private `work_receipt(p_request_id, p_actor, p_command, p_hash) returns jsonb` helper.
- [ ] **Step 4: Run** the check script — Expected: exit 0.
- [ ] **Step 5: Commit** `feat(work-projects): create project and add sites RPCs`.

### Task 3: Site edit, quantity, cancel/close/restore, project cancel, reads

**Files:**
- Modify: `supabase/migrations/20261231121000_work_projects_site_commands.sql`, `supabase/tests/work_projects_foundation.sql`

**Interfaces:**
- Produces:
  - `update_work_site(p_actor_user_id, p_site_id, p_expected_version int, p_changes jsonb, p_request_id) → {site}` — allowed keys: areaId, siteType, siteCode, name, address, latitude, longitude, locationPrecision, workWindow, notes, contacts (replaces the whole list). Stale version → `WORK_REQUEST_CONFLICT`. Event `site_edited` with only changed keys in before/after.
  - `set_work_site_line(p_actor_user_id, p_site_id, p_equipment_type_code, p_planned_qty, p_reason, p_request_id) → {line, siteVersion}` — creates the line if missing; event `qty_changed`.
  - `cancel_work_site(p_actor_user_id, p_site_id, p_reason, p_request_id) → {site, outcome: 'cancelled'|'closed'}` — no installs → lifecycle cancelled; installs → `cancelled_qty = planned − installed` per line, lifecycle closed. (Plan 3 adds plan-item withdrawal and notifications here.)
  - `restore_work_site(...) → {site}` — only from `cancelled`; `closed` → `WORK_SITE_NOT_OPEN`.
  - `cancel_work_project(p_actor_user_id, p_project_id, p_reason, p_request_id) → {project, cancelledSites, closedSites}`.
  - `complete_work_project(p_actor_user_id, p_project_id, p_request_id) → {project}` — only when every site is closed or cancelled, or every open site is installed (Plan 6 tightens this to inspected); otherwise `WORK_PROJECT_NOT_ACTIVE` with detail «مواقع غير مكتملة: n».
  - `read_work_projects(p_actor_user_id) → {projects:[{id,name,status,startDate,targetDate,siteCount,plannedUnits,installedUnits}]}`
  - `read_work_project(p_actor_user_id, p_project_id) → {project, areas, equipmentTypes, totals:{sites, openSites, plannedUnits, installedUnits}}`
  - `read_work_sites(p_actor_user_id, p_project_id) → {sites:[{id, siteCode, name, siteType, areaId, lifecycle, status, lines:[{code, plannedQty, cancelledQty, installedQty}], latitude, longitude, version}]}`
  - `read_work_site(p_actor_user_id, p_site_id) → {site, contacts, lines, events (newest first, max 200)}`
  - `public.work_site_status(p_site_id) returns text` — `cancelled`, `closed`, `installed`, `in_progress`, `new` (Plan 2 adds `ready`, Plan 3 `planned`, Plan 6 `inspected`).
- [ ] **Step 1: Add failing checks:** edit with stale version → `WORK_REQUEST_CONFLICT`; edit name → event before/after holds only `name`; set qty to installed exactly → ok; below → `WORK_QTY_BELOW_INSTALLED`; empty reason → `WORK_INPUT_INVALID`; cancel site without installs → `outcome = 'cancelled'`, restore → open; cancel site with 6 of 10 installed → `outcome = 'closed'`, `cancelled_qty = 4`, install rows still 1; restore closed → `WORK_SITE_NOT_OPEN`; cancel project → counts match and status cancelled; complete with an open not-installed site → `WORK_PROJECT_NOT_ACTIVE`, after installing all → status completed; `work_site_status` returns `in_progress` for a site with installs below planned; reads by 990103 → `WORK_ACTOR_INVALID`.
- [ ] **Step 2: Run** the check script — Expected: FAIL.
- [ ] **Step 3: Implement** the functions.
- [ ] **Step 4: Run** the check script — Expected: exit 0.
- [ ] **Step 5: Commit** `feat(work-projects): site edit, quantity, cancel and read RPCs`.

### Task 4: Worker input normalizers

**Files:**
- Create: `edge-api/src/services/workProjectsInput.js`, `edge-api/test/workProjectsInput.test.js`

**Interfaces:**
- Produces:
  - `class WorkProjectsError extends Error { constructor(code, status, detail) }`
  - `WORK_LIMITS = { sitesPerCall: 500, reason: 500, name: 200, notes: 2000, jsonBytes: 1_048_576 }`
  - `normalizePhone(text) → { e164, display } | null` — accepts `05XXXXXXXX`, `5XXXXXXXX`, `9665…`, `+9665…`, `013XXXXXXX`, Arabic-Indic digits, spaces and dashes; returns null for empty; throws `WORK_INPUT_INVALID` for garbage.
  - `normalizeSiteInput(raw, { equipmentCodes: string[] }) → site object in the RPC shape` (Task 2).
  - `normalizeCreateProject(body)`, `normalizeSiteChanges(body)`, `normalizeReasonBody(body)`, `normalizeLineBody(body)`, `requestIdFrom(request, body)` — client sends `clientRequestId` (8–100 chars `[A-Za-z0-9_-]`); missing → `WORK_INPUT_INVALID`.
- [ ] **Step 1: Write failing tests:** `normalizePhone('٠٥٠١٢٣٤٥٦٧')` → `{ e164: '+966501234567', display: '٠٥٠١٢٣٤٥٦٧' }`; `'013 849 0836'` → `'+966138490836'`; `'abc'` throws code `WORK_INPUT_INVALID`; `normalizeSiteInput` rejects unknown keys, a line code not in `equipmentCodes`, all-zero lines, only one of latitude/longitude, `siteType: 'villa'`; trims and keeps `siteCode: null` when blank; `normalizeReasonBody({ reason: '  ' })` throws; 501 sites throws.
- [ ] **Step 2: Run** `npm --prefix edge-api test -- --test-name-pattern="work projects input"` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the module (style of `fieldGuideService.js`: `onlyKeys`, control-character stripping).
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(work-projects): worker input normalizers`.

### Task 5: Worker service, adapter, routes, flag

**Files:**
- Create: `edge-api/src/services/workProjectsService.js`, `edge-api/test/workProjectsService.test.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`, `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`, `edge-api/src/services/applicationService.js`, `edge-api/wrangler.toml`

**Interfaces:**
- Consumes: Task 4 normalizers; Task 2–3 RPC names.
- Produces routes (route id → method path):
  - `workProjectsStatus` GET `/api/work-projects/status` → `{ enabled: boolean }` (never 503; requires admin/operations_manager).
  - `workProjectsList` GET `/api/work-projects`; `workProjectCreate` POST `/api/work-projects`
  - `workProjectRead` GET `/api/work-projects/:projectId`; `workProjectCancel` POST `/api/work-projects/:projectId/cancel`; `workProjectComplete` POST `/api/work-projects/:projectId/complete`
  - `workProjectAreasAdd` POST `/api/work-projects/:projectId/areas`
  - `workSitesList` GET `/api/work-projects/:projectId/sites`; `workSitesAdd` POST `/api/work-projects/:projectId/sites`
  - `workSiteImportPreview` POST `/api/work-projects/:projectId/site-imports/preview` (Task 6)
  - `workSiteRead` GET `/api/work-sites/:siteId`; `workSiteUpdate` PATCH `/api/work-sites/:siteId`
  - `workSiteLineSet` POST `/api/work-sites/:siteId/lines`; `workSiteCancel` POST `/api/work-sites/:siteId/cancel`; `workSiteRestore` POST `/api/work-sites/:siteId/restore`
  - ids match `^[1-9]\d{0,17}$`.
- Produces `createWorkProjectsService({ getDatabase, requireRoles, json })` with one handler per route; each handler's name equals its route id.
- Adapter `workProjects` store methods named after the RPCs in camelCase (`createWorkProject`, `addWorkSites`, …), passing `p_*` params.
- Status mapping from `WORK_*` codes per Global Constraints; unknown errors log `{requestId, error}` (≤ 300 chars) and return `WORK_UNAVAILABLE`.
- `wrangler.toml`: `WORK_PROJECTS_HTTP_ENABLED = "false"` in default vars and in `[env.staging.vars]`.
- [ ] **Step 1: Write failing tests** (harness like `fieldGuideService.test.js`): every path matches its id and `/api/work-projects/0` → `notFound`; flag off → 503 `WORK_DISABLED` except status route → `{enabled:false}`; technician → 403; non-JSON → 415; body > 1 MiB → 413; `WORK_QTY_BELOW_INSTALLED` from store → 409 with that code; add sites passes `clientRequestId` as `requestId`; create returns 201, repeat returns what the store returns with 201.
- [ ] **Step 2: Run** `npm --prefix edge-api test -- --test-name-pattern="work projects"` — Expected: FAIL.
- [ ] **Step 3: Implement** service, adapter block, routes, handlers, `applicationService` wiring, wrangler vars.
- [ ] **Step 4: Run** `npm --prefix edge-api test && npm --prefix edge-api run lint && npm --prefix edge-api run staging:gate` — Expected: all pass.
- [ ] **Step 5: Commit** `feat(work-projects): worker routes behind WORK_PROJECTS_HTTP_ENABLED`.

### Task 6: Excel and local-export import preview

**Files:**
- Create: `edge-api/src/services/workSiteImport.js`, `edge-api/test/workSiteImport.test.js`
- Modify: `edge-api/src/services/projectSiteImportParser.js` (export `readSingleSheetRows(arrayBuffer) → { headers: string[], rows: unknown[][] }`, using the existing size, single-sheet and 5000-row checks), `edge-api/src/services/workProjectsService.js`

**Interfaces:**
- Consumes: `readSingleSheetRows`, `normalizeSiteInput`, `normalizePhone`.
- Produces `previewWorkSiteImport({ headers, rows, areas: [{id,name}], equipmentCodes, existingSites: [{id, siteCode, normalizedName, areaId, latitude, longitude}] }) → { rows: [{ rowNumber, site|null, errors: string[], warnings: string[], duplicateOf: { kind: 'code'|'name_area'|'distance'|'in_file', siteId|null, rowNumber|null } | null }], totals: { rows, valid, withErrors, duplicates, units: {split, window} }, format: 'local_export'|'excel' }`
  - Headers: local export columns exactly (`school_code, school_name, area_name, window_units, split_units, address, latitude, longitude, contact_name, contact_phone, notes`) → `format: 'local_export'`; otherwise Arabic/English aliases from `PROJECT_SITE_HEADER_ALIASES` plus `site_type`/«نوع الموقع» (default `school`).
  - Unknown area name → error «المنطقة غير موجودة في المشروع». Coordinates outside Saudi bounds → warning. Distance < 150 m (Haversine) to an existing open site → warning + `duplicateOf.kind = 'distance'`. Code match → error. Same normalized name + area → warning.
  - Name normalization: trim, collapse spaces, unify أ/إ/آ→ا, ة→ه, ى→ي, remove tatweel.
- Route `workSiteImportPreview` accepts `multipart/form-data` with one `file`; returns the preview; saves nothing. The UI commits chosen rows through `workSitesAdd` with `source: 'excel'|'local_export'`.
- [ ] **Step 1: Write failing tests:** a local-export header row with `split_units: '٤'` gives `site.lines` split 4; a blank row is skipped and row numbers stay true to the sheet (header = 1); two rows with the same code → second `duplicateOf.kind = 'in_file'`; area «القطيف» vs existing «القطيف » matches; point 100 m from an existing site → warning `distance`; latitude 45 → warning, not error; unknown area → error; totals add up.
- [ ] **Step 2: Run** `npm --prefix edge-api test -- --test-name-pattern="work site import"` — Expected: FAIL.
- [ ] **Step 3: Implement** module, parser export, route handler (reads `read_work_sites` for `existingSites`).
- [ ] **Step 4: Run** `npm --prefix edge-api test` — Expected: PASS (old parser tests too).
- [ ] **Step 5: Commit** `feat(work-projects): site import preview for Excel and local export`.

### Task 7: Frontend API client

**Files:**
- Create: `frontend/src/services/workProjectsApi.js`, `frontend/src/services/workProjectsApi.test.js`

**Interfaces:**
- Produces `createWorkProjectsApi(client = apiClient)` with: `status()`, `list()`, `create(body)`, `read(projectId)`, `cancel(projectId, reason)`, `complete(projectId)`, `addAreas(projectId, names)`, `listSites(projectId)`, `addSites(projectId, sites, source)`, `previewImport(projectId, file)`, `readSite(siteId)`, `updateSite(siteId, expectedVersion, changes)`, `setLine(siteId, equipmentTypeCode, plannedQty, reason)`, `cancelSite(siteId, reason)`, `restoreSite(siteId, reason)`. Every write adds `clientRequestId` from `newRequestId()` (crypto.randomUUID) unless passed, so a retry of the same call object reuses it.
- `workProjectsErrorMessage(error) → string` Arabic text for each `WORK_*` code (e.g. `WORK_QTY_BELOW_INSTALLED` → «لا يمكن أن تقل الكمية عن المركّب فعلاً»; `WORK_REQUEST_CONFLICT` → «عدّل شخص آخر هذا الموقع، حدّث الصفحة»).
- `SITE_STATUS_LABELS` = { new: 'جديد', in_progress: 'قيد التنفيذ', installed: 'مركّب', cancelled: 'ملغى', closed: 'مغلق' }.
- `validateSiteDraft(draft, equipmentCodes) → [{field, message}]` mirroring Task 4.
- [ ] **Step 1: Write failing tests:** each method hits the right path/method; writes carry `clientRequestId`; error message mapping; `validateSiteDraft` flags missing name, no qty, bad phone.
- [ ] **Step 2: Run** `npm --prefix frontend run test:ci -- workProjectsApi` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(work-projects): frontend api client`.

### Task 8: Projects list, create form, project shell and navigation

**Files:**
- Create: `frontend/src/pages/workProjects/WorkProjectsList.jsx`, `WorkProjectCreate.jsx`, `WorkProjectShell.jsx`, `workProjects.css`, tests `*.test.jsx`
- Modify: `frontend/src/App.js`, `frontend/src/utils/workspaceNavigation.js` (+ its test)

**Interfaces:**
- Routes for `admin` and `operations_manager` (base `/admin` or `/operations-manager`): `${base}/work-projects`, `${base}/work-projects/new`, `${base}/work-projects/:projectId/*` (shell with nested `sites`, `sites/:siteId`; other sidebar entries of the mockup render «قريباً» until their plan ships).
- Nav item «المشاريع الميدانية» shown only when `status().enabled` is true (fetched once per session; failure → hidden).
- Create form fields: name, customer (optional select from existing customer accounts read), start date, target date, areas (one per line). No unit counts.
- Shell: sidebar of the mockup (screen 1) with project name; header with dates and day N of M.
- [ ] **Step 1: Write failing tests:** list renders projects with planned/installed; create submits trimmed areas and navigates to the new project; target before start shows an error; nav hides the item when status is `{enabled:false}` and shows it when true.
- [ ] **Step 2: Run** `npm --prefix frontend run test:ci -- workProjects workspaceNavigation` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(work-projects): projects list, create form and shell`.

### Task 9: Sites page, site form and import

**Files:**
- Create: `frontend/src/pages/workProjects/WorkSitesPage.jsx`, `WorkSiteForm.jsx`, `WorkSiteImport.jsx`, tests

**Interfaces:**
- Sites page: table with code, name, type, area, lines (planned/installed per type), status pill; filters by area, type, status, text; buttons «إضافة موقع» (form) and «رفع ملف» (import).
- Form (add and edit): fields of §6 `work_sites`, contacts list (add/remove rows), lines per equipment type; edit sends `expectedVersion`; quantity changes in edit go through `setLine` with a required reason dialog.
- Import: choose file → preview table with row number, name, area, quantities, errors (red), warnings (yellow), duplicate note; rows with errors cannot be ticked; ticked rows sent in chunks of 500 with one `clientRequestId` per chunk; summary after commit.
- [ ] **Step 1: Write failing tests:** form blocks save with no quantity; edit with a changed quantity opens the reason dialog and calls `setLine`; a `WORK_REQUEST_CONFLICT` shows the conflict message and keeps the user's input; import marks error rows untickable and sends only ticked rows; 1200 ticked rows → 3 calls.
- [ ] **Step 2: Run** `npm --prefix frontend run test:ci -- WorkSite` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(work-projects): sites page, form and import`.

### Task 10: Site page, cancel/close/restore, docs, Staging check

**Files:**
- Create: `frontend/src/pages/workProjects/WorkSitePage.jsx` (+ test)
- Modify: `API.md`, `DATABASE.md`, `edge-api/wrangler.toml` (Staging section only, at Step 6)

**Interfaces:**
- Site page (mockup screen 3, parts available now): header with name, status, code, area; equipment table (planned / installed; delivered and inspected columns show «—» until Plans 2 and 6); contacts with `tel:` links; map block linking `https://www.google.com/maps?q=<lat>,<lng>` when coordinates exist, precision label; history list from `events`; buttons «تعديل», «إلغاء الموقع» (dialog explains: no installs → cancel; installs → close with installed quantity), «استرجاع» for cancelled sites.
- [ ] **Step 1: Write failing tests:** `tel:+966501234567` link rendered; map link only with coordinates; cancel dialog requires a reason and shows the server `outcome`; restore hidden for `closed`.
- [ ] **Step 2: Run** `npm --prefix frontend run test:ci -- WorkSitePage` — Expected: FAIL.
- [ ] **Step 3: Implement**, then document routes in `API.md` and tables/RPCs in `DATABASE.md`.
- [ ] **Step 4: Run the full verification** — Expected: all pass:
  `npm --prefix edge-api test && npm --prefix edge-api run lint && npm --prefix edge-api run staging:gate && npm --prefix edge-api run staging:dry-run && npm --prefix frontend run test:ci && npm --prefix frontend run worker:test && npm --prefix frontend run lint && npm --prefix frontend run build && npm --prefix frontend run staging:gate && npm --prefix frontend run staging:build:verify && sh supabase/tests/run_work_projects_checks.sh`
- [ ] **Step 5: Commit** `feat(work-projects): site page and docs`; open the PR.
- [ ] **Step 6: Staging (after PR is green and merged, via the normal gate):** apply both migrations to Staging (`vujcasxqmzltfmstijwu` only; stop if any command resolves to `ebpdlfweiojtqwrragzc`), run Supabase security and performance advisors, set `WORK_PROJECTS_HTTP_ENABLED = "true"` in `[env.staging.vars]` only, deploy through `npm run ops:staging-gate:remote`, then in a browser on `staging.trkeebpro.app` as an operations manager: create a project, add one site by form, import a 3-row local-export file, change a quantity with reason, cancel and restore a site. Record results in the PR.
