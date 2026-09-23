# Manual Project School Entry — Design

Date: 2026-09-23
Status: Approved design, pending implementation plan
Branch: `feature/manual-project-school-entry`

## Problem

Project schools (`project_sites` with `site_type = 'school'`) can only be created or changed through an Excel
import (`/site-imports/preview` then `/site-imports/commit`). Adding one school, fixing a ministry code, or
changing one school's split quantity requires preparing a workbook. Because an import is a full replacement,
every school absent from the new workbook is marked `missing_from_latest`, so a one-row workbook cannot be
used either. Operators need to add, edit, and deactivate schools directly from the Projects UI.

## Decisions

| Topic | Decision |
| --- | --- |
| Approval | Admins apply additions, quantity changes, and deactivation directly. The system creates the configuration draft, change request, approval, and publication automatically inside the same transaction, with a mandatory reason and full audit trail. Operations managers may edit school details only (no quantities, no add, no deactivate). |
| Excel import | Stays as an optional bulk tool. Commit becomes add/update only and never marks existing schools `missing_from_latest`. Removal happens only through manual deactivation. |
| Removal | Admin deactivation, allowed only when the school has no delivered, installed, or accepted units. Deactivation sets the school's baseline to zero and is reversible (reactivate). |
| Missing ministry code | The system assigns a numeric provisional code (next free value from `90001` upward within the project) and flags it `site_code_provisional = true`. Entering the real code later clears the flag. |
| Approach | One database command function (`manage_project_school`) performs each operation atomically. Rejected: UI orchestration of the existing multi-step endpoints (non-atomic, leaves partial drafts); building on the unreleased school-operations model (gated behind a separate cutover). |

## 1. Data layer

New ordered migration in `supabase/migrations/` (timestamp after `20260919233514`). It must not depend on the
unapplied `20260921125344_school_operations_foundation.sql` or `20260921193000_system_owner_project_baseline_adjustment.sql`.

### Schema additions

- `project_sites.site_code_provisional boolean not null default false`
- `project_sites.version integer not null default 1 check (version > 0)` — optimistic concurrency token for manual edits.

No new tables. Every existing read joins `project_sites.last_seen_import_id` to a committed
`project_site_imports` row, so each manual command that changes the source registry writes a one-row
`project_site_imports` record (`file_name = 'manual-entry'`, `status = 'committed'`, `row_count = 1`,
`content_sha256` = SHA-256 of the normalized command, counts set for the single row, `committed_by_user_id`
= actor). The touched site's `last_seen_import_id` points at it. This keeps all existing reads, reports, and
filters working without changes.

### `public.manage_project_school(p_project_id, p_site_id, p_command jsonb, p_expected_version, p_actor_user_id, p_actor_role, p_actor jsonb, p_idempotency_key)`

`security definer`, `set search_path = ''`, execute granted to `service_role` only, revoked from
`public, anon, authenticated`. Idempotency via `project_command_receipts` (fingerprint mismatch on a reused key
raises `PROJECT_IDEMPOTENCY_KEY_REUSED`). Every operation writes an `audit_logs` row.

`p_command.type` values:

| Type | Roles | Effect |
| --- | --- | --- |
| `create` | admin | Insert the school, its area/city, details, contacts, and one `project_site_equipment_targets` row per active equipment type. Empty ministry code → provisional code. Then publish (below). |
| `update_details` | admin, operations_manager | Update name, ministry code, city (within the current area), education office, address, coordinates, contacts, notes. Increments `version`. No configuration publication. A real ministry code clears `site_code_provisional`. |
| `set_quantities` | admin | Set per-equipment baselines. Rejects any value below that equipment's max of delivered/installed/accepted units (`PROJECT_SCHOOL_QUANTITY_BELOW_EXECUTED`). Then publish. |
| `deactivate` | admin | Rejects when any equipment execution has delivered/installed/accepted units > 0 (`PROJECT_SCHOOL_HAS_EXECUTION`). Sets `status = 'inactive'`, baselines to 0. Then publish. |
| `reactivate` | admin | Sets `status = 'active'`, restores baselines supplied in the command. Then publish. |

Mandatory `reason` (10–1000 characters) for every type except `update_details`.

### Publication step

When the project has a published configuration version, `create`, `set_quantities`, `deactivate`, and
`reactivate` run the existing chain inside the same transaction, as the actor:

1. Bump `projects.source_revision`; stamp the manual import and site with it.
2. `save_project_configuration_draft` with areas and planning targets copied from the published version.
3. Assert the draft differs from the published version only in the rows for this school.
4. `save_project_change_request_draft` (`quantity` or `site`) → `propose_project_configuration` →
   `propose_project_change_request` → `decide_project_change_request('approved')` → `apply_project_change_request`.

When the project has no published configuration yet, only the source registry changes; publication happens
through the existing configuration panel.

Any failure rolls back the whole command. Concurrency: `p_expected_version` must equal `project_sites.version`
for all types except `create` (`PROJECT_SCHOOL_VERSION_CONFLICT`). Duplicate ministry code (case-insensitive,
per project) raises `PROJECT_SCHOOL_CODE_DUPLICATE`.

New schools start without a `project_site_executions` row, exactly like imported ones; the existing
`assign_project_sites_to_team` flow creates it.

### Excel import change

Redefine `commit_project_site_import_legacy`, which the public `commit_project_site_import` wrapper delegates to
(latest definition in `20260916160000_project_site_contacts.sql`), so
schools absent from the workbook keep `source_presence_status = 'present'` and their targets unchanged.
`missing_count` is still reported in the preview for information only. Preview UI text states that the import
does not remove schools.

## 2. API (Cloudflare Worker)

Routes in `edge-api/src/routeMatcher.js`; handlers in `routeHandlers.js`; logic in a new focused
`edge-api/src/services/projectSchoolService.js`; database access in `supabaseAdapter.js`.

| Route | Roles | Purpose |
| --- | --- | --- |
| `GET /api/projects/:id/sites/:siteId` | admin, operations_manager | School details for the edit form: fields, `version`, per-equipment baseline and executed minimum, `hasExecution`. |
| `POST /api/projects/:id/sites` | admin | `create` |
| `PATCH /api/projects/:id/sites/:siteId` | admin, operations_manager | `update_details` |
| `PUT /api/projects/:id/sites/:siteId/quantities` | admin | `set_quantities` |
| `POST /api/projects/:id/sites/:siteId/deactivate` | admin | `deactivate` |
| `POST /api/projects/:id/sites/:siteId/reactivate` | admin | `reactivate` |

The existing `GET /api/projects/:id/sites` adds `siteCodeProvisional` and `version`; its existing `status` filter
(`active`/`inactive`) backs the inactive-schools toggle, and the UI requests `status=active` by default.

Controls: authentication and workspace-role authorization through `securityGateway`; `application/json`
required; 32 KB body limit; existing rate limiting; request ID on every response; `Idempotency-Key` header
required on writes; strict field allow-list per operation. Error mapping: validation → 400, role → 403,
missing school → 404, version conflict / duplicate code / quantity below executed / has execution → 409.

## 3. UI

- `ProjectSchoolRegistry.jsx`: "إضافة مدرسة" button (admin); per-row "تعديل"; "رقم مؤقت" badge for provisional
  codes; "إظهار المدارس غير النشطة" filter (off by default). Excel import moves into a collapsed
  "استيراد مجمّع من Excel (اختياري)" section with a note that it does not remove schools.
- New `ProjectSchoolForm.jsx` side panel used for create and edit, sections: basic data (name, ministry code
  optional, area/city, education office), location (address, coordinates, map check link), contacts (school,
  engineer, supervisor, guard with phones), quantities (admin only, with the executed minimum shown under
  each field), reason (shown and required when quantities change, on create, and for deactivate/reactivate).
  Field-level Arabic/English errors; a version conflict offers reload.
- Deactivate/reactivate buttons in the form (admin) with confirmation and reason; deactivate disabled with an
  explanation when the school has execution.
- `ProjectSchoolPage.jsx`: "تعديل بيانات المدرسة" opens the same form.
- API client functions in `frontend/src/services/projectsApi.js`; labels in the existing bilingual
  dictionaries; RTL layout; list refresh and announcement after save.

## 4. Testing and release

- Database: migration test covering each operation and each rejection (duplicate code, below executed,
  deactivate with execution, version conflict, operations manager quantity change, idempotency replay and
  reuse), provisional code assignment and clearing, draft-diff assertion, and import commit no longer marking
  absent schools missing.
- Worker: `routeMatcher.test.js` routes; `projectSchoolService.test.js` for validation, roles, body limit,
  idempotency header, and error mapping; `routeHandlers.test.js` wiring.
- Frontend: `ProjectSchoolForm.test.jsx` (role-based fields, reason visibility, errors, disabled deactivate),
  `ProjectSchoolRegistry.test.jsx` updates, `projectsApi.test.js` client functions.
- Required commands: `npm --prefix edge-api test`, `lint`, `staging:gate`, `staging:dry-run`;
  `npm --prefix frontend run test:ci`, `worker:test`, `lint`, `build`, `staging:gate`, `staging:build:verify`.
- Staging (`dfxmvsydcjabmlkzmsru`): apply migration, verify migration history, run Supabase security and
  performance advisors, manual smoke on the Staging site (create, edit, quantities, deactivate, reactivate,
  Excel import leaves other schools present).
- Production migration and release require separate explicit owner approval after Staging evidence.
- Documentation: `API.md`, `DATABASE.md`, `ARCHITECTURE.md`.

## Planning addendum (2026-09-23)

Decisions made while writing the implementation plan:

- `GET /api/projects/:id/sites/form-options` (admin, operations_manager) returns active equipment types and
  project areas with their active cities, so the create form can render quantity fields and area/city choices.
  `:siteId` route patterns are numeric, so this path never collides with a school id.
- The project area is chosen at creation and is not editable afterwards (executions and configuration site
  targets carry the area). `update_details` may change the city only within the school's current area.
- `deactivate` is also rejected while the school has an execution record in any stage other than
  `unassigned` (`PROJECT_SCHOOL_ASSIGNED`), because an assigned school would otherwise stay in team task lists
  after being hidden.
- The publication step rejects the command (`PROJECT_SCHOOL_CONFIGURATION_DRIFT`) when the new draft differs from
  the published version for any school other than the one being changed, i.e. when an Excel import has
  unpublished source changes. The admin publishes those through the configuration panel first; a manual school
  command never publishes someone else's pending changes.

## Operational risk

Each admin quantity change publishes a new configuration version and change request. Version history grows
with manual edits; this is intended and matches the existing process, and every step is audited.
