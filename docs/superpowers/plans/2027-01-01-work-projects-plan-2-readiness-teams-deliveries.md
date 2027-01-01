# Work Projects, Plan 2 of 6: Readiness, deliveries and teams Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The operations manager can track every site's readiness (Tarkeeb Pro's eight conditions, a per-project mandatory set, an override with a reason), record AC deliveries per site and type, and set up the project's technician-manager teams with their daily capacity, behind `WORK_PROJECTS_HTTP_ENABLED`.

**Architecture:** As in Plan 1: new `work_*` tables and `security definer` RPCs hold every rule; `workProjectsService.js` checks flag, role and request shape; the frontend adds a readiness panel and deliveries to the site page, a readiness column and bulk action to the sites page, and three project tabs (التوريد، الفرق، الإعدادات). Two conditions are derived, never typed: `ac_delivered` from deliveries, `no_blocking_issue` (always `ok` until Plan 5 adds blockers).

**Tech Stack:** Supabase Postgres (plpgsql), Cloudflare Worker (JS, `node:test`), CRA React 18 (Jest + RTL), Playwright (Staging E2E).

**Spec:** `docs/superpowers/specs/2026-12-31-installation-projects-module-design.md` §6 (teams), §8, §12.2, §12.3, §13.1, §13.5. Plan 1: `docs/superpowers/plans/2026-12-31-work-projects-plan-1-foundation.md` (its Global Constraints still bind). Mockups: `/home/bob/rentit-projects-design/mockups-v1.html` screen 3 (readiness line, «المورَّد» column) and screen 1 (nav).

## Global Constraints

- Plan 1's Global Constraints apply unchanged (Staging only, `work_` prefix, RLS + service_role-only grants, no `delete` grant, RPC pattern, receipts, codes and statuses, reason 1–500 chars, Arabic RTL, Asia/Riyadh, commit trailer).
- No Production action of any kind. `WORK_PROJECTS_HTTP_ENABLED` stays `"false"` in `[vars]` and `"true"` in `[env.staging.vars]`.
- Migrations: `supabase/migrations/20270101120000_work_projects_readiness_teams_deliveries.sql` (tables, guards, grants) and `supabase/migrations/20270101121000_work_projects_readiness_commands.sql` (RPCs). Add both to `supabase/tests/run_work_projects_checks.sh`; checks go in a new `supabase/tests/work_projects_plan2.sql`, run after `work_projects_foundation.sql` in the same rolled-back transaction.
- Readiness condition keys (this order everywhere) and Arabic labels:
  `access_confirmed` «الدخول مؤكد», `install_date_agreed` «الموعد متفق عليه», `ac_delivered` «التوريد كامل», `qty_available` «الكمية المطلوبة متوفرة», `location_understood` «مكان التركيب واضح», `removal_permitted` «إذن فك القديم», `materials_available` «المواد متوفرة», `no_blocking_issue` «لا يوجد عائق».
- Manual keys (stored in `work_site_readiness`): the six other than `ac_delivered` and `no_blocking_issue`. Derived keys are never stored; writing one → `WORK_INPUT_INVALID`.
- States: `not_checked` «لم يُفحص», `ok` «متحقق», `missing` «ناقص», `n_a` «لا ينطبق».
- Default mandatory set for a new and for every existing project: `access_confirmed, install_date_agreed, ac_delivered, qty_available, no_blocking_issue` (Tarkeeb Pro default).
- Readiness result of a site: `ready` = every mandatory condition is `ok` or `n_a`, or an override exists; `blocked` = some mandatory condition is `missing` and no override exists; `missing[]` and `unchecked[]` list mandatory keys in each state. `not_checked` never blocks (§12.2).
- `ac_delivered` derivation: no non-cancelled delivery on the site → `not_checked`; else `ok` when for every line `delivered_qty ≥ planned_qty − cancelled_qty`, otherwise `missing`. `delivered_qty` = sum of `received_qty` of deliveries in `delivered` or `partial`.
- Site status order becomes: lifecycle (`cancelled`/`closed`) → `installed` → `in_progress` → `ready` (readiness `ready`) → `new`. Label `ready` «جاهز».
- Override: admin or operations manager only; reason 1–500 chars; stays until cleared; shown on the site page and the sites list as «تجاوز: <reason>».
- Delivery statuses and labels: `scheduled` «مجدول», `in_transit` «في الطريق», `delivered` «تم التوريد», `partial` «توريد جزئي», `problem` «مشكلة», `cancelled` «ملغى». Allowed moves: from `scheduled`, `in_transit` or `problem` to any other status; from `delivered` or `partial` only to `cancelled`; `cancelled` is final. Any other move → `WORK_DELIVERY_STATUS_INVALID` (409).
- Delivery rules: `qty` 1–10000; `delivered` needs `received_qty = qty` and `delivered_at`; `partial` needs `1 ≤ received_qty < qty` and `delivered_at`; `problem` and `cancelled` need a reason; other statuses keep `received_qty` and `delivered_at` null. Text limits: vehicle 60, driver 120, reference number 60, receiving person 120, note 1000. A delivery over the still-undelivered need is allowed and returns `warnings: ["over_need"]`.
- Team: one per (project, technician manager); manager = `technicians` row with `team_role = 'manager'`, `manager_technician_id is null`, `status <> 'inactive'`, and an active `users` row. Members are read live (`manager_technician_id = manager.id`, `status <> 'inactive'`), never copied. Capacity override per equipment type 1–100 units/day; effective capacity = override else the type's `default_daily_capacity`. Deactivating needs a reason; reactivating does not. Adding a manager already in the project → `WORK_TEAM_EXISTS` (409).
- Technician managers may set readiness (manual keys only, no override) on open sites of a project where they have an active team (§8, §12.2). They get no other Plan 2 route; their screens come in Plan 4. Any other technician → `WORK_ACTOR_INVALID`.
- Project settings (mandatory set, default capacity per type 1–100) need the project's `expectedVersion`; stale → `WORK_REQUEST_CONFLICT`. Teams and deliveries carry their own `version` and need `expectedVersion` on change. Readiness writes are per condition, last writer wins, no version.
- New history actions (`work_site_events.action`): site-level `readiness_set`, `readiness_override_set`, `readiness_override_cleared`, `delivery_added`, `delivery_updated`; project-level (`site_id` null) `settings_changed`, `team_added`, `team_updated`, `team_deactivated`, `team_reactivated`.
- Bulk readiness: 1–500 site ids of one project per call, 1–6 conditions.
- Writes on a non-active project → `WORK_PROJECT_NOT_ACTIVE`; readiness or delivery writes on a non-open site → `WORK_SITE_NOT_OPEN`.

## Review Focus

1. A project whose mandatory set omits `ac_delivered` must show a site as `ready` with no deliveries at all; adding `ac_delivered` back turns it to not ready (`not_checked`, not blocked) without touching the site (Task 2).
2. A delivery moved to `cancelled` after `delivered` must drop out of `delivered_qty` and flip `ac_delivered` back, and the history must keep both moves (Task 3).
3. A technician manager whose team in the project is deactivated, or whose technician row becomes a member, must be refused readiness writes on the next call (Task 2).
4. Bulk readiness over sites where one is cancelled or from another project must fail as a whole and change nothing (Task 2).
5. Two operations managers editing the same team or delivery: the second save with a stale `expectedVersion` fails `WORK_REQUEST_CONFLICT`, and the UI says so in Arabic (Tasks 3, 5, 7).

---

## File Structure

- `supabase/migrations/20270101120000_work_projects_readiness_teams_deliveries.sql` — new columns and tables, guards, indexes, grants.
- `supabase/migrations/20270101121000_work_projects_readiness_commands.sql` — readiness, settings, team and delivery RPCs; replaces `work_site_status`, `work_site_lines_json`, `read_work_project`, `read_work_sites`, `read_work_site`.
- `supabase/tests/work_projects_plan2.sql`; `supabase/tests/run_work_projects_checks.sh` (modify).
- `edge-api/src/services/workProjectsInput.js`, `workProjectsService.js`, `edge-api/src/db/supabaseAdapter.js`, `routeMatcher.js`, `routeHandlers.js`, `applicationService.js` (modify); tests in `edge-api/test/workProjectsInput.test.js`, `workProjectsService.test.js`.
- `frontend/src/services/workProjectsApi.js` (+ test) — methods, labels, error messages.
- `frontend/src/pages/workProjects/WorkSiteReadiness.jsx`, `WorkDeliveries.jsx` (list + row actions + add form, used by the site page and the tab), `WorkDeliveriesPage.jsx`, `WorkTeamsPage.jsx`, `WorkProjectSettings.jsx` (+ tests); modify `WorkSitePage.jsx`, `WorkSitesPage.jsx`, `WorkProjectShell.jsx`, `labels.js`, `workProjects.css`.
- `tests/staging-work-projects.spec.js` (extend); `API.md`, `DATABASE.md`.

---

### Task 1: Schema for readiness, teams and deliveries

**Files:**
- Create: `supabase/migrations/20270101120000_work_projects_readiness_teams_deliveries.sql`, `supabase/tests/work_projects_plan2.sql`
- Modify: `supabase/tests/run_work_projects_checks.sh`

**Interfaces:**
- Produces:
  - `work_projects.readiness_mandatory text[] not null default '{access_confirmed,install_date_agreed,ac_delivered,qty_available,no_blocking_issue}'`, check: every element in the eight keys, no duplicates.
  - `work_sites.readiness_override_reason text (1–500)`, `readiness_override_by bigint fk users`, `readiness_override_at timestamptz`; check all three null or all three set.
  - `work_site_readiness.condition_key` check in the six manual keys.
  - `work_project_teams(id identity pk, project_id fk, manager_technician_id bigint fk technicians, active boolean default true, version int default 1, created_by fk users, created_at, deactivated_at, deactivated_by, deactivate_reason, unique(project_id, manager_technician_id), unique(id, project_id))`, index on `manager_technician_id`.
  - `work_team_capacities(team_id fk, equipment_type_id fk, daily_capacity int 1–100, primary key(team_id, equipment_type_id))`; trigger `work_team_capacities_project_guard` raises `WORK_INPUT_INVALID` when the type's project differs from the team's.
  - `work_deliveries(id identity pk, project_id fk, site_id, equipment_type_id, qty int 1–10000, received_qty int null, planned_date date, delivered_at timestamptz, status text default 'scheduled', vehicle, driver, reference_number, receiving_person, note, status_reason, version int default 1, created_by, created_at, updated_by, updated_at)` with composite FKs `(site_id, project_id)` and `(equipment_type_id, project_id)` as `work_install_records` has; table checks for the per-status rules and text limits in Global Constraints; indexes `(site_id)` and `(project_id, status)`.
  - Grants: select/insert/update to `service_role` on the three new tables; update on `work_team_capacities` too (override change); no delete; RLS on.
- [ ] **Step 1: Write failing checks** in `work_projects_plan2.sql` (reuse the synthetic users and the project/site created by `work_projects_foundation.sql`, or create fresh ones in a `do` block): a new project's `readiness_mandatory` equals the default; a mandatory element `'foo'` → check violation; readiness row with key `ac_delivered` → check violation; override with reason but null `readiness_override_by` → check violation; delivery `delivered` with `received_qty <> qty` → check violation; `partial` with `received_qty = qty` → check violation; delivery whose equipment type belongs to another project → FK violation; capacity 0 → check violation; capacity row for a type of another project → `WORK_INPUT_INVALID`; duplicate (project, manager) team → unique violation; `delete from public.work_deliveries` as service_role → permission denied; RLS true on all three tables.
- [ ] **Step 2: Add both new migrations to the runner** (missing files skipped as today) and the new checks file after `work_projects_foundation.sql`. Run `sh supabase/tests/run_work_projects_checks.sh` — Expected: FAIL (column `readiness_mandatory` does not exist).
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run** the runner — Expected: exit 0, no output.
- [ ] **Step 5: Commit** `feat(work-projects): readiness, team and delivery tables`.

### Task 2: Readiness and project settings RPCs

**Files:**
- Create: `supabase/migrations/20270101121000_work_projects_readiness_commands.sql`
- Modify: `supabase/tests/work_projects_plan2.sql`

**Interfaces:**
- Consumes: Task 1; Plan 1 helpers `work_actor_is_manager`, `work_receipt`, `work_lock_site`, `work_project_json`, `work_site_json`.
- Produces:
  - `work_actor_team_manager(p_user_id bigint, p_project_id bigint) returns bigint` — the technician id when the user is an active technician manager (Global Constraints) with an active team in the project, else null.
  - `work_line_delivered_qty(p_site_id, p_equipment_type_id) returns int`.
  - `work_site_readiness_json(p_site_id) returns jsonb` → `{conditions:[{key, state, source:'manual'|'derived', mandatory, note, setAt, setByName}], ready, blocked, missing:[], unchecked:[], override:{reason, byName, at}|null}`, conditions in Global Constraints order.
  - `work_site_status(p_site_id)` replaced: adds `ready`.
  - `work_site_lines_json` replaced: each line adds `deliveredQty`.
  - `set_work_site_readiness(p_actor_user_id, p_project_id, p_site_ids bigint[], p_conditions jsonb, p_note text, p_request_id) → {sites:[{id, readiness, status}]}` — `p_conditions` is `{key: state}` with 1–6 manual keys; note ≤ 500 (applies to every changed condition); every site must belong to `p_project_id` (else `WORK_INPUT_INVALID`), the project must be active and every site open, else the whole call fails; actor is a manager or `work_actor_team_manager(actor, project) is not null`; one `readiness_set` event per site with only the changed keys in before/after; unchanged keys write nothing.
  - `set_work_site_readiness_override(p_actor_user_id, p_site_id, p_reason text|null, p_request_id) → {site, readiness}` — reason sets, null clears (clearing when none → `WORK_INPUT_INVALID`); managers only; events `readiness_override_set` / `readiness_override_cleared`.
  - `update_work_project_settings(p_actor_user_id, p_project_id, p_expected_version, p_mandatory text[]|null, p_capacities jsonb|null, p_request_id) → {project, equipmentTypes}` — null means unchanged, both null → `WORK_INPUT_INVALID`; `p_capacities` `{code: 1–100}` for codes of this project; bumps project version; event `settings_changed`.
  - `read_work_project` adds `project.readinessMandatory`; `read_work_sites` adds per site `readiness: {ready, blocked, missing, unchecked, override: boolean}`; `read_work_site` adds `readiness` (full json).
- [ ] **Step 1: Add failing checks:** manager sets `access_confirmed=ok` on two sites → two events, each with only that key; repeating the same value with a new request id → no new event; derived key in `p_conditions` → `WORK_INPUT_INVALID`; one cancelled site in the list → `WORK_SITE_NOT_OPEN` and the other site unchanged; sites from two projects → `WORK_INPUT_INVALID`; technician manager (synthetic user 990104 with a manager `technicians` row) without a team → `WORK_ACTOR_INVALID`, with an active team → ok, after the team is deactivated → `WORK_ACTOR_INVALID`, after his row becomes `team_role='member'` → `WORK_ACTOR_INVALID`; technician manager override → `WORK_ACTOR_INVALID`; fresh site: `ready=false, blocked=false`, `unchecked` holds the five defaults, status `new`; all manual mandatory ok and mandatory set without `ac_delivered` → `ready=true`, status `ready`; `missing` on a mandatory key → `blocked=true`; override → `ready=true, blocked=false`, status `ready`; clear → blocked again; settings with stale version → `WORK_REQUEST_CONFLICT`; capacity 0 → `WORK_INPUT_INVALID`; settings on a cancelled project → `WORK_PROJECT_NOT_ACTIVE`; `no_blocking_issue` is `ok` with `source='derived'`.
- [ ] **Step 2: Run** the runner — Expected: FAIL (function does not exist).
- [ ] **Step 3: Implement** the functions; grant execute on the commands and reads to `service_role` only, as Plan 1's final `do` block does (replaced functions keep their grants only if recreated with `create or replace`; re-run the revoke/grant block for every name).
- [ ] **Step 4: Run** the runner — Expected: exit 0.
- [ ] **Step 5: Commit** `feat(work-projects): readiness, override and project settings RPCs`.

### Task 3: Team and delivery RPCs

**Files:**
- Modify: `supabase/migrations/20270101121000_work_projects_readiness_commands.sql`, `supabase/tests/work_projects_plan2.sql`

**Interfaces:**
- Produces (managers only, all writes with receipts):
  - `add_work_team(p_actor_user_id, p_project_id, p_manager_technician_id, p_capacities jsonb|null, p_request_id) → {team}`; invalid manager → `WORK_INPUT_INVALID`; existing pair (active or not) → `WORK_TEAM_EXISTS`.
  - `update_work_team(p_actor_user_id, p_team_id, p_expected_version, p_capacities jsonb, p_request_id) → {team}` — `{code: 1–100 | null}`, null removes the override.
  - `set_work_team_active(p_actor_user_id, p_team_id, p_expected_version, p_active boolean, p_reason text|null, p_request_id) → {team}` — deactivate needs reason; same state → `WORK_INPUT_INVALID`.
  - `read_work_teams(p_actor_user_id, p_project_id) → {teams:[{id, managerTechnicianId, managerName, managerPhone, active, version, deactivateReason, capacities:[{code, labelAr, dailyCapacity, isOverride}], members:[{id, name}], otherProjects:[{id, name}]}]}` — `otherProjects` = active projects where the same manager has an active team (§12.3 view).
  - `read_work_team_candidates(p_actor_user_id, p_project_id) → {managers:[{technicianId, name, zone, memberCount, inProject}]}` ordered by name.
  - `add_work_delivery(p_actor_user_id, p_site_id, p_delivery jsonb, p_request_id) → {delivery, warnings}` — keys `equipmentTypeCode, qty, plannedDate, status, receivedQty, deliveredAt, vehicle, driver, referenceNumber, receivingPerson, note, reason`; status default `scheduled`; event `delivery_added`.
  - `update_work_delivery(p_actor_user_id, p_delivery_id, p_expected_version, p_changes jsonb, p_request_id) → {delivery, warnings}` — same keys except `equipmentTypeCode`; `qty` only while not `delivered`/`partial`; transitions per Global Constraints; event `delivery_updated` with changed keys only; site must be open.
  - `read_work_deliveries(p_actor_user_id, p_project_id, p_status text|null) → {deliveries:[{id, siteId, siteCode, siteName, code, labelAr, qty, receivedQty, plannedDate, deliveredAt, status, vehicle, driver, referenceNumber, receivingPerson, note, statusReason, version, updatedAt}], counts:{<status>: n}}` — newest `planned_date` first (nulls first), at most 2000.
  - `read_work_site` adds `deliveries` (same shape, this site only).
- [ ] **Step 1: Add failing checks:** add team for a member technician → `WORK_INPUT_INVALID`; add twice → `WORK_TEAM_EXISTS`; capacity override 5 for split → read shows `dailyCapacity 5, isOverride true`, window shows 7 default; null removes it; deactivate without reason → `WORK_INPUT_INVALID`; stale version → `WORK_REQUEST_CONFLICT`; `otherProjects` lists a second active project with the same manager; delivery 12 split `delivered` on a 12-split site with mandatory `ac_delivered` → readiness key `ok`; partial 6 of 12 → `missing`; `delivered` → `cancelled` with reason → delivered qty drops, key back to `not_checked` when it was the only delivery; `cancelled` → `scheduled` → `WORK_DELIVERY_STATUS_INVALID`; `delivered` → `in_transit` → `WORK_DELIVERY_STATUS_INVALID`; qty change on a delivered row → `WORK_INPUT_INVALID`; delivery of 20 on a 12 need → `warnings = ["over_need"]`; delivery on a cancelled site → `WORK_SITE_NOT_OPEN`; history holds `delivery_added` and two `delivery_updated` events; technician callers of every function → `WORK_ACTOR_INVALID`.
- [ ] **Step 2: Run** the runner — Expected: FAIL.
- [ ] **Step 3: Implement** the functions and their grants.
- [ ] **Step 4: Run** the runner — Expected: exit 0.
- [ ] **Step 5: Commit** `feat(work-projects): team and delivery RPCs`.

### Task 4: Worker routes

**Files:**
- Modify: `edge-api/src/services/workProjectsInput.js`, `edge-api/src/services/workProjectsService.js`, `edge-api/src/db/supabaseAdapter.js`, `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`, `edge-api/src/services/applicationService.js`, `edge-api/test/workProjectsInput.test.js`, `edge-api/test/workProjectsService.test.js`

**Interfaces:**
- Consumes: Task 2–3 RPC names and arguments.
- Produces routes (ids `^[1-9]\d{0,17}$`):
  - `workSitesReadinessSet` POST `/api/work-projects/:projectId/readiness` `{siteIds, conditions, note?, clientRequestId}` — the one route open to role `technician` as well (the RPC decides); the service passes `projectId` through as `p_project_id`.
  - `workSiteReadinessOverride` POST `/api/work-sites/:siteId/readiness-override` `{reason: string|null, clientRequestId}`
  - `workProjectSettingsUpdate` PATCH `/api/work-projects/:projectId/settings` `{expectedVersion, readinessMandatory?, capacities?, clientRequestId}`
  - `workTeamsList` GET `/api/work-projects/:projectId/teams`; `workTeamCandidates` GET `/api/work-projects/:projectId/team-candidates`; `workTeamAdd` POST `/api/work-projects/:projectId/teams` `{managerTechnicianId, capacities?, clientRequestId}`
  - `workTeamUpdate` PATCH `/api/work-teams/:teamId` `{expectedVersion, capacities, clientRequestId}`; `workTeamActive` POST `/api/work-teams/:teamId/active` `{expectedVersion, active, reason?, clientRequestId}`
  - `workDeliveriesList` GET `/api/work-projects/:projectId/deliveries?status=` (status one of the six or absent, else 400); `workDeliveryAdd` POST `/api/work-sites/:siteId/deliveries`; `workDeliveryUpdate` PATCH `/api/work-deliveries/:deliveryId` `{expectedVersion, changes, clientRequestId}`
  - Status mapping adds `WORK_TEAM_EXISTS` 409 and `WORK_DELIVERY_STATUS_INVALID` 409.
- Produces normalizers in `workProjectsInput.js`: `normalizeReadinessBody`, `normalizeOverrideBody`, `normalizeSettingsBody`, `normalizeTeamBody`, `normalizeTeamActiveBody`, `normalizeDeliveryInput(raw, { equipmentCodes, partial })`, exported constants `READINESS_KEYS`, `MANUAL_READINESS_KEYS`, `READINESS_STATES`, `DELIVERY_STATUSES` with the Global Constraints values. Dates `YYYY-MM-DD`; `deliveredAt` ISO instant; unknown keys refused; Arabic-Indic digits accepted in numbers.
- [ ] **Step 1: Write failing tests:** every new path matches its id; technician role reaches the readiness route's store call but gets 403 on every other new route; `conditions: {ac_delivered: 'ok'}` → 400; 501 site ids → 400; settings without `expectedVersion` → 400; capacity `'٥'` → 5; capacity 101 → 400; deliveries `?status=lost` → 400; delivery `status: 'delivered'` without `receivedQty` passes the normalizer (the RPC decides) but `qty: 0` → 400; store error `WORK_TEAM_EXISTS` → 409 with that code; `WORK_DELIVERY_STATUS_INVALID` → 409.
- [ ] **Step 2: Run** `npm --prefix edge-api test -- --test-name-pattern="work projects"` — Expected: FAIL.
- [ ] **Step 3: Implement** normalizers, service handlers, adapter methods (camelCase RPC names), routes and handler wiring.
- [ ] **Step 4: Run** `npm --prefix edge-api test && npm --prefix edge-api run lint && npm --prefix edge-api run staging:gate && npm --prefix edge-api run staging:dry-run` — Expected: pass, except the two known ZATCA BR-KSA-98 date failures in the full test run (note them in the report).
- [ ] **Step 5: Commit** `feat(work-projects): readiness, team and delivery routes`.

### Task 5: Site page readiness and deliveries

**Files:**
- Create: `frontend/src/pages/workProjects/WorkSiteReadiness.jsx`, `WorkDeliveries.jsx` (+ `.test.jsx` each)
- Modify: `frontend/src/services/workProjectsApi.js` (+ test), `frontend/src/pages/workProjects/WorkSitePage.jsx` (+ test), `labels.js`, `workProjects.css`

**Interfaces:**
- Produces in `workProjectsApi.js`: methods `setReadiness(projectId, siteIds, conditions, note, options)`, `setReadinessOverride(siteId, reason, options)`, `updateSettings(projectId, body, options)`, `listTeams(projectId)`, `teamCandidates(projectId)`, `addTeam(projectId, body, options)`, `updateTeam(teamId, body, options)`, `setTeamActive(teamId, body, options)`, `listDeliveries(projectId, status)`, `addDelivery(siteId, body, options)`, `updateDelivery(deliveryId, body, options)`; `SITE_STATUS_LABELS.ready = 'جاهز'`; `READINESS_LABELS`, `READINESS_STATE_LABELS`, `DELIVERY_STATUS_LABELS` (Global Constraints text); messages `WORK_TEAM_EXISTS` «مدير الفنيين مضاف لهذا المشروع من قبل.», `WORK_DELIVERY_STATUS_INVALID` «لا يمكن نقل التوريد إلى هذه الحالة.».
- `<WorkSiteReadiness projectId site readiness canOverride onChanged />`: one row per condition: label, state chip, «إلزامي» mark when mandatory; manual rows have three buttons (متحقق / ناقص / لا ينطبق) that call `setReadiness` for this site; derived rows show «يُحسب من التوريد» or «يُحسب من العوائق» and no buttons; a summary line «جاهز» / «ينقصه: <labels>» / «لم يُفحص: <labels>»; override button «تجاوز بسبب» with the reason dialog pattern of `WorkSitePage.jsx`, and «إلغاء التجاوز» when set.
- `<WorkDeliveries deliveries equipmentTypes siteId? onChanged />`: table (النوع، الكمية، المستلم، التاريخ المخطط، الحالة، المركبة/السائق، المرجع) with a row action menu showing only the allowed next statuses; choosing `delivered` asks nothing more (received = qty, deliveredAt = now), `partial` asks received qty, `problem`/`cancelled` ask a reason; with `siteId`, an «إضافة توريد» form (type, qty, planned date, vehicle, driver, reference, receiving person, note). Shows `over_need` as «الكمية أكبر من المتبقي للتوريد» (notice, not error). A 409 `WORK_REQUEST_CONFLICT` shows the Arabic message and reloads.
- `WorkSitePage.jsx`: lines table gains «المورَّد» column from `deliveredQty` (replaces the «—»), readiness panel under the lines, deliveries section under it; both call the page's reload after a write.
- [ ] **Step 1: Write failing tests:** readiness panel renders eight rows in order with Arabic labels; clicking «ناقص» on «إذن فك القديم» calls `setReadiness(projectId, [siteId], {removal_permitted: 'missing'}, '', …)`; derived rows have no buttons; override dialog refuses an empty reason; «المورَّد» shows 12 for `deliveredQty: 12`; delivery row in `delivered` offers only «ملغى»; choosing `partial` with received 12 of 12 shows a field error; adding a delivery sends `equipmentTypeCode` and `qty` as numbers from Arabic-Indic input; api client builds each path and body exactly (table test).
- [ ] **Step 2: Run** `npm --prefix frontend run test:ci -- workProjects` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm --prefix frontend run test:ci -- workProjects && npm --prefix frontend run lint` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(work-projects): site readiness and deliveries UI`.

### Task 6: Sites page readiness and deliveries tab

**Files:**
- Create: `frontend/src/pages/workProjects/WorkDeliveriesPage.jsx` (+ test)
- Modify: `frontend/src/pages/workProjects/WorkSitesPage.jsx` (+ test), `WorkProjectShell.jsx` (+ test), `workProjects.css`

**Interfaces:**
- Consumes: Task 5 api methods, labels and `<WorkDeliveries>`.
- `WorkSitesPage.jsx`: a readiness column: «جاهز» (ok tone), «تجاوز» (info tone, reason in `title`), «ينقصه n» (warn tone, labels in `title`), «لم يُفحص» (muted); a checkbox per open site and a «تحديد الشروط للمحدد (n)» button that opens a dialog with the six manual conditions, each with «بدون تغيير» default and the three states, plus a note, and sends one `setReadiness` call; after success the list reloads and the selection clears.
- `WorkDeliveriesPage.jsx`: route `deliveries` in the shell; status filter chips with counts from `counts`; `<WorkDeliveries>` without `siteId` plus a site column linking to `sites/:siteId`.
- Shell: «التوريد» becomes a link (remove it from `SOON`).
- [ ] **Step 1: Write failing tests:** a site with `readiness.blocked` and `missing: ['removal_permitted']` shows «ينقصه 1» with «إذن فك القديم» in `title`; selecting two sites and choosing «متحقق» for «الدخول مؤكد» sends `{access_confirmed: 'ok'}` with both ids and nothing for untouched conditions; the button is disabled with no selection; cancelled sites have no checkbox; deliveries tab requests `listDeliveries(projectId, 'problem')` after clicking the «مشكلة» chip; «التوريد» nav entry is a link.
- [ ] **Step 2: Run** `npm --prefix frontend run test:ci -- workProjects` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same plus `npm --prefix frontend run lint` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(work-projects): bulk readiness and deliveries tab`.

### Task 7: Teams and settings tabs

**Files:**
- Create: `frontend/src/pages/workProjects/WorkTeamsPage.jsx`, `WorkProjectSettings.jsx` (+ tests)
- Modify: `WorkProjectShell.jsx` (+ test), `workProjects.css`

**Interfaces:**
- Consumes: Task 5 api methods.
- `WorkTeamsPage.jsx` (route `teams`): one card per team: «فريق <managerName>», phone, members list («لا يوجد فنيون مسجلون لهذا المدير» when empty: the manager records for the team, §2.7), capacity per type with «افتراضي» or «مخصص» and an edit form (empty field = default), «يعمل أيضاً في: <project names>» when `otherProjects` is not empty, deactivate (reason dialog) / reactivate; inactive teams listed last with «غير نشط». «إضافة فريق» opens a select of `teamCandidates` where `inProject` ones are disabled with «مضاف».
- `WorkProjectSettings.jsx` (route `settings`): eight checkboxes «الشروط الإلزامية للجاهزية» with derived ones marked «(يُحسب تلقائياً)»; default capacity per type; one save sending `expectedVersion` = `project.version`; on success the shell reloads the project (pass an `onProjectChanged` prop from the shell that re-reads it).
- Shell: «الفرق» and «الإعدادات» become links; `SOON` keeps the rest.
- [ ] **Step 1: Write failing tests:** team with override 5 for split shows «5 (مخصص)» and window «7 (افتراضي)»; clearing the split field sends `{capacities: {split: null}}`; deactivate without reason is refused in the dialog; candidate already in project is disabled; settings save sends only changed keys with `expectedVersion`; a `WORK_REQUEST_CONFLICT` shows «عدّل شخص آخر…» and reloads the project.
- [ ] **Step 2: Run** `npm --prefix frontend run test:ci -- workProjects` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm --prefix frontend run test:ci && npm --prefix frontend run worker:test && npm --prefix frontend run lint && npm --prefix frontend run build && npm --prefix frontend run staging:gate && npm --prefix frontend run staging:build:verify` — Expected: all pass (delete `frontend/public/pdf/*` build output if the build created it; never commit it).
- [ ] **Step 5: Commit** `feat(work-projects): teams and settings tabs`.

### Task 8: Docs and Staging E2E

**Files:**
- Modify: `API.md`, `DATABASE.md`, `tests/staging-work-projects.spec.js`

**Interfaces:**
- Consumes: everything above; E2E helpers `signInAs`, `api(page, method, path, body, key)`, ROLES (`operationsManager`, `technicianManager`).
- [ ] **Step 1: Document** the new routes, codes and the technician-manager readiness exception in the Work projects section of `API.md`; the new tables, columns, derived conditions and events in `DATABASE.md`.
- [ ] **Step 2: Extend the E2E spec** (same serial describe, after the quantity test, before cancel): as operations manager in the browser, set «الدخول مؤكد» to «متحقق» on the site page and see the chip change; add a delivery of the site's split quantity and mark it «تم التوريد», then see «المورَّد» equal the quantity; open «الفرق», add the E2E technician manager's team, set split capacity 5 and see «5 (مخصص)»; API as `technicianManager`: readiness write on the project's site → 200; as operations manager deactivate the team, then the same technician-manager write → 403 `WORK_ACTOR_INVALID`; settings: stale `expectedVersion` → 409 `WORK_REQUEST_CONFLICT`. Skip the team steps with a `[E2E] SKIP` log line if `team-candidates` has no manager named like the E2E technician manager. Cleanup stays the project cancel.
- [ ] **Step 3: Run** `npx playwright test tests/staging-work-projects.spec.js --list` — Expected: the new tests listed, no syntax error. (The real run happens inside the Staging Release Gate after merge, with the owner's go-ahead.)
- [ ] **Step 4: Commit** `docs(work-projects): readiness, teams and deliveries; extend Staging E2E`.
