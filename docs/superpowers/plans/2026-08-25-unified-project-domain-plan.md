# Unified Project Domain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a versioned, auditable school-project domain in which configuration, school equipment baselines, role-bound execution actions, dual progress metrics, and customer-safe reporting all derive from one consistent source of truth.

**Architecture:** Extend the existing Worker-mediated project domain in dependency order: immutable configuration versions first, then explicit database-enforced execution actions, then shared reporting reads and role-specific React surfaces. Existing source imports and execution history remain intact; compatibility reads stay available while each existing UI moves from free `nextStage` transitions and fixed `window`/`split` fields to stable equipment identifiers and business actions.

**Tech Stack:** Supabase Postgres migrations and backend-only RPCs, Cloudflare Worker JavaScript, Supabase PostgREST adapter, React 18, React Router, Jest/React Testing Library, Node test runner, Playwright, Wrangler.

**Spec:** `docs/superpowers/specs/2026-08-25-unified-project-domain-design.md`

## Global Constraints

- The school is the execution unit; equipment lines are the quantity-measurement unit.
- Project geography uses `project_areas`; technician coverage must never be read from or written to project geography.
- Published configuration versions are immutable; after the first delivery, changes require an approved change request.
- Admin alone publishes configuration versions, approves change requests, and performs a reasoned exceptional override.
- Operations managers may draft and propose configuration, assign teams, and close inspected schools; they may not publish configuration or approve change requests.
- The assigned technician records delivery, installation, correction resubmission, quantities, and evidence only.
- The project technician-manager lead may assign within managed teams, approve inspection, or require correction; they may not close a school.
- Customer and customer-service reads exclude internal notes, technician identities unless contractually required, audit payloads, and non-client evidence.
- React never connects directly to Supabase; all reads, writes, evidence access, authorization, limits, and audit context pass through the Worker.
- Every exposed table has RLS enabled, browser roles have all privileges revoked, and new RPCs are executable only by the backend role.
- Every write uses `expectedVersion`; stale writes return `409` without partial state.
- Sensitive commands use an idempotency key scoped to project, actor, and command; replay returns the original result.
- Evidence stays private, accepts JPEG, PNG, WebP, or PDF only, keeps the current 10 MiB per-file, 25 MiB request, and five-file limits, and changes no stage if upload or persistence fails.
- Percentages are derived, never manually stored: closed baseline schools / active baseline schools, and accepted units / baseline units.
- Preserve all source-import revisions, school rows, local tracking, execution events, and existing `window`/`split` quantities during migration.
- Use Node 24 from `/home/bob/.nvm/versions/node/v24.18.1/bin` for JavaScript verification.
- Never read `.env` files wholesale or print credentials; source ignored E2E environment files only in commands that consume their values.
- Staging ref is exactly `dfxmvsydcjabmlkzmsru`; Production ref `ebpdlfweiojtqwrragzc` is out of scope and must not be mutated or deployed.
- Before opening Staging, run the repository remote gate, migration parity, Supabase advisors, Worker/frontend smoke checks, and authenticated role E2E; relock on a failed gate.

## File Map

### Database ownership

- `supabase/migrations/20260825100000_project_configuration_domain.sql`: equipment catalog, immutable configuration snapshots, area/project/site targets, change requests, uploader access, idempotency records, and non-destructive fixed-type migration.
- `supabase/migrations/20260825101500_project_configuration_commands.sql`: draft validation, proposal, publication, rejection, and atomic change-request application RPCs.
- `supabase/migrations/20260825102500_project_configuration_catalog_command.sql`: guarded equipment/area catalog replacement, project catalog-version concurrency, idempotent receipts, and the backend-only catalog save RPC.
- `supabase/migrations/20260825103000_project_execution_action_contract.sql`: equipment execution lines, correction state, explicit action RPC, assignment hardening, audit/event coupling, and compatibility wrapper.
- `supabase/migrations/20260825104500_project_reporting_reads.sql`: one bounded project progress/reporting RPC shared by internal roles, customer-safe reads, and exports.
- `edge-api/test/projectConfigurationMigration.test.js`: DDL, grants, RLS, constraints, fixed-type parity, and immutable-history contract.
- `edge-api/test/projectConfigurationRpcMigration.test.js`: role, version, publication, change request, and idempotency contract.
- `edge-api/test/projectExecutionActionMigration.test.js`: action matrix, quantities, evidence prerequisites, correction, close, and audit contract.
- `edge-api/test/projectReportingMigration.test.js`: dual-metric formulas, grouping, customer projection, and bounded query contract.

### Worker domain boundaries

- `edge-api/src/services/projectConfigurationContract.js`: validates configuration drafts and change commands with stable camelCase input types.
- `edge-api/src/services/projectConfigurationService.js`: role authorization and HTTP semantics for configuration and change requests.
- `edge-api/src/services/projectExecutionContract.js`: parses explicit execution actions, quantities, evidence metadata, and idempotency/version headers.
- `edge-api/src/services/projectExecutionService.js`: retains reads/team assignment and replaces free transitions with action execution and private evidence orchestration.
- `edge-api/src/services/projectReportingService.js`: bounded internal/customer progress and export reads.
- `edge-api/src/db/supabaseAdapter.js`: PostgREST/RPC implementations only; no business-stage decisions.
- `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`, `edge-api/src/services/applicationService.js`: additive routes and composition.
- `edge-api/test/projectConfigurationContract.test.js`, `edge-api/test/projectConfigurationService.test.js`, `edge-api/test/projectExecutionContract.test.js`, `edge-api/test/projectExecutionService.test.js`, `edge-api/test/projectReportingService.test.js`: focused unit and authorization tests.

### Frontend shared contracts

- `frontend/src/services/projectsApi.js`: remote configuration, execution-action, technician-task, reporting, and customer-read methods.
- `frontend/src/services/projectsApi.test.js`: exact URL, body, multipart, query, and abort-signal contracts.
- `frontend/src/utils/projectProgress.js`: integer aggregation and shared display rounding.
- `frontend/src/utils/projectProgress.test.js`: school/equipment metric invariants.
- `frontend/src/hooks/useProjectQuery.js`: abortable request generation and conflict refresh behavior shared by project panels.
- `frontend/src/hooks/useProjectQuery.test.js`: cancellation and stale-response tests.

### React role surfaces

- `frontend/src/pages/ProjectWorkspace.jsx`, `frontend/src/pages/ProjectWorkspace.css`: compact responsive shell and permission-driven tab registry.
- `frontend/src/pages/ProjectOverviewPanel.jsx`: dual metrics, milestones, area/equipment breakdown, and current risks.
- `frontend/src/pages/ProjectConfigurationPanel.jsx`: draft editor, validation, comparison, proposal, admin publication, and immutable history.
- `frontend/src/pages/ProjectChangeRequestsPanel.jsx`: change request lifecycle and impact comparison.
- `frontend/src/pages/ProjectExecutionPanel.jsx`: operations/admin team assignment and execution queue.
- `frontend/src/pages/ProjectInspectionPanel.jsx`: technician-manager inspection/correction and operations/admin closure queues.
- `frontend/src/pages/ProjectSchoolPage.jsx`: one school identity, baseline/actual quantities, assignment, next action, evidence, events, blockers, and close state.
- `frontend/src/pages/TechnicianManagerProjects.jsx`: managed-project team queues only.
- `frontend/src/pages/TechnicianProjectTasks.jsx`: ordinary technician's independently loaded assigned schools only.
- `frontend/src/pages/CustomerPortal.jsx`: customer-safe dual metrics, milestones, areas, blockers, and published evidence.
- `frontend/src/components/customer/CustomerFile.jsx`: safe linked-project summary for customer service.
- `frontend/src/pages/ProjectCustomerAccessPanel.jsx`: customer access scope; account creation remains in account administration.
- `frontend/src/pages/ProjectAccessAuditPanel.jsx`: customer/uploader access grants and project-filtered audit trail for admins.
- Matching `*.test.jsx` files cover permissions, responsive rendering, RTL/LTR, empty/error/loading states, and conflict recovery.

### Documentation and release evidence

- `ARCHITECTURE.md`: configuration/execution/reporting boundaries and compatibility retirement.
- `API.md`: routes, payloads, response shapes, idempotency, and status codes.
- `DATABASE.md`: table ownership, invariants, RPC authorization, migration/backfill, and rollback.
- `tests/staging-project-domain.spec.js`: real-account, cross-role Staging journey.
- `docs/superpowers/plans/2026-08-25-unified-project-domain-plan.md`: task checklist and recorded verification commands.

---

### Task 1: Add the immutable configuration schema and preserve existing equipment targets

**Files:**
- Create: `supabase/migrations/20260825100000_project_configuration_domain.sql`
- Create: `edge-api/test/projectConfigurationMigration.test.js`

**Interfaces:**
- Consumes: `projects`, `project_areas`, `project_sites`, `project_site_imports`, `project_site_equipment_targets`, `users`, and `audit_logs` from existing migrations.
- Produces: `project_equipment_types`, `project_configuration_versions`, `project_configuration_areas`, `project_configuration_targets`, `project_configuration_site_targets`, `project_change_requests`, `project_uploader_access`, `project_command_receipts`, plus `project_site_equipment_targets.equipment_type_id` and baseline-version metadata.

- [ ] **Step 1: Write the failing migration contract test**

Create a Node test that reads the migration and asserts the safety invariants explicitly:

```js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const sql = await readFile(new URL('../supabase/migrations/20260825100000_project_configuration_domain.sql', import.meta.url), 'utf8');

test('configuration domain is immutable, private, and migrates fixed equipment codes', () => {
  for (const table of ['project_equipment_types', 'project_configuration_versions', 'project_configuration_areas', 'project_configuration_targets', 'project_configuration_site_targets', 'project_change_requests', 'project_uploader_access', 'project_command_receipts']) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from anon, authenticated`, 'i'));
  }
  assert.match(sql, /unique \(project_id, lower\(btrim\(code\)\)\)/i);
  assert.match(sql, /where status = 'published'/i);
  assert.match(sql, /equipment_type_code\s*=\s*'window'/i);
  assert.match(sql, /equipment_type_code\s*=\s*'split'/i);
  assert.match(sql, /equipment_type_id is not null/i);
  assert.match(sql, /on delete restrict/i);
});
```

- [ ] **Step 2: Run the focused test and verify the missing migration fails**

Run:

```bash
export PATH=/home/bob/.nvm/versions/node/v24.18.1/bin:$PATH
node --test edge-api/test/projectConfigurationMigration.test.js
```

Expected: FAIL with `ENOENT` for `20260825100000_project_configuration_domain.sql`.

- [ ] **Step 3: Create the schema and guarded backfill**

Define status checks and stable foreign keys, including these exact uniqueness and immutability anchors:

```sql
create unique index idx_project_equipment_types_project_code
  on public.project_equipment_types (project_id, lower(btrim(code)));

create unique index idx_project_configuration_one_published
  on public.project_configuration_versions (project_id)
  where status = 'published';

alter table public.project_site_equipment_targets
  add column equipment_type_id bigint,
  add column configuration_version_id bigint,
  add column baseline_unit_count integer,
  add column source_presence_status text not null default 'present';

insert into public.project_equipment_types (project_id, code, name_ar, name_en, unit_name, status, sort_order)
select p.id, seed.code, seed.name_ar, seed.name_en, 'unit', 'active', seed.sort_order
from public.projects p
cross join (values
  ('window', 'مكيف شباك', 'Window AC', 10),
  ('split', 'مكيف سبليت', 'Split AC', 20)
) as seed(code, name_ar, name_en, sort_order)
on conflict do nothing;

update public.project_site_equipment_targets target
set equipment_type_id = equipment.id,
    baseline_unit_count = target.planned_unit_count
from public.project_sites site
join public.project_equipment_types equipment
  on equipment.project_id = site.project_id
where site.id = target.project_site_id
  and lower(equipment.code) = lower(target.equipment_type_code)
  and target.equipment_type_id is null;

do $$
begin
  if exists (select 1 from public.project_site_equipment_targets where equipment_type_id is null) then
    raise exception 'PROJECT_EQUIPMENT_TYPE_BACKFILL_INCOMPLETE';
  end if;
end $$;

alter table public.project_site_equipment_targets
  alter column equipment_type_id set not null,
  alter column equipment_type_code drop not null,
  drop constraint project_site_equipment_targets_equipment_type_code_check,
  drop constraint project_site_equipment_targets_project_site_id_equipment_type_code_key,
  add constraint project_site_equipment_targets_site_equipment_unique
    unique (project_site_id, equipment_type_id);
```

Add checks for non-negative counts, unique `(configuration_version_id, project_area_id, equipment_type_id)` and `(configuration_version_id, project_site_id, equipment_type_id)`, project-consistent composite foreign keys, published-row update/delete rejection, and change-request status coherence. Backfill `project_configuration_site_targets` from every current site target and verify row/count parity before constraints change. `project_uploader_access` uniquely binds an active `excel_uploader` user to a project and records grant/revoke actors and timestamps. Enable RLS, revoke `anon`/`authenticated`, grant table/sequence access only to `service_role`, and keep populated legacy codes readable but unused by new writes.

- [ ] **Step 4: Run migration contract and SQL lint checks**

Run:

```bash
node --test edge-api/test/projectConfigurationMigration.test.js
git diff --check -- supabase/migrations/20260825100000_project_configuration_domain.sql edge-api/test/projectConfigurationMigration.test.js
```

Expected: PASS and no whitespace errors.

- [ ] **Step 5: Commit the schema slice**

```bash
git add supabase/migrations/20260825100000_project_configuration_domain.sql edge-api/test/projectConfigurationMigration.test.js
git commit -m "feat: add versioned project configuration schema"
```

### Task 2: Add atomic configuration and change-request commands

**Files:**
- Create: `supabase/migrations/20260825101500_project_configuration_commands.sql`
- Create: `edge-api/test/projectConfigurationRpcMigration.test.js`

**Interfaces:**
- Consumes: Task 1 tables and existing `audit_logs` schema.
- Produces: `save_project_configuration_draft(...)`, `propose_project_configuration(...)`, `publish_project_configuration(...)`, `decide_project_change_request(...)`, and `apply_project_change_request(...)`, each returning the persisted row/version as JSON and raising stable domain codes.

- [ ] **Step 1: Write failing RPC contract tests**

```js
test('configuration commands enforce role, versions, idempotency, and atomic publication', () => {
  for (const name of ['save_project_configuration_draft', 'propose_project_configuration', 'publish_project_configuration', 'decide_project_change_request', 'apply_project_change_request']) {
    assert.match(sql, new RegExp(`create or replace function public\\.${name}`, 'i'));
    assert.match(sql, new RegExp(`revoke all on function public\\.${name}[\\s\\S]+from public, anon, authenticated`, 'i'));
  }
  assert.match(sql, /PROJECT_CONFIGURATION_VERSION_CONFLICT/);
  assert.match(sql, /PROJECT_CHANGE_REQUEST_REQUIRED/);
  assert.match(sql, /PROJECT_CONFIGURATION_NOT_READY/);
  assert.match(sql, /project_command_receipts/i);
  assert.match(sql, /insert into public\.audit_logs/i);
});
```

- [ ] **Step 2: Run the focused test and confirm it fails**

Run `node --test edge-api/test/projectConfigurationRpcMigration.test.js`.

Expected: FAIL because the command migration is absent.

- [ ] **Step 3: Implement backend-only command RPCs**

Use a common command prelude inside each security-definer function:

```sql
if p_expected_version <> v_row.version then
  raise exception using errcode = '40001', message = 'PROJECT_CONFIGURATION_VERSION_CONFLICT';
end if;

if p_idempotency_key is not null then
  select result into v_replayed
  from public.project_command_receipts
  where project_id = p_project_id
    and actor_user_id = p_actor_user_id
    and command_type = p_command_type
    and idempotency_key = p_idempotency_key;
  if found then return v_replayed; end if;
end if;
```

`publish_project_configuration` must lock the project/version rows, validate all active areas and targets, reject direct publication after any delivered execution unless an approved request points to the proposed version, supersede the prior published row, stamp site baseline quantities, and write audit plus receipt in the same transaction. `apply_project_change_request` must approve only an already approved request and publish its proposed version exactly once.

- [ ] **Step 4: Verify RPC contract and repository migration ordering**

Run:

```bash
node --test edge-api/test/projectConfigurationRpcMigration.test.js edge-api/test/projectConfigurationMigration.test.js
supabase migration list --local
```

Expected: both tests pass and `20260825101500` sorts after `20260825100000`.

- [ ] **Step 5: Commit the command slice**

```bash
git add supabase/migrations/20260825101500_project_configuration_commands.sql edge-api/test/projectConfigurationRpcMigration.test.js
git commit -m "feat: enforce project configuration commands"
```

### Task 3: Expose configuration through bounded Worker contracts

**Files:**
- Create: `edge-api/src/services/projectConfigurationContract.js`
- Create: `edge-api/src/services/projectConfigurationService.js`
- Create: `edge-api/test/projectConfigurationContract.test.js`
- Create: `edge-api/test/projectConfigurationService.test.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `edge-api/test/supabaseAdapter.test.js`
- Modify: `edge-api/test/routeMatcher.test.js`
- Modify: `edge-api/test/routeHandlers.test.js`

**Interfaces:**
- Consumes: Task 2 RPCs and the existing `requireRoles`, `json`, `readJson`, request ID, and audit actor helpers.
- Produces: `parseConfigurationDraft(body)`, `parseConfigurationCommand(body)`, and service methods `getConfiguration`, `saveDraft`, `validateDraft`, `proposeDraft`, `publishVersion`, `listVersions`, `compareVersions`, `listChangeRequests`, `saveChangeRequest`, `proposeChangeRequest`, `decideChangeRequest`, `applyChangeRequest`.

- [ ] **Step 1: Write failing parser, route, service-role, and status-code tests**

Assert exact routes:

```js
['GET',  '/api/projects/5/configuration', 'projectConfigurationGet']
['PUT',  '/api/projects/5/configuration/draft', 'projectConfigurationDraftSave']
['POST', '/api/projects/5/configuration/validate', 'projectConfigurationValidate']
['POST', '/api/projects/5/configuration/propose', 'projectConfigurationPropose']
['POST', '/api/projects/5/configuration/publish', 'projectConfigurationPublish']
['GET',  '/api/projects/5/configuration/versions', 'projectConfigurationVersions']
['GET',  '/api/projects/5/configuration/compare', 'projectConfigurationCompare']
['GET',  '/api/projects/5/change-requests', 'projectChangeRequestsList']
['POST', '/api/projects/5/change-requests', 'projectChangeRequestSave']
['POST', '/api/projects/5/change-requests/9/decision', 'projectChangeRequestDecision']
['POST', '/api/projects/5/change-requests/9/apply', 'projectChangeRequestApply']
```

Test that operations can save/propose but receives `403` on publish/decision/apply, admin can perform them, invalid structure returns `400`, publish-readiness returns `422`, stale version returns `409`, and an out-of-scope project returns `404`.

- [ ] **Step 2: Run focused tests and confirm missing modules/routes fail**

```bash
node --test edge-api/test/projectConfigurationContract.test.js edge-api/test/projectConfigurationService.test.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js
```

Expected: FAIL on missing exports and route IDs.

- [ ] **Step 3: Implement validation, service methods, adapter, and route wiring**

The draft parser returns this stable shape:

```js
{
  expectedVersion: 3,
  sourceRevision: 8,
  reason: 'Add northern schools',
  areas: [{ projectAreaId: 12, code: 'north', name: 'North', status: 'active', startDate: '2026-09-01', targetDate: '2026-11-30', teamCount: 4, dailyCapacity: 28, parallelGroupCode: 'A', sortOrder: 10 }],
  equipmentTypes: [{ equipmentTypeId: 7, code: 'cassette', nameAr: 'كاسيت', nameEn: 'Cassette', unitName: 'unit', status: 'active', sortOrder: 30 }],
  targets: [{ projectAreaId: 12, equipmentTypeId: 7, targetUnits: 120, targetSchools: 15, unitsPerTeamDay: 7, riskBufferPercent: 10 }],
  siteTargets: [{ siteId: 91, equipmentTypeId: 7, baselineUnits: 8, sourceRevision: 8, sourcePresenceStatus: 'present' }],
}
```

Cap areas/types/targets/siteTargets at `200/200/2000/20000`, trim text to documented lengths, reject duplicates before RPC, map database domain codes to `403/409/422`, and pass `expectedVersion`, actor ID, request ID, reason, and `Idempotency-Key` unchanged to the adapter.

- [ ] **Step 4: Run focused and full Worker verification**

```bash
node --test edge-api/test/projectConfigurationContract.test.js edge-api/test/projectConfigurationService.test.js edge-api/test/supabaseAdapter.test.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js
npm --prefix edge-api test
npm --prefix edge-api run lint
```

Expected: all pass.

- [ ] **Step 5: Commit the Worker configuration slice**

```bash
git add edge-api/src/services/projectConfigurationContract.js edge-api/src/services/projectConfigurationService.js edge-api/src/db/supabaseAdapter.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/src/services/applicationService.js edge-api/test
git commit -m "feat: expose project configuration workflow"
```

### Task 4: Build the configuration, comparison, and change-request workspace

**Files:**
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/services/projectsApi.test.js`
- Create: `frontend/src/hooks/useProjectQuery.js`
- Create: `frontend/src/hooks/useProjectQuery.test.js`
- Create: `frontend/src/pages/ProjectConfigurationPanel.jsx`
- Create: `frontend/src/pages/ProjectConfigurationPanel.test.jsx`
- Create: `frontend/src/pages/ProjectChangeRequestsPanel.jsx`
- Create: `frontend/src/pages/ProjectChangeRequestsPanel.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.test.jsx`
- Modify: `scripts/seed-staging-e2e.mjs`
- Modify: `tests/seed-staging-e2e.test.js`
- Modify: `frontend/src/pages/ProjectWorkspace.css`

**Interfaces:**
- Consumes: Task 3 HTTP routes and existing `coreRepository.projects` composition.
- Produces: API methods matching Task 3 service names, `useProjectQuery(load, dependencies)`, configuration and change-request panels, and permission-driven `configuration`/`changes` workspace sections.

- [ ] **Step 1: Write failing API and role-surface tests**

```jsx
render(<ProjectConfigurationPanel projectId={5} role="operations_manager" lang="en" />);
expect(await screen.findByRole('button', { name: 'Save draft' })).toBeEnabled();
expect(screen.getByRole('button', { name: 'Propose for approval' })).toBeEnabled();
expect(screen.queryByRole('button', { name: 'Publish version' })).not.toBeInTheDocument();
```

Add an admin case with publish, a validation-errors case preserving inputs, a `409` case that reloads and renders before/after differences, immutable published history, Arabic labels/direction, and exact API URL/body assertions.

- [ ] **Step 2: Run focused tests and verify they fail**

```bash
npm --prefix frontend test -- --runInBand --runTestsByPath src/services/projectsApi.test.js src/hooks/useProjectQuery.test.js src/pages/ProjectConfigurationPanel.test.jsx src/pages/ProjectChangeRequestsPanel.test.jsx src/pages/ProjectWorkspace.test.jsx
```

Expected: FAIL because the new methods, hook, and panels do not exist.

- [ ] **Step 3: Implement minimal complete configuration UI**

Use a reducer state that preserves the server version and user edits:

```js
const initialState = { status: 'loading', draft: null, published: null, versions: [], validation: null, comparison: null, error: '' };

function reducer(state, action) {
  if (action.type === 'loaded') return { ...state, status: 'ready', ...action.payload, error: '' };
  if (action.type === 'edited') return { ...state, draft: { ...state.draft, ...action.patch }, validation: null };
  if (action.type === 'conflict') return { ...state, status: 'conflict', comparison: action.comparison, error: action.message };
  if (action.type === 'failed') return { ...state, status: 'error', error: action.message };
  return state;
}
```

Render equipment and area editors with stable IDs, project targets by `(areaId,equipmentTypeId)`, paginated school targets by `(siteId,equipmentTypeId)`, validation issue links, version history, comparison facts, role-specific actions, confirm dialogs for publication/rejection/application, and no destructive delete for used areas/types.

- [ ] **Step 4: Verify frontend behavior and build**

```bash
npm --prefix frontend test -- --runInBand --runTestsByPath src/services/projectsApi.test.js src/hooks/useProjectQuery.test.js src/pages/ProjectConfigurationPanel.test.jsx src/pages/ProjectChangeRequestsPanel.test.jsx src/pages/ProjectWorkspace.test.jsx
npm --prefix frontend run lint
npm --prefix frontend run build
```

Expected: all pass and build succeeds.

- [ ] **Step 5: Commit the configuration UI slice**

```bash
git add frontend/src/services/projectsApi.js frontend/src/services/projectsApi.test.js frontend/src/hooks/useProjectQuery.js frontend/src/hooks/useProjectQuery.test.js frontend/src/pages/ProjectConfigurationPanel.jsx frontend/src/pages/ProjectConfigurationPanel.test.jsx frontend/src/pages/ProjectChangeRequestsPanel.jsx frontend/src/pages/ProjectChangeRequestsPanel.test.jsx frontend/src/pages/ProjectWorkspace.jsx frontend/src/pages/ProjectWorkspace.test.jsx frontend/src/pages/ProjectWorkspace.css
git commit -m "feat: add project configuration workspace"
```

### Task 5: Replace free stage transitions with database-enforced business actions

**Files:**
- Create: `supabase/migrations/20260825103000_project_execution_action_contract.sql`
- Create: `edge-api/test/projectExecutionActionMigration.test.js`

**Interfaces:**
- Consumes: published configuration baselines, current `project_site_executions`, teams, members, events, evidence, and audit logs.
- Produces: `project_site_equipment_executions`, correction fields, `execute_project_site_action(...)`, hardened assignment behavior, and a temporary `transition_project_site_execution(...)` wrapper that maps only valid legacy adjacent transitions.

- [ ] **Step 1: Write the failing action-matrix migration test**

Assert all actions and guards are present:

```js
for (const action of ['confirm_delivery', 'record_installation', 'require_correction', 'resubmit_correction', 'approve_inspection', 'close_site', 'admin_override']) {
  assert.match(sql, new RegExp(`'${action}'`, 'i'));
}
assert.match(sql, /PROJECT_ACTION_ROLE_DENIED/);
assert.match(sql, /PROJECT_ACTION_ASSIGNMENT_REQUIRED/);
assert.match(sql, /PROJECT_EQUIPMENT_BASELINE_EXCEEDED/);
assert.match(sql, /PROJECT_INSPECTION_EVIDENCE_REQUIRED/);
assert.match(sql, /PROJECT_CLOSURE_NOT_READY/);
assert.match(sql, /PROJECT_OVERRIDE_REASON_REQUIRED/);
```

- [ ] **Step 2: Run the migration test and confirm it fails**

Run `node --test edge-api/test/projectExecutionActionMigration.test.js`.

Expected: FAIL with the new migration missing.

- [ ] **Step 3: Implement quantities, corrections, and the action RPC atomically**

Create one equipment execution row per active baseline line and enforce:

```sql
check (baseline_unit_count >= 0),
check (delivered_unit_count between 0 and baseline_unit_count),
check (installed_unit_count between 0 and delivered_unit_count),
check (accepted_unit_count between 0 and installed_unit_count)
```

`execute_project_site_action` accepts `(p_project_id, p_project_site_id, p_action, p_expected_version, p_quantities jsonb, p_evidence jsonb, p_public_note, p_internal_note, p_reason, p_idempotency_key, p_actor_user_id, p_actor_role, p_actor jsonb)`. It locks the execution and baseline lines, derives the next stage, validates role/team/assignee and prerequisites, updates quantities, creates exactly one domain event, inserts evidence metadata, writes exactly one audit row, increments the version, and stores one command receipt in the same transaction.

- [ ] **Step 4: Verify the action migration contracts**

```bash
node --test edge-api/test/projectExecutionActionMigration.test.js edge-api/test/projectExecutionMigration.test.js edge-api/test/managedTechnicianLifecycleMigration.test.js
git diff --check -- supabase/migrations/20260825103000_project_execution_action_contract.sql
```

Expected: all pass with old execution migration coverage preserved.

- [ ] **Step 5: Commit the execution database slice**

```bash
git add supabase/migrations/20260825103000_project_execution_action_contract.sql edge-api/test/projectExecutionActionMigration.test.js
git commit -m "feat: enforce project execution actions"
```

### Task 6: Move execution actions and evidence safety into focused Worker contracts

**Files:**
- Create: `edge-api/src/services/projectExecutionContract.js`
- Create: `edge-api/test/projectExecutionContract.test.js`
- Modify: `edge-api/src/services/projectExecutionService.js`
- Modify: `edge-api/test/projectExecutionService.test.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Modify: `edge-api/test/supabaseAdapter.test.js`
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/test/routeMatcher.test.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/test/routeHandlers.test.js`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/services/projectsApi.test.js`

**Interfaces:**
- Consumes: Task 5 `execute_project_site_action` and existing private R2 client.
- Produces: `parseProjectExecutionAction(formData, headers)`, `executeSiteAction(request, projectId, env)`, `getTechnicianTasks(request, url, env)`, route `POST /api/projects/:id/execution/actions`, and route `GET /api/technician/project-tasks`.

- [ ] **Step 1: Write failing action parsing, role scope, cleanup, and route tests**

Test the stable multipart fields:

```js
const form = new FormData();
form.set('siteId', '41');
form.set('expectedVersion', '7');
form.set('action', 'record_installation');
form.set('quantities', JSON.stringify([{ equipmentTypeId: 3, deliveredUnits: 2, installedUnits: 2 }]));
form.set('reason', 'Installed and photographed');
```

Assert missing/oversized/unsupported evidence returns `422/413/415`, ordinary technician reads only its assigned sites, manager cannot inspect another team, technician cannot inspect/close, operations cannot approve inspection, manager cannot close, admin override without reason returns `422`, RPC role denial maps to `403`, stale version to `409`, missing prerequisites to `422`, and uploaded objects are deleted when the RPC fails.

- [ ] **Step 2: Run focused tests and confirm they fail**

```bash
node --test edge-api/test/projectExecutionContract.test.js edge-api/test/projectExecutionService.test.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js
```

Expected: FAIL on missing parser/action/task route.

- [ ] **Step 3: Implement action orchestration without client-selected stages**

The parser must return:

```js
{
  siteId: 41,
  expectedVersion: 7,
  action: 'record_installation',
  quantities: [{ equipmentTypeId: 3, deliveredUnits: 2, installedUnits: 2 }],
  publicNote: '',
  internalNote: '',
  reason: 'Installed and photographed',
  evidenceKind: 'installation_photo',
  visibility: 'internal',
  idempotencyKey: '4d8e1d20-3ad4-4ae2-a46d-39ff251ba084',
  files: [],
}
```

Derive allowed actions by role only for early UX rejection, recheck scope with adapter reads, hash/upload files, call the RPC once, and delete every newly uploaded object on any persistence failure. Keep the legacy transition route during compatibility, but route it through the wrapper RPC and mark it deprecated in response headers.

- [ ] **Step 4: Run focused and full Worker checks**

```bash
node --test edge-api/test/projectExecutionContract.test.js edge-api/test/projectExecutionService.test.js edge-api/test/supabaseAdapter.test.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run
```

Expected: all pass; dry-run names Staging bindings only.

- [ ] **Step 5: Commit the Worker action slice**

```bash
git add edge-api/src/services/projectExecutionContract.js edge-api/src/services/projectExecutionService.js edge-api/src/db/supabaseAdapter.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/test
git commit -m "feat: expose role-bound project actions"
```

### Task 7: Build the operations execution, inspection, closure, and school-detail screens

**Files:**
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/services/projectsApi.test.js`
- Modify: `frontend/src/pages/ProjectExecutionPanel.jsx`
- Modify: `frontend/src/pages/ProjectExecutionPanel.test.jsx`
- Create: `frontend/src/pages/ProjectInspectionPanel.jsx`
- Create: `frontend/src/pages/ProjectInspectionPanel.test.jsx`
- Create: `frontend/src/pages/ProjectSchoolPage.jsx`
- Create: `frontend/src/pages/ProjectSchoolPage.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.css`
- Modify: `frontend/src/App.js`

**Interfaces:**
- Consumes: Task 6 action/read endpoints.
- Produces: `executeAction(projectId, payload)`, operations/admin assignment queue, manager inspection/correction queue, operations/admin closure queue, and route `/admin/projects/:projectId/schools/:siteId`.

- [ ] **Step 1: Write failing action visibility and school-detail tests**

```jsx
render(<ProjectInspectionPanel role="technician" projectId={5} lang="en" />);
expect(screen.queryByRole('button', { name: 'Approve inspection' })).not.toBeInTheDocument();
expect(screen.queryByRole('button', { name: 'Close school' })).not.toBeInTheDocument();
```

Add manager approval/correction cases, operations close-only-after-inspected, admin override requiring reason, quantity validation per equipment type, evidence requirements, `409` comparison refresh, and a school page containing baseline/actual lines, evidence, event history, blocker, assignment, stage, and next permitted action.

- [ ] **Step 2: Run focused frontend tests and confirm they fail**

```bash
npm --prefix frontend test -- --runInBand --runTestsByPath src/services/projectsApi.test.js src/pages/ProjectExecutionPanel.test.jsx src/pages/ProjectInspectionPanel.test.jsx src/pages/ProjectSchoolPage.test.jsx src/pages/ProjectWorkspace.test.jsx
```

Expected: FAIL on missing panels/routes and old `nextStage` payload.

- [ ] **Step 3: Implement queues and action dialogs from server-provided capabilities**

Submit actions as multipart with UUID idempotency keys:

```js
const payload = {
  siteId: site.id,
  expectedVersion: site.execution.version,
  action: 'close_site',
  quantities: site.equipment.map((line) => ({ equipmentTypeId: line.equipmentTypeId, acceptedUnits: line.acceptedUnits })),
  reason,
  evidence,
  idempotencyKey: crypto.randomUUID(),
};
await coreRepository.projects.executeAction(projectId, payload);
```

Use explicit filters for area, team, assignee, stage, blocker, equipment type, and scheduled date. Render comfortable desktop rows, responsive cards below the project breakpoint, text plus icons for status, and sticky action bars that do not cover content.

- [ ] **Step 4: Verify focused UI, full frontend, and build**

```bash
npm --prefix frontend test -- --runInBand --runTestsByPath src/services/projectsApi.test.js src/pages/ProjectExecutionPanel.test.jsx src/pages/ProjectInspectionPanel.test.jsx src/pages/ProjectSchoolPage.test.jsx src/pages/ProjectWorkspace.test.jsx
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
```

Expected: all pass.

- [ ] **Step 5: Commit the internal execution UI slice**

```bash
git add frontend/src/services/projectsApi.js frontend/src/services/projectsApi.test.js frontend/src/pages/ProjectExecutionPanel.jsx frontend/src/pages/ProjectExecutionPanel.test.jsx frontend/src/pages/ProjectInspectionPanel.jsx frontend/src/pages/ProjectInspectionPanel.test.jsx frontend/src/pages/ProjectSchoolPage.jsx frontend/src/pages/ProjectSchoolPage.test.jsx frontend/src/pages/ProjectWorkspace.jsx frontend/src/pages/ProjectWorkspace.test.jsx frontend/src/pages/ProjectWorkspace.css frontend/src/App.js
git commit -m "feat: add project execution control screens"
```

### Task 8: Give manager and technician separate, correctly scoped project workspaces

**Files:**
- Modify: `frontend/src/pages/TechnicianManagerProjects.jsx`
- Modify: `frontend/src/pages/TechnicianManagerProjects.test.jsx`
- Create: `frontend/src/pages/TechnicianProjectTasks.jsx`
- Create: `frontend/src/pages/TechnicianProjectTasks.test.jsx`
- Modify: `frontend/src/pages/TechnicianWorkspace.jsx`
- Modify: `frontend/src/pages/TechnicianWorkspace.test.jsx`
- Modify: `frontend/src/utils/workspaceNavigation.js`
- Modify: `frontend/src/utils/workspaceNavigation.test.js`
- Modify: `frontend/src/App.js`

**Interfaces:**
- Consumes: Task 6 technician task endpoint and Task 7 action API.
- Produces: manager queues limited to led teams, ordinary-technician `Project tasks` navigation, and assigned-school delivery/install/correction dialogs without manager data.

- [ ] **Step 1: Write failing scope and navigation tests**

```jsx
render(<TechnicianProjectTasks lang="en" />);
expect(await screen.findByText('Project tasks')).toBeInTheDocument();
expect(screen.queryByText('Installation teams')).not.toBeInTheDocument();
expect(screen.queryByRole('button', { name: 'Approve inspection' })).not.toBeInTheDocument();
```

Assert manager bulk assignment only offers linked team members, ordinary technicians receive no team/member payload, search is submitted rather than automatic, action cards display map/date/equipment counts, and correction reasons are visible only to the assigned technician.

- [ ] **Step 2: Run focused tests and verify they fail**

```bash
npm --prefix frontend test -- --runInBand --runTestsByPath src/pages/TechnicianManagerProjects.test.jsx src/pages/TechnicianProjectTasks.test.jsx src/pages/TechnicianWorkspace.test.jsx src/utils/workspaceNavigation.test.js
```

Expected: FAIL because the technician project-task surface is absent and manager view still uses the legacy stage list.

- [ ] **Step 3: Implement scoped workspaces and remove legacy stage controls**

Manager tabs are `Unassigned to member`, `Today`, `Blocked`, `Inspection`, and `Correction`. Technician cards expose only `confirm_delivery`, `record_installation`, and `resubmit_correction` when returned by the server. Preserve the ordinary service-order workspace unchanged and load project tasks only when the project route/tab is active.

```js
const TECHNICIAN_PROJECT_ACTIONS = new Set(['confirm_delivery', 'record_installation', 'resubmit_correction']);
const visibleActions = (site.capabilities?.actions || [])
  .filter((action) => TECHNICIAN_PROJECT_ACTIONS.has(action));
```

- [ ] **Step 4: Verify role surfaces and frontend build**

```bash
npm --prefix frontend test -- --runInBand --runTestsByPath src/pages/TechnicianManagerProjects.test.jsx src/pages/TechnicianProjectTasks.test.jsx src/pages/TechnicianWorkspace.test.jsx src/utils/workspaceNavigation.test.js
npm --prefix frontend run lint
npm --prefix frontend run build
```

Expected: all pass.

- [ ] **Step 5: Commit the technician role slice**

```bash
git add frontend/src/pages/TechnicianManagerProjects.jsx frontend/src/pages/TechnicianManagerProjects.test.jsx frontend/src/pages/TechnicianProjectTasks.jsx frontend/src/pages/TechnicianProjectTasks.test.jsx frontend/src/pages/TechnicianWorkspace.jsx frontend/src/pages/TechnicianWorkspace.test.jsx frontend/src/utils/workspaceNavigation.js frontend/src/utils/workspaceNavigation.test.js frontend/src/App.js
git commit -m "feat: separate project manager and technician tasks"
```

### Task 9: Add one authoritative progress and reporting read model

**Files:**
- Create: `supabase/migrations/20260825104500_project_reporting_reads.sql`
- Create: `edge-api/test/projectReportingMigration.test.js`
- Create: `edge-api/src/services/projectReportingService.js`
- Create: `edge-api/test/projectReportingService.test.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Modify: `edge-api/test/supabaseAdapter.test.js`
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/test/routeMatcher.test.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/test/routeHandlers.test.js`
- Modify: `edge-api/src/services/applicationService.js`

**Interfaces:**
- Consumes: published baselines and equipment execution facts.
- Produces: backend-only `read_project_progress(p_project_id, p_scope jsonb)`, internal `GET /api/projects/:id/reports/progress`, customer-safe adapter projection, and CSV export from the same rows.

- [ ] **Step 1: Write failing formula, grouping, limit, and privacy tests**

```js
assert.match(sql, /closed_school_count[^;]+baseline_school_count/is);
assert.match(sql, /accepted_unit_count[^;]+baseline_unit_count/is);
assert.match(sql, /project_area_id/i);
assert.match(sql, /equipment_type_id/i);
assert.doesNotMatch(customerPayload, /internalNote|actorUserId|technicianName|objectKey/);
```

Test zero denominators return `0`, accepted units never exceed baseline, all project/area/team/school/equipment totals reconcile, page size defaults to `50` and caps at `100`, and customer scope requires active `project_customer_access`.

- [ ] **Step 2: Run focused tests and verify they fail**

```bash
node --test edge-api/test/projectReportingMigration.test.js edge-api/test/projectReportingService.test.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js
```

Expected: FAIL on missing migration/service/routes.

- [ ] **Step 3: Implement reporting SQL, service, adapter, and CSV projection**

Return integer facts plus consistent rounded percentages:

```js
{
  scope: { projectId: 5, areaId: null, teamId: null, equipmentTypeId: null },
  schools: { baseline: 120, closed: 48, percentage: 40 },
  equipment: { baseline: 730, delivered: 410, installed: 350, accepted: 300, percentage: 41.1 },
  breakdowns: { areas: [], teams: [], equipmentTypes: [] },
  milestones: [],
  blockers: [],
  generatedAt: '2026-08-25T12:00:00.000Z',
}
```

Use one SQL aggregation contract for JSON and CSV. CSV columns are project code, area, school code, baseline school state, equipment code/name, baseline/delivered/installed/accepted units, stage, blocker, and last update. Apply customer-safe projection before serialization.

- [ ] **Step 4: Run reporting and full Worker verification**

```bash
node --test edge-api/test/projectReportingMigration.test.js edge-api/test/projectReportingService.test.js edge-api/test/supabaseAdapter.test.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js
npm --prefix edge-api test
npm --prefix edge-api run lint
```

Expected: all pass.

- [ ] **Step 5: Commit the reporting backend slice**

```bash
git add supabase/migrations/20260825104500_project_reporting_reads.sql edge-api/src/services/projectReportingService.js edge-api/src/db/supabaseAdapter.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/src/services/applicationService.js edge-api/test
git commit -m "feat: add authoritative project progress reads"
```

### Task 10: Build overview, reports, and customer-safe project visibility

**Files:**
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/services/projectsApi.test.js`
- Create: `frontend/src/utils/projectProgress.js`
- Create: `frontend/src/utils/projectProgress.test.js`
- Create: `frontend/src/pages/ProjectOverviewPanel.jsx`
- Create: `frontend/src/pages/ProjectOverviewPanel.test.jsx`
- Create: `frontend/src/pages/ProjectReportsPanel.jsx`
- Create: `frontend/src/pages/ProjectReportsPanel.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.test.jsx`
- Modify: `frontend/src/pages/CustomerPortal.jsx`
- Modify: `frontend/src/pages/CustomerPortal.test.jsx`
- Modify: `frontend/src/components/customer/CustomerFile.jsx`
- Create: `frontend/src/components/customer/CustomerFile.test.jsx`
- Modify: `frontend/src/pages/ProjectCustomerAccessPanel.jsx`
- Modify: `frontend/src/pages/ProjectCustomerAccessPanel.test.jsx`

**Interfaces:**
- Consumes: Task 9 internal/customer report payloads and existing project customer access.
- Produces: dual-metric overview, filtered report/export surface, customer portal project dashboard, and customer-service linked-project summary.

- [ ] **Step 1: Write failing metric, privacy, export, and permission tests**

```js
expect(calculateProjectProgress({ baselineSchools: 3, closedSchools: 1, baselineUnits: 8, acceptedUnits: 3 })).toEqual({
  schoolPercentage: 33.3,
  equipmentPercentage: 37.5,
});
```

Assert overview shows both labels, filters change the report request, export uses the same submitted filters, customer sees only active linked projects/client evidence, customer service sees a safe summary but no write action, and customer-access UI manages linkage only rather than embedding account creation.

- [ ] **Step 2: Run focused frontend tests and verify they fail**

```bash
npm --prefix frontend test -- --runInBand --runTestsByPath src/services/projectsApi.test.js src/utils/projectProgress.test.js src/pages/ProjectOverviewPanel.test.jsx src/pages/ProjectReportsPanel.test.jsx src/pages/ProjectWorkspace.test.jsx src/pages/CustomerPortal.test.jsx src/components/customer/CustomerFile.test.jsx src/pages/ProjectCustomerAccessPanel.test.jsx
```

Expected: FAIL on missing utilities/panels and old single-metric customer summary.

- [ ] **Step 3: Implement shared metrics and safe role projections**

`calculateProjectProgress` accepts integer facts, clamps invalid values to zero, rounds to one decimal with `Math.round(value * 10) / 10`, and never derives accepted units from installed units. Internal overview shows project/area/equipment breakdowns and risks; customer portal omits internal notes, actor IDs, technician identities, object keys, unpublished evidence, and administrative actions.

```js
export function calculateProjectProgress({ baselineSchools, closedSchools, baselineUnits, acceptedUnits }) {
  const ratio = (done, total) => total > 0
    ? Math.round((Math.min(Math.max(done, 0), total) / total) * 1000) / 10
    : 0;
  return {
    schoolPercentage: ratio(Number(closedSchools), Number(baselineSchools)),
    equipmentPercentage: ratio(Number(acceptedUnits), Number(baselineUnits)),
  };
}
```

- [ ] **Step 4: Verify frontend tests, localization, and build**

```bash
npm --prefix frontend test -- --runInBand --runTestsByPath src/services/projectsApi.test.js src/utils/projectProgress.test.js src/pages/ProjectOverviewPanel.test.jsx src/pages/ProjectReportsPanel.test.jsx src/pages/ProjectWorkspace.test.jsx src/pages/CustomerPortal.test.jsx src/components/customer/CustomerFile.test.jsx src/pages/ProjectCustomerAccessPanel.test.jsx
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
```

Expected: all pass.

- [ ] **Step 5: Commit the reporting UI slice**

```bash
git add frontend/src/services/projectsApi.js frontend/src/services/projectsApi.test.js frontend/src/utils/projectProgress.js frontend/src/utils/projectProgress.test.js frontend/src/pages/ProjectOverviewPanel.jsx frontend/src/pages/ProjectOverviewPanel.test.jsx frontend/src/pages/ProjectReportsPanel.jsx frontend/src/pages/ProjectReportsPanel.test.jsx frontend/src/pages/ProjectWorkspace.jsx frontend/src/pages/ProjectWorkspace.test.jsx frontend/src/pages/CustomerPortal.jsx frontend/src/pages/CustomerPortal.test.jsx frontend/src/components/customer/CustomerFile.jsx frontend/src/components/customer/CustomerFile.test.jsx frontend/src/pages/ProjectCustomerAccessPanel.jsx frontend/src/pages/ProjectCustomerAccessPanel.test.jsx
git commit -m "feat: show project progress by school and equipment"
```

### Task 11: Finish the role-based workspace shell and responsive visual system

**Files:**
- Modify: `frontend/src/pages/ProjectWorkspace.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.css`
- Modify: `frontend/src/index.css`
- Modify: `frontend/src/App.js`
- Modify: `frontend/src/utils/workspaceNavigation.js`
- Modify: `frontend/src/utils/workspaceNavigation.test.js`

**Interfaces:**
- Consumes: Tasks 4, 7, 8, and 10 panels.
- Produces: final tab registry `overview`, `configuration`, `registry`, `execution`, `inspection`, `changes`, `reports`, `customers-audit`, with role-specific subsets and stable deep links.

- [ ] **Step 1: Write failing tab, keyboard, direction, and laptop/mobile tests**

Test these exact permissions:

```js
expect(projectSections('admin')).toEqual(['overview', 'configuration', 'registry', 'execution', 'inspection', 'changes', 'reports', 'customers-audit']);
expect(projectSections('operations_manager')).toEqual(['overview', 'configuration', 'registry', 'execution', 'inspection', 'changes', 'reports']);
expect(projectSections('customer')).toEqual(['overview', 'reports']);
```

Render at 1366x768 and 390x844 in component tests using matching media queries. Assert sidebar collapse control, visible focus, `aria-current`, non-color status text, 44px interactive targets, Arabic `dir="rtl"`, English `dir="ltr"`, and no horizontal page overflow.

- [ ] **Step 2: Run focused shell tests and confirm they fail**

```bash
npm --prefix frontend test -- --runInBand --runTestsByPath src/pages/ProjectWorkspace.test.jsx src/utils/workspaceNavigation.test.js
```

Expected: FAIL because the final registry and responsive behavior are incomplete.

- [ ] **Step 3: Implement the compact shell and responsive tables/cards**

Use one permission registry rather than conditionals scattered across panels. Keep project identity and alerts compact, collapse the sidebar at laptop widths, render tab navigation as a scrollable landmark, convert operational tables into cards below `760px`, preserve submitted filters, and add loading/error/empty states to every panel.

```js
const PROJECT_SECTIONS = Object.freeze({
  admin: ['overview', 'configuration', 'registry', 'execution', 'inspection', 'changes', 'reports', 'customers-audit'],
  operations_manager: ['overview', 'configuration', 'registry', 'execution', 'inspection', 'changes', 'reports'],
  customer: ['overview', 'reports'],
});

export const projectSections = (role) => PROJECT_SECTIONS[role] || [];
```

- [ ] **Step 4: Run full frontend verification**

```bash
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
```

Expected: every command passes.

- [ ] **Step 5: Commit the workspace visual slice**

```bash
git add frontend/src/pages/ProjectWorkspace.jsx frontend/src/pages/ProjectWorkspace.test.jsx frontend/src/pages/ProjectWorkspace.css frontend/src/index.css frontend/src/App.js frontend/src/utils/workspaceNavigation.js frontend/src/utils/workspaceNavigation.test.js
git commit -m "feat: finish responsive project workspaces"
```

### Task 12: Scope file uploaders and expose project-specific access audit

**Files:**
- Modify: `edge-api/src/services/projectSiteImportService.js`
- Create: `edge-api/src/services/projectAccessService.js`
- Create: `edge-api/test/projectAccessService.test.js`
- Modify: `edge-api/test/projectSiteImportService.test.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Modify: `edge-api/test/supabaseAdapter.test.js`
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/test/routeMatcher.test.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/test/routeHandlers.test.js`
- Modify: `frontend/src/pages/ProjectSchoolRegistry.jsx`
- Modify: `frontend/src/pages/ProjectSchoolRegistry.test.jsx`
- Create: `frontend/src/pages/ProjectAccessAuditPanel.jsx`
- Create: `frontend/src/pages/ProjectAccessAuditPanel.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.test.jsx`

**Interfaces:**
- Consumes: Task 1 `project_uploader_access`, existing import preview/commit flow, existing global audit service, and Task 11 permission registry.
- Produces: scoped `excel_uploader` preview-only access, admin-managed uploader grants, project-filtered audit reads, matching `projectsApi` methods, and a complete `customers-audit` panel.

- [ ] **Step 1: Write failing uploader authorization and project-audit tests**

Test that an active linked `excel_uploader` can preview and read its preview issues for project 5, receives `403` for project 6, receives `403` on commit for every project, and cannot read configuration/execution/audit. Test admin grant/revoke and project audit filtering. In React, assert the uploader sees file selection/validation/reconciliation but no commit button, while admin sees customer/uploader access and audit entries limited to the selected project. Add a deterministic Staging seed account with role/workspace role `excel_uploader`, email from `E2E_EXCEL_UPLOADER_EMAIL` or the Staging-only default, and password from `E2E_EXCEL_UPLOADER_PASSWORD` or the existing shared Staging password.

- [ ] **Step 2: Run focused Worker and frontend tests and confirm they fail**

```bash
node --test edge-api/test/projectSiteImportService.test.js edge-api/test/supabaseAdapter.test.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js
npm --prefix frontend test -- --runInBand --runTestsByPath src/services/projectsApi.test.js src/pages/ProjectSchoolRegistry.test.jsx src/pages/ProjectAccessAuditPanel.test.jsx src/pages/ProjectWorkspace.test.jsx
```

Expected: FAIL because `excel_uploader` is excluded from project preview and the scoped access/audit panel does not exist.

- [ ] **Step 3: Implement preview-only uploader scope and project audit reads**

Split the current shared role constant into exact capabilities:

```js
const PREVIEW_ROLES = Object.freeze(['admin', 'operations_manager', 'excel_uploader']);
const COMMIT_ROLES = Object.freeze(['admin', 'operations_manager']);
```

For `excel_uploader`, call `projectImports.hasUploaderAccess(projectId, actorId)` before reading multipart bytes; do not authorize by role alone. Add exact routes `GET /api/projects/:id/uploader-access`, `PUT /api/projects/:id/uploader-access`, and `GET /api/projects/:id/audit?page=1&pageSize=50&action=` through `projectAccessService.js`; all three are admin-only and the maximum audit page size is `100`. The PUT body is `{ userId, status: 'active' | 'revoked', expectedVersion }`. Filter audit rows by the structured project identifier, not free-text search. Render the registry in preview-only mode and the access/audit panel from server-returned capabilities.

- [ ] **Step 4: Run focused and full verification**

```bash
node --test edge-api/test/projectSiteImportService.test.js edge-api/test/projectAccessService.test.js edge-api/test/supabaseAdapter.test.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js tests/seed-staging-e2e.test.js
npm --prefix frontend test -- --runInBand --runTestsByPath src/services/projectsApi.test.js src/pages/ProjectSchoolRegistry.test.jsx src/pages/ProjectAccessAuditPanel.test.jsx src/pages/ProjectWorkspace.test.jsx
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix frontend run test:ci
npm --prefix frontend run lint
npm --prefix frontend run build
```

Expected: all pass.

- [ ] **Step 5: Commit uploader and audit scope**

```bash
git add edge-api/src/services/projectSiteImportService.js edge-api/src/services/projectAccessService.js edge-api/src/services/applicationService.js edge-api/src/db/supabaseAdapter.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/test frontend/src/services/projectsApi.js frontend/src/services/projectsApi.test.js frontend/src/pages/ProjectSchoolRegistry.jsx frontend/src/pages/ProjectSchoolRegistry.test.jsx frontend/src/pages/ProjectAccessAuditPanel.jsx frontend/src/pages/ProjectAccessAuditPanel.test.jsx frontend/src/pages/ProjectWorkspace.jsx frontend/src/pages/ProjectWorkspace.test.jsx scripts/seed-staging-e2e.mjs tests/seed-staging-e2e.test.js
git commit -m "feat: scope project uploads and audit access"
```

### Task 13: Document the final contracts and compatibility window

**Files:**
- Modify: `ARCHITECTURE.md`
- Modify: `API.md`
- Modify: `DATABASE.md`
- Modify: `docs/E2E_TESTING.md`
- Create: `tests/project-domain-documentation.test.js`
- Create: `tests/staging-project-domain.spec.js`

**Interfaces:**
- Consumes: implemented routes, schema, response types, and role matrix from Tasks 1-12.
- Produces: canonical documentation and a single cross-role Staging acceptance specification.

- [ ] **Step 1: Write failing documentation and E2E-presence assertions**

Create `tests/project-domain-documentation.test.js` with these exact assertions:

```js
for (const term of ['project_configuration_versions', 'execute_project_site_action', 'Idempotency-Key', 'schoolPercentage', 'equipmentPercentage', 'correction_required']) {
  assert.ok(combinedDocs.includes(term), `${term} missing from canonical docs`);
}
```

Create Playwright tests named `admin publishes configuration`, `uploader previews but cannot commit`, `technician records delivery and installation`, `manager returns and approves inspection`, `operations closes inspected school`, `customer sees safe dual progress`, `approved change preserves historical baseline`, and `project roles survive session reload`. Capture Arabic/English screenshots at 1366x768 and 390x844 from these real-data journeys.

- [ ] **Step 2: Run the documentation test and Playwright listing**

```bash
node --test tests/project-domain-documentation.test.js
npx playwright test tests/staging-project-domain.spec.js --list
```

Expected: documentation assertion fails before docs are updated; Playwright lists all five journeys without loading secrets.

- [ ] **Step 3: Update canonical documentation from actual code**

Document route methods/paths, request/response JSON, multipart fields, error mapping, role matrix, version/idempotency semantics, private evidence lifecycle, tables/RPC grants, fixed-type backfill, compatibility transition route, rollback boundaries, optional uploader-specific E2E variables with shared-password fallback, and the explicit Production prohibition. The E2E spec must source credentials from environment variables and must not contain emails or passwords as literals.

- [ ] **Step 4: Run documentation, Worker, and frontend verification**

```bash
node --test tests/project-domain-documentation.test.js
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
```

Expected: all pass.

- [ ] **Step 5: Commit documentation and acceptance tests**

```bash
git add ARCHITECTURE.md API.md DATABASE.md docs/E2E_TESTING.md tests/project-domain-documentation.test.js tests/staging-project-domain.spec.js
git commit -m "docs: define unified project release contract"
```

### Task 14: Apply migrations and prove the complete workflow on guarded Staging

**Files:**
- Verification only: no source file changes expected.
- Evidence output: ignored Playwright/report artifacts under `artifacts/`.

**Interfaces:**
- Consumes: Tasks 1-13 and ignored `.env.e2e` values.
- Produces: verified Staging migration parity, advisors, authenticated role matrix, real workflow evidence, and a relocked or explicitly approved open Staging state.

- [ ] **Step 1: Prove environment identity and create a recoverable database checkpoint**

Run read-only identity checks first:

```bash
export PATH=/home/bob/.nvm/versions/node/v24.18.1/bin:$PATH
test "$(git branch --show-current)" = "agent/project-workspace-staging"
test "$(tr -d '\n' < supabase/.temp/project-ref)" = "dfxmvsydcjabmlkzmsru"
npm run ops:staging-gate:remote
supabase migration list --linked
project_backup_dir="$(mktemp -d)"
BACKUP_DIR="$project_backup_dir" npm run ops:backup
project_backup_file="$(find "$project_backup_dir" -maxdepth 1 -type f -name '*.dump' -size +0c -print -quit)"
test -n "$project_backup_file"
pg_restore --list "$project_backup_file" >/dev/null
```

Expected: every resolved Supabase/Worker/frontend identifier is Staging, no Production ref appears, the remote gate passes, and `pg_restore --list` proves the fresh out-of-worktree backup is readable. Record the backup path privately without exposing credentials.

- [ ] **Step 2: Apply only pending Staging migrations and verify parity/advisors**

Run:

```bash
supabase db push --linked --dry-run
supabase db push --linked
supabase migration list --linked
supabase db lint --linked --level warning
```

Before the non-dry command, inspect that only `20260825100000`, `20260825101500`, `20260825102500`, `20260825103000`, and `20260825104500` are pending. Expected after application: local/remote migration parity and no newly introduced security or performance advisor finding. Stop and relock Staging if any Production identifier resolves or any migration outside this plan is unexpectedly pending.

- [ ] **Step 3: Push the reviewed candidate and invoke the protected Staging release gate**

```bash
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
git push origin agent/project-workspace-staging
gh workflow run staging-release-gate.yml --ref agent/project-workspace-staging
gh run list --workflow staging-release-gate.yml --branch agent/project-workspace-staging --limit 1
```

Expected: local gates pass and the protected workflow starts for the exact reviewed commit. The workflow deploys only `tarkeeb-pro-edge-api-staging` and `tarkeeb-pro-frontend-staging`, first locked with `APP_ENABLED=false`, validates isolated bindings, temporarily opens Staging, runs authenticated E2E, then always relocks or restores the captured versions. No Production traffic or resource may appear.

- [ ] **Step 4: Watch the protected run and verify its authenticated cross-role evidence**

Run:

```bash
project_run_id="$(gh run list --workflow staging-release-gate.yml --branch agent/project-workspace-staging --limit 1 --json databaseId --jq '.[0].databaseId')"
test -n "$project_run_id"
gh run watch "$project_run_id" --exit-status
gh run view "$project_run_id" --log
npm run staging:wait:locked -- --consecutive=5
```

Expected evidence: admin creates two areas and three equipment types and publishes a baseline; uploader previews but cannot commit; operations assigns schools/teams; technician delivers/installs with evidence; manager requires correction then approves inspection; operations closes; customer sees correct school/equipment progress; an approved change preserves history; session reload/refresh works; Arabic/English laptop/mobile screenshots are captured; every negative role attempt returns the agreed denial; final Staging state is five consecutive locked `503` responses.

- [ ] **Step 5: Record Staging state and commit no generated artifacts**

Run `git status --short` and confirm no environment, screenshot, trace, report, build, or backup file is staged. Confirm the workflow artifact is sanitized and the tested candidate is the active locked Staging version. Do not deploy or migrate Production.

### Task 15: Retire compatibility writes after every Staging client uses explicit actions

**Files:**
- Create: `supabase/migrations/20260825110000_retire_legacy_project_execution_writes.sql`
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `edge-api/src/services/projectExecutionService.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Modify: `edge-api/test/projectExecutionService.test.js`
- Modify: `edge-api/test/routeMatcher.test.js`
- Modify: `edge-api/test/routeHandlers.test.js`
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/services/projectsApi.test.js`
- Modify: `API.md`
- Modify: `DATABASE.md`

**Interfaces:**
- Consumes: successful Task 14 evidence proving no Staging caller uses `nextStage` or fixed-type writes.
- Produces: explicit actions as the only execution-write contract; stable `equipment_type_id` as the only equipment write key; historical legacy values remain readable.

- [ ] **Step 1: Write failing retirement tests**

Assert `/api/projects/5/execution/transition` no longer matches, `transitionExecutionSite` is absent from the frontend API, no Worker call invokes `transition_project_site_execution`, and database privileges on the wrapper are revoked from `service_role`. Add a migration assertion that all target rows have non-null `equipment_type_id` before the legacy write constraint is removed.

- [ ] **Step 2: Run focused tests and confirm compatibility is still present**

```bash
node --test edge-api/test/projectExecutionService.test.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js
npm --prefix frontend test -- --runInBand --runTestsByPath src/services/projectsApi.test.js
```

Expected: FAIL because compatibility routes/methods remain after Task 14.

- [ ] **Step 3: Remove legacy HTTP/RPC writes without deleting history**

Drop execute privilege then drop the wrapper function, remove the legacy Worker route/handler/adapter method, remove the frontend client method, and change the old fixed equipment code column to read-only compatibility data. Do not delete or rewrite old events, evidence, targets, plan versions, imports, or audit rows.

```sql
revoke all on function public.transition_project_site_execution(bigint, bigint, integer, text, text, text, jsonb, bigint, jsonb)
  from public, anon, authenticated, service_role;
drop function public.transition_project_site_execution(bigint, bigint, integer, text, text, text, jsonb, bigint, jsonb);

comment on column public.project_site_equipment_targets.equipment_type_code is
  'Legacy read-only source code retained for historical rows; new writes use equipment_type_id.';
```

- [ ] **Step 4: Apply the retirement to guarded Staging and run complete verification again**

```bash
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
git diff --check
git push origin agent/project-workspace-staging
gh workflow run staging-release-gate.yml --ref agent/project-workspace-staging
gh run list --workflow staging-release-gate.yml --branch agent/project-workspace-staging --limit 1
```

Inspect the protected workflow's migration dry-run before its apply step and require that `20260825110000` is the only pending migration. Then run:

```bash
project_run_id="$(gh run list --workflow staging-release-gate.yml --branch agent/project-workspace-staging --limit 1 --json databaseId --jq '.[0].databaseId')"
test -n "$project_run_id"
gh run watch "$project_run_id" --exit-status
npm run staging:wait:locked -- --consecutive=5
```

Require migration parity, a passing cross-role journey, five final locked responses, and no caller reference to `nextStage`.

- [ ] **Step 5: Commit compatibility retirement**

```bash
git add supabase/migrations/20260825110000_retire_legacy_project_execution_writes.sql edge-api/src edge-api/test frontend/src/services/projectsApi.js frontend/src/services/projectsApi.test.js API.md DATABASE.md
git commit -m "refactor: retire legacy project execution writes"
```

Production deployment remains a separate owner-approved operation after a fresh backup, migration review, preview of Arabic/English and RTL/LTR surfaces, rollback rehearsal, and explicit approval for that exact Production release.
