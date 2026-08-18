# Project Planning and Command Center Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the imported school source into a deterministic, versioned area plan and a project command center that exposes deadline risk, parallel work waves, and decisions requiring manager approval.

**Architecture:** A pure Worker planning engine computes conservative and opportunity scenarios from the latest committed school source, project dates, working calendar, available teams, and area constraints. Supabase stores the mutable planning profile separately from immutable plan versions; service-role-only RPCs persist proposals and atomically approve one version. React renders the approved/proposed comparison and command-center summary without calculating business results in the browser.

**Tech Stack:** Cloudflare Worker ES modules, Supabase Postgres/RLS/RPC, React 18, Jest, Node test runner, Playwright.

## Global Constraints

- Complete the school registry/import plan before this plan; planning requires a committed source revision.
- Production Supabase ref `ebpdlfweiojtqwrragzc` must not be read or mutated.
- Staging Supabase ref is `dfxmvsydcjabmlkzmsru`; verify `supabase/.temp/project-ref` before every remote database command.
- Official planning defaults are 7 window units and 4 split units per team-day.
- Opportunity display uses 8 window units and 5 split units per team-day and never becomes the approved baseline automatically.
- Committed productivity may be changed only to integer values within window `[7,8]` and split `[4,5]`, with a reason of at least 10 trimmed characters when it differs from 7/4.
- Calculations are deterministic and explainable; no generative model makes operational decisions.
- One approved plan version is active per project; approving a new version supersedes the old version atomically.
- Source, plan, and execution remain separate. This phase does not create teams, assign schools, or alter service orders.
- Only `admin` and `operations_manager` may read or mutate project planning through the Worker.
- Browser roles have no direct database access; all exposed tables use RLS with deny-by-default grants.

---

## File Map

- `supabase/migrations/20260818160000_project_planning_versions.sql`: profiles, plan versions/items, constraints, indexes, RLS, grants.
- `supabase/migrations/20260818161000_project_plan_rpcs.sql`: proposal persistence and atomic approval/supersession RPCs.
- `edge-api/src/services/projectPlanningEngine.js`: working-day calendar, load, wave packing, dates, slack, risk, reason codes.
- `edge-api/src/services/projectPlanningService.js`: profile/proposal/version/approval/command-center API behavior.
- `edge-api/src/db/supabaseAdapter.js`: planning profile, source snapshot, versions, and command-center reads.
- `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`, `edge-api/src/services/applicationService.js`: planning route composition.
- `frontend/src/services/projectsApi.js`, `frontend/src/services/api.js`, `frontend/src/repositories/coreRepository.js`: planning browser client.
- `frontend/src/pages/ProjectPlanningPanel.jsx`: assumptions, proposal generation, version comparison, approval.
- `frontend/src/pages/ProjectCommandCenter.jsx`: executive metrics, risks, decisions, area table, parallel waves.
- `frontend/src/pages/ProjectWorkspace.jsx`, `frontend/src/pages/ProjectWorkspace.css`: primary command-center layout and sections.
- `edge-api/test/projectPlanningEngine.test.js`, `edge-api/test/projectPlanningService.test.js`: engine/service tests.
- `edge-api/test/projectPlanningMigration.test.js`, `edge-api/test/projectPlanRpcMigration.test.js`: schema/RPC contract tests.
- `frontend/src/pages/ProjectPlanningPanel.test.jsx`, `frontend/src/pages/ProjectCommandCenter.test.jsx`: UI behavior and RTL/LTR tests.
- `tests/staging-project-command-center.spec.js`: authenticated proposal/approval/source-stale Staging flow.
- `ARCHITECTURE.md`, `API.md`, `DATABASE.md`: canonical planning contracts.

### Task 1: Create planning profile and immutable plan version schema

**Files:**
- Create: `supabase/migrations/20260818160000_project_planning_versions.sql`
- Create: `edge-api/test/projectPlanningMigration.test.js`

**Interfaces:**
- Consumes: `projects`, `project_areas`, `project_site_imports`, `users`.
- Produces: `project_planning_profiles`, `project_plan_versions`, `project_area_plan_items`.

- [ ] **Step 1: Write the failing schema contract test**

```js
it("stores constrained profiles and immutable version snapshots", () => {
  for (const table of ["project_planning_profiles", "project_plan_versions", "project_area_plan_items"]) {
    assert.match(sql, new RegExp(`create table public\\.${table}`));
  }
  assert.match(sql, /window_units_per_team_day[\s\S]*between 7 and 8/i);
  assert.match(sql, /split_units_per_team_day[\s\S]*between 4 and 5/i);
  assert.match(sql, /status[\s\S]*draft[\s\S]*proposed[\s\S]*approved[\s\S]*superseded/i);
  assert.match(sql, /where status = 'approved'/i);
  assert.doesNotMatch(sql, /alter table\s+public\.service_orders/i);
});
```

- [ ] **Step 2: Run the test and verify the missing migration failure**

Run: `node --test edge-api/test/projectPlanningMigration.test.js`

Expected: FAIL with `ENOENT`.

- [ ] **Step 3: Add profile and version tables**

```sql
create table public.project_planning_profiles (
  project_id bigint primary key references public.projects(id) on delete cascade,
  window_units_per_team_day smallint not null default 7 check (window_units_per_team_day between 7 and 8),
  split_units_per_team_day smallint not null default 4 check (split_units_per_team_day between 4 and 5),
  working_iso_weekdays smallint[] not null default '{1,2,3,4,7}',
  non_working_dates date[] not null default '{}',
  mobilization_working_days smallint not null default 1 check (mobilization_working_days between 0 and 30),
  risk_buffer_percent numeric(5,2) not null default 15 check (risk_buffer_percent between 0 and 100),
  available_team_count integer not null check (available_team_count between 1 and 1000),
  plan_start_date date not null,
  required_completion_date date not null,
  productivity_change_reason text not null default '',
  version integer not null default 1 check (version > 0),
  updated_by_user_id bigint references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (required_completion_date >= plan_start_date),
  check (working_iso_weekdays <@ array[1,2,3,4,5,6,7]::smallint[]),
  check ((window_units_per_team_day = 7 and split_units_per_team_day = 4)
    or char_length(btrim(productivity_change_reason)) >= 10)
);

create table public.project_plan_versions (
  id bigint generated by default as identity primary key,
  project_id bigint not null references public.projects(id) on delete restrict,
  version_number integer not null check (version_number > 0),
  status text not null check (status in ('draft','proposed','approved','superseded')),
  source_revision integer not null check (source_revision > 0),
  source_import_id uuid not null references public.project_site_imports(id) on delete restrict,
  profile_version integer not null check (profile_version > 0),
  assumptions_json jsonb not null,
  plan_start_date date not null,
  expected_completion_date date not null,
  opportunity_completion_date date not null,
  required_completion_date date not null,
  risk_level text not null check (risk_level in ('blocked','red','amber','green')),
  reason_codes jsonb not null default '[]'::jsonb,
  total_team_days integer not null check (total_team_days >= 0),
  created_by_user_id bigint references public.users(id) on delete set null,
  approved_by_user_id bigint references public.users(id) on delete set null,
  approval_reason text not null default '',
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  unique (project_id, version_number)
);

create unique index idx_project_plan_versions_one_approved
  on public.project_plan_versions(project_id) where status = 'approved';

create table public.project_area_plan_items (
  id bigint generated by default as identity primary key,
  project_id bigint not null,
  plan_version_id bigint not null,
  project_area_id bigint not null,
  window_team_days numeric(12,2) not null check (window_team_days >= 0),
  split_team_days numeric(12,2) not null check (split_team_days >= 0),
  buffered_team_days integer not null check (buffered_team_days >= 0),
  recommended_team_count integer not null check (recommended_team_count >= 0),
  approved_team_count integer not null check (approved_team_count >= 0),
  parallel_wave integer not null check (parallel_wave > 0),
  proposed_start_date date not null,
  proposed_completion_date date not null,
  approved_start_date date,
  approved_completion_date date,
  slack_working_days integer not null,
  risk_level text not null check (risk_level in ('blocked','red','amber','green')),
  reason_codes jsonb not null default '[]'::jsonb,
  unique (plan_version_id, project_area_id),
  foreign key (project_id, plan_version_id) references public.project_plan_versions(project_id, id) on delete cascade,
  foreign key (project_id, project_area_id) references public.project_areas(project_id, id) on delete restrict
);
```

Add the needed composite unique constraint on `project_plan_versions(project_id,id)`, indexes for project/status/version and wave ordering, updated-at trigger for profile, RLS/revokes/grants, and sequence grants.

- [ ] **Step 4: Run the schema test**

Run: `node --test edge-api/test/projectPlanningMigration.test.js`

Expected: PASS.

- [ ] **Step 5: Commit the schema**

```bash
git add supabase/migrations/20260818160000_project_planning_versions.sql edge-api/test/projectPlanningMigration.test.js
git commit -m "feat: add project planning version schema"
```

### Task 2: Add proposal persistence and atomic approval RPCs

**Files:**
- Create: `supabase/migrations/20260818161000_project_plan_rpcs.sql`
- Create: `edge-api/test/projectPlanRpcMigration.test.js`

**Interfaces:**
- Consumes: Task 1 schema and global `audit_logs`.
- Produces: `create_project_plan_proposal(bigint,integer,integer,uuid,jsonb,jsonb,bigint,jsonb)` and `approve_project_plan(bigint,bigint,integer,jsonb,text,bigint,jsonb)`.

- [ ] **Step 1: Write failing atomicity/security tests**

```js
it("persists proposals and supersedes approval in one transaction", () => {
  assert.match(sql, /create or replace function public\.create_project_plan_proposal/i);
  assert.match(sql, /create or replace function public\.approve_project_plan/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /set status = 'superseded'/i);
  assert.match(sql, /set status = 'approved'/i);
  assert.match(sql, /insert into public\.audit_logs/i);
});

it("is service-role-only with an empty search path", () => {
  assert.match(sql, /security invoker/gi);
  assert.match(sql, /set search_path = ''/gi);
  assert.match(sql, /revoke all on function[\s\S]*from anon, authenticated/gi);
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `node --test edge-api/test/projectPlanRpcMigration.test.js`

Expected: FAIL with `ENOENT`.

- [ ] **Step 3: Implement proposal persistence with source/profile conflict checks**

```sql
select source_revision into v_source_revision
from public.projects where id = p_project_id for update;
select version into v_profile_version
from public.project_planning_profiles where project_id = p_project_id for update;

if v_source_revision is distinct from p_expected_source_revision then
  raise exception using errcode = '40001', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
end if;
if v_profile_version is distinct from p_expected_profile_version then
  raise exception using errcode = '40001', message = 'PROJECT_PROFILE_VERSION_CONFLICT';
end if;
```

Assign `version_number = coalesce(max(version_number),0)+1` under the project lock, insert the immutable proposal and every area item, and write `project_plan_proposed` to `audit_logs`.

- [ ] **Step 4: Implement atomic approval and supersession**

```sql
select * into v_candidate
from public.project_plan_versions
where id = p_plan_version_id and project_id = p_project_id
for update;

if v_candidate.status <> 'proposed' then
  raise exception using errcode = '23514', message = 'PLAN_NOT_PROPOSED';
end if;
if v_candidate.source_revision <> v_current_source_revision then
  raise exception using errcode = '40001', message = 'PLAN_SOURCE_STALE';
end if;

update public.project_plan_versions
set status = 'superseded'
where project_id = p_project_id and status = 'approved';

update public.project_plan_versions
set status = 'approved', approved_by_user_id = p_actor_user_id,
    approval_reason = btrim(p_approval_reason), approved_at = now()
where id = p_plan_version_id;
```

Require a non-empty approval reason when any area overrides proposed teams/dates. Apply overrides to `approved_*` fields inside the same function and insert `project_plan_approved` audit metadata containing only IDs, version, dates, teams, and reason codes.

- [ ] **Step 5: Run the RPC test**

Run: `node --test edge-api/test/projectPlanRpcMigration.test.js`

Expected: PASS.

- [ ] **Step 6: Commit the RPCs**

```bash
git add supabase/migrations/20260818161000_project_plan_rpcs.sql edge-api/test/projectPlanRpcMigration.test.js
git commit -m "feat: add atomic project plan lifecycle RPCs"
```

### Task 3: Build the deterministic planning engine

**Files:**
- Create: `edge-api/src/services/projectPlanningEngine.js`
- Create: `edge-api/test/projectPlanningEngine.test.js`

**Interfaces:**
- Consumes: `buildProjectPlan({profile, areas, sourceRevision, sourceImportId})` where each area has exact window/split totals and optional date/parallel constraints.
- Produces: `{summary, areaItems}` with conservative/opportunity dates, waves, team-days, risks, and stable reason codes.

- [ ] **Step 1: Write failing load and productivity tests**

```js
it("uses 7/4 for official load and 8/5 only for opportunity", () => {
  const plan = buildProjectPlan({
    profile: baseProfile({ availableTeamCount: 2, riskBufferPercent: 0 }),
    sourceRevision: 1, sourceImportId: "import-1",
    areas: [{ id: 11, code: "JED", sortOrder: 1, windowUnits: 14, splitUnits: 8, readiness: "ready" }],
  });
  assert.equal(plan.areaItems[0].windowTeamDays, 2);
  assert.equal(plan.areaItems[0].splitTeamDays, 2);
  assert.equal(plan.areaItems[0].bufferedTeamDays, 4);
  assert.equal(plan.summary.assumptions.opportunityWindowRate, 8);
  assert.equal(plan.summary.assumptions.opportunitySplitRate, 5);
});
```

- [ ] **Step 2: Write failing calendar, wave, and risk tests**

```js
it("packs parallel areas without exceeding available teams", () => {
  const plan = buildProjectPlan({ profile: baseProfile({ availableTeamCount: 3 }), areas: threeAreas, sourceRevision: 1, sourceImportId: "i" });
  for (const wave of groupByWave(plan.areaItems)) {
    assert.ok(wave.reduce((sum, item) => sum + item.recommendedTeamCount, 0) <= 3);
  }
});

it("marks deadline misses red with a stable reason", () => {
  const plan = buildProjectPlan({ profile: shortDeadlineProfile, areas: largeArea, sourceRevision: 1, sourceImportId: "i" });
  assert.equal(plan.summary.riskLevel, "red");
  assert.ok(plan.summary.reasonCodes.includes("deadline_miss"));
});
```

Cover ISO weekdays, excluded dates, mobilization days, leap dates, same input producing deep-equal output, blocked missing source/profile, amber inside risk buffer, fixed `parallelGroupCode`, and deterministic tie-breaking by `sortOrder`, load descending, then area ID.

- [ ] **Step 3: Run tests and verify missing exports**

Run: `node --test edge-api/test/projectPlanningEngine.test.js`

Expected: FAIL with module-not-found.

- [ ] **Step 4: Implement pure calendar and load helpers**

```js
export function calculateAreaLoad(area, profile, opportunity = false) {
  const windowRate = opportunity ? 8 : profile.windowUnitsPerTeamDay;
  const splitRate = opportunity ? 5 : profile.splitUnitsPerTeamDay;
  const windowTeamDays = Number(area.windowUnits || 0) / windowRate;
  const splitTeamDays = Number(area.splitUnits || 0) / splitRate;
  const rawTeamDays = windowTeamDays + splitTeamDays;
  return {
    windowTeamDays,
    splitTeamDays,
    bufferedTeamDays: Math.ceil(rawTeamDays * (1 + profile.riskBufferPercent / 100)),
  };
}

export function isWorkingDate(isoDate, profile) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const isoWeekday = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
  return profile.workingIsoWeekdays.includes(isoWeekday)
    && !profile.nonWorkingDates.includes(isoDate);
}
```

- [ ] **Step 5: Implement deterministic wave packing**

Compute horizon working days, then `recommendedTeamCount = min(availableTeamCount, max(1, ceil(bufferedTeamDays / horizonDays)))`. Sort ready areas, honor an explicit non-empty `parallelGroupCode` as a same-wave preference when capacity allows, and greedily fill the current wave without exceeding team capacity. The wave completion is the maximum member completion; the next wave starts on the next working date.

```js
for (const area of sortedAreas) {
  const teams = recommendTeams(area.bufferedTeamDays, horizonDays, profile.availableTeamCount);
  if (currentWave.teamCount + teams > profile.availableTeamCount) {
    waves.push(currentWave);
    currentWave = makeWave(currentWave.number + 1, nextWorkingDate(currentWave.completionDate, profile));
  }
  currentWave.add(scheduleArea(area, teams, profile));
}
```

- [ ] **Step 6: Implement risk and reason codes**

```js
export function classifyRisk({ blockedReasons, expectedCompletionDate, requiredCompletionDate, slackWorkingDays, mobilizationWorkingDays }) {
  if (blockedReasons.length) return { riskLevel: "blocked", reasonCodes: blockedReasons };
  if (expectedCompletionDate > requiredCompletionDate) return { riskLevel: "red", reasonCodes: ["deadline_miss"] };
  if (slackWorkingDays <= mobilizationWorkingDays) return { riskLevel: "amber", reasonCodes: ["deadline_buffer_thin"] };
  return { riskLevel: "green", reasonCodes: [] };
}
```

Use only these initial reason codes: `missing_source`, `source_variance`, `missing_productivity`, `team_shortage`, `deadline_miss`, `deadline_buffer_thin`, `manual_parallel_constraint`.

- [ ] **Step 7: Run focused tests**

Run: `node --test edge-api/test/projectPlanningEngine.test.js`

Expected: PASS.

- [ ] **Step 8: Commit the planning engine**

```bash
git add edge-api/src/services/projectPlanningEngine.js edge-api/test/projectPlanningEngine.test.js
git commit -m "feat: add deterministic project planning engine"
```

### Task 4: Implement planning profile and proposal service

**Files:**
- Create: `edge-api/src/services/projectPlanningService.js`
- Create: `edge-api/test/projectPlanningService.test.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`

**Interfaces:**
- Consumes: Task 2 RPCs, Task 3 engine, and committed source aggregates from phase A.
- Produces: `getProfile`, `updateProfile`, `createProposal`, `listVersions`, `approveVersion`, `getCommandCenter`.

- [ ] **Step 1: Write failing validation/conflict tests**

```js
it("requires a reason when committed productivity is raised", async () => {
  const response = await service.updateProfile(jsonRequest({
    expectedVersion: 1, windowUnitsPerTeamDay: 8, splitUnitsPerTeamDay: 5,
    productivityChangeReason: "short",
  }), "7", env);
  assert.equal(response.status, 400);
});

it("blocks proposal when source totals are unresolved", async () => {
  store.getPlanningContext = async () => ({ project: { source_revision: 0 }, latestImport: null });
  const response = await service.createProposal(request, "7", env);
  assert.equal(response.status, 422);
  assert.deepEqual(response.data.reasonCodes, ["missing_source"]);
});
```

Also cover both authorized roles, invalid dates/weekdays/teams/rates, profile/source `409`, proposal snapshot equality, stale approval `409`, invalid override `422`, and command-center no-plan state.

- [ ] **Step 2: Run tests and verify missing service**

Run: `node --test edge-api/test/projectPlanningService.test.js`

Expected: FAIL with module-not-found.

- [ ] **Step 3: Add adapter methods with exact projections**

```js
projectPlanning: {
  getProfile: (projectId) => first("project_planning_profiles", { select: PROFILE_COLUMNS, project_id: `eq.${projectId}` }),
  upsertProfile: (payload) => request("project_planning_profiles", {
    method: "POST", params: { on_conflict: "project_id" },
    headers: { Prefer: "resolution=merge-duplicates,return=representation" }, body: payload,
  }),
  getContext: async (projectId) => Promise.all([
    first("projects", { select: "id,source_revision,installation_start_date,target_completion_date", id: `eq.${projectId}` }),
    first("project_site_imports", { select: IMPORT_COLUMNS, project_id: `eq.${projectId}`, status: "eq.committed", order: "source_revision.desc" }),
    all("project_areas", { select: AREA_COLUMNS, project_id: `eq.${projectId}`, order: "sort_order.asc,id.asc", limit: "200" }),
    all("project_area_targets", { select: TARGET_COLUMNS, project_id: `eq.${projectId}`, limit: "1000" }),
    all("project_sites", {
      select: "id,project_area_id,source_presence_status,project_site_equipment_targets(equipment_type_code,planned_unit_count)",
      project_id: `eq.${projectId}`, source_presence_status: "eq.present", limit: "5000",
    }),
  ]),
  createProposal: (payload) => request("rpc/create_project_plan_proposal", { method: "POST", body: payload }),
  approve: (payload) => request("rpc/approve_project_plan", { method: "POST", body: payload }),
  listVersions: ({ projectId, limit, offset }) => request("project_plan_versions", {
    params: {
      select: "id,project_id,version_number,status,source_revision,source_import_id,profile_version,assumptions_json,plan_start_date,expected_completion_date,opportunity_completion_date,required_completion_date,risk_level,reason_codes,total_team_days,approval_reason,created_at,approved_at",
      project_id: `eq.${Number(projectId)}`,
      order: "version_number.desc", limit: String(limit), offset: String(offset),
    },
    headers: { Prefer: "count=exact" },
  }),
  listVersionItems: (planVersionIds) => request("project_area_plan_items", {
    params: {
      select: "id,project_id,plan_version_id,project_area_id,window_team_days,split_team_days,buffered_team_days,recommended_team_count,approved_team_count,parallel_wave,proposed_start_date,proposed_completion_date,approved_start_date,approved_completion_date,slack_working_days,risk_level,reason_codes",
      plan_version_id: `in.(${planVersionIds.map(Number).join(",")})`,
      order: "plan_version_id.desc,parallel_wave.asc,project_area_id.asc",
      limit: "2000",
    },
  }),
}
```

- [ ] **Step 4: Implement optimistic profile update**

Validate the current version before writing; send PostgREST filters `project_id=eq.${projectId}` and `version=eq.${expectedVersion}`, then write `version: expectedVersion + 1`. If zero rows return, respond `409`. Default a missing profile from project installation/target dates, 7/4, Sunday-Thursday ISO weekdays `[7,1,2,3,4]`, 15% buffer, one mobilization day, but keep it incomplete until `availableTeamCount` is entered.

- [ ] **Step 5: Implement proposal generation and persistence**

```js
const context = await store.getContext(projectId);
const readiness = validatePlanningContext(context);
if (readiness.reasonCodes.length) {
  return json({ message: "Project plan is not ready", reasonCodes: readiness.reasonCodes }, 422, request, env);
}
const proposal = buildProjectPlan(toEngineInput(context));
const saved = await store.createProposal(toProposalRpcPayload({ proposal, actor, context }));
return json(mapPlanVersion(saved), 201, request, env);
```

Area unit totals come from the latest committed source rows/equipment targets, not `project_area_targets`, while reconciliation warnings remain reason codes.

- [ ] **Step 6: Implement list, approve, and command-center DTOs**

Approval body is `{planVersionId, expectedSourceRevision, overrides, approvalReason}`. Command center returns:

```js
{
  project, source: { revision, isNewerThanApprovedPlan, schoolCount, windowUnits, splitUnits },
  profile: { version, availableTeamCount, committedRates: { window: 7, split: 4 }, opportunityRates: { window: 8, split: 5 } },
  approvedPlan, latestProposal,
  decisions: [{ code, severity, messageKey, areaId: null }],
  areaRows, waves,
}
```

Never compose translated decision prose in the Worker; return stable `messageKey` plus numeric context.

- [ ] **Step 7: Run service and full Worker tests**

Run: `node --test edge-api/test/projectPlanningService.test.js edge-api/test/projectPlanningEngine.test.js`

Expected: PASS.

Run: `npm --prefix edge-api test`

Expected: PASS.

- [ ] **Step 8: Commit the planning service**

```bash
git add edge-api/src/services/projectPlanningService.js edge-api/src/db/supabaseAdapter.js edge-api/test/projectPlanningService.test.js
git commit -m "feat: add project planning lifecycle service"
```

### Task 5: Wire planning routes and browser API

**Files:**
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `edge-api/test/routeMatcher.test.js`
- Modify: `edge-api/test/routeHandlers.test.js`
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/services/api.js`
- Modify: `frontend/src/repositories/coreRepository.js`
- Modify: `frontend/src/services/projectsApi.test.js`

**Interfaces:**
- Consumes: Task 4 service methods.
- Produces profile/proposal/version/approval/command-center HTTP and browser contracts.

- [ ] **Step 1: Add failing route cases**

```js
["GET", "/api/projects/42/planning-profile", "projectPlanningProfileGet", { id: "42" }],
["PUT", "/api/projects/42/planning-profile", "projectPlanningProfileUpdate", { id: "42" }],
["POST", "/api/projects/42/plans/propose", "projectPlanPropose", { id: "42" }],
["GET", "/api/projects/42/plans", "projectPlansList", { id: "42" }],
["POST", "/api/projects/42/plans/approve", "projectPlanApprove", { id: "42" }],
["GET", "/api/projects/42/command-center", "projectCommandCenter", { id: "42" }],
```

- [ ] **Step 2: Run route tests and verify failure**

Run: `node --test edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js`

Expected: FAIL because routes/handlers are missing.

- [ ] **Step 3: Add patterns before the generic project route and compose handlers**

```js
{ id: "projectPlanningProfileGet", method: "GET", pattern: /^\/api\/projects\/([^/]+)\/planning-profile$/ },
{ id: "projectPlanningProfileUpdate", method: "PUT", pattern: /^\/api\/projects\/([^/]+)\/planning-profile$/ },
{ id: "projectPlanPropose", method: "POST", pattern: /^\/api\/projects\/([^/]+)\/plans\/propose$/ },
{ id: "projectPlansList", method: "GET", pattern: /^\/api\/projects\/([^/]+)\/plans$/ },
{ id: "projectPlanApprove", method: "POST", pattern: /^\/api\/projects\/([^/]+)\/plans\/approve$/ },
{ id: "projectCommandCenter", method: "GET", pattern: /^\/api\/projects\/([^/]+)\/command-center$/ },
```

Forward `url` to list/command-center reads and `request,id,env` to mutations.

- [ ] **Step 4: Add browser and repository methods**

```js
getPlanningProfile: (id) => apiClient.get(`/projects/${encodeURIComponent(String(id))}/planning-profile`),
updatePlanningProfile: (id, payload) => apiClient.put(`/projects/${encodeURIComponent(String(id))}/planning-profile`, payload),
proposePlan: (id) => apiClient.post(`/projects/${encodeURIComponent(String(id))}/plans/propose`, {}),
listPlans: (id, params) => apiClient.get(`/projects/${encodeURIComponent(String(id))}/plans`, { params }),
approvePlan: (id, payload) => apiClient.post(`/projects/${encodeURIComponent(String(id))}/plans/approve`, payload),
getCommandCenter: (id) => apiClient.get(`/projects/${encodeURIComponent(String(id))}/command-center`),
```

- [ ] **Step 5: Run Worker/frontend API tests**

Run: `node --test edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js`

Expected: PASS.

Run: `CI=true npm --prefix frontend test -- --watchAll=false --runTestsByPath src/services/projectsApi.test.js`

Expected: PASS.

- [ ] **Step 6: Commit route and client wiring**

```bash
git add edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/src/services/applicationService.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js frontend/src/services/projectsApi.js frontend/src/services/projectsApi.test.js frontend/src/services/api.js frontend/src/repositories/coreRepository.js
git commit -m "feat: expose project planning APIs"
```

### Task 6: Build planning assumptions, comparison, and approval UI

**Files:**
- Create: `frontend/src/pages/ProjectPlanningPanel.jsx`
- Create: `frontend/src/pages/ProjectPlanningPanel.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.css`

**Interfaces:**
- Consumes: Task 5 planning repository methods.
- Produces: profile editor, proposal generation, approved-vs-proposed comparison, override reason, approval action.

- [ ] **Step 1: Write failing conservative-rate and approval tests**

```jsx
it('shows conservative defaults and labels opportunity separately', async () => {
  renderPanel({ profile: { windowUnitsPerTeamDay: 7, splitUnitsPerTeamDay: 4 } });
  expect(container.textContent).toContain('7 window units / team / day');
  expect(container.textContent).toContain('4 split units / team / day');
  expect(container.textContent).toContain('Opportunity: 8 window, 5 split');
});

it('requires a reason for productivity or area overrides', async () => {
  renderPanel();
  await selectRate('Window productivity', '8');
  expect(button('Save assumptions')).toBeDisabled();
  await typeInto('Reason for productivity change', 'Measured pilot performance');
  expect(button('Save assumptions')).not.toBeDisabled();
});
```

Add Arabic assertions for the same distinction and for stale-source/409 recovery.

- [ ] **Step 2: Run tests and verify missing component**

Run: `CI=true npm --prefix frontend test -- --watchAll=false --runTestsByPath src/pages/ProjectPlanningPanel.test.jsx`

Expected: FAIL with module-not-found.

- [ ] **Step 3: Implement profile form with versioned save**

```js
const DEFAULT_FORM = {
  windowUnitsPerTeamDay: 7,
  splitUnitsPerTeamDay: 4,
  workingIsoWeekdays: [7, 1, 2, 3, 4],
  nonWorkingDates: [],
  mobilizationWorkingDays: 1,
  riskBufferPercent: 15,
  availableTeamCount: '',
  planStartDate: '',
  requiredCompletionDate: '',
  productivityChangeReason: '',
  expectedVersion: 0,
};
```

On `409`, refetch profile and preserve the user's unsaved form in memory, then show a compare/reapply message. Do not silently overwrite the current profile.

- [ ] **Step 4: Implement proposal comparison and approval**

Render side-by-side summary dates/risks, then an area table with load, proposed/approved teams, wave, dates, slack, and reasons. Any edit to teams/dates sets `hasOverrides`; disable approval until `approvalReason.trim()` is non-empty. On approval success, refetch plans and command center.

- [ ] **Step 5: Add accessible responsive styling**

Use logical CSS properties, visible focus, `aria-live` for save/proposal/approval results, non-color risk labels, and horizontal table overflow below 900px.

- [ ] **Step 6: Run focused tests**

Run: `CI=true npm --prefix frontend test -- --watchAll=false --runTestsByPath src/pages/ProjectPlanningPanel.test.jsx`

Expected: PASS.

- [ ] **Step 7: Commit the planning panel**

```bash
git add frontend/src/pages/ProjectPlanningPanel.jsx frontend/src/pages/ProjectPlanningPanel.test.jsx frontend/src/pages/ProjectWorkspace.jsx frontend/src/pages/ProjectWorkspace.css
git commit -m "feat: add project planning approval workspace"
```

### Task 7: Make the command center the project detail entry view

**Files:**
- Create: `frontend/src/pages/ProjectCommandCenter.jsx`
- Create: `frontend/src/pages/ProjectCommandCenter.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.css`

**Interfaces:**
- Consumes: `getCommandCenter(projectId)` DTO from Task 4/5.
- Produces: executive project landing view with deadline, risk, decisions, areas, waves, and source-stale alert.

- [ ] **Step 1: Write failing command-center priority tests**

```jsx
it('leads with deadline risk and required decisions', async () => {
  renderCommandCenter(redFixture);
  const text = container.textContent;
  expect(text.indexOf('Deadline risk')).toBeLessThan(text.indexOf('Area plan'));
  expect(text).toContain('Expected completion');
  expect(text).toContain('Decisions required today');
  expect(text).toContain('Deadline missed');
});

it('warns when source revision is newer than the approved plan', async () => {
  renderCommandCenter(staleSourceFixture);
  expect(container.textContent).toContain('A newer school source requires a new plan');
  expect(button('Generate updated plan')).toBeTruthy();
});
```

Verify unique schools and planning allocations have different labels, wave team totals are shown, and Arabic RTL output maps every reason code.

- [ ] **Step 2: Run tests and verify missing component**

Run: `CI=true npm --prefix frontend test -- --watchAll=false --runTestsByPath src/pages/ProjectCommandCenter.test.jsx src/pages/ProjectWorkspace.test.jsx`

Expected: FAIL.

- [ ] **Step 3: Implement executive metrics and decision mapping**

```js
const DECISION_LABELS = {
  missing_source: { ar: 'استيراد سجل المدارس واعتماده', en: 'Import and commit the school registry' },
  source_variance: { ar: 'مراجعة فرق كميات المصدر', en: 'Review source quantity variance' },
  missing_productivity: { ar: 'إكمال افتراضات الإنتاجية', en: 'Complete productivity assumptions' },
  team_shortage: { ar: 'زيادة الفرق أو تعديل التسلسل', en: 'Add teams or change sequencing' },
  deadline_miss: { ar: 'الخطة تتجاوز الموعد المطلوب', en: 'Plan exceeds required deadline' },
  deadline_buffer_thin: { ar: 'الهامش الزمني ضعيف', en: 'Deadline buffer is thin' },
  manual_parallel_constraint: { ar: 'قيد توازٍ يدوي يؤثر على الخطة', en: 'Manual parallel constraint affects the plan' },
};
```

Unknown codes render the code safely rather than disappearing.

- [ ] **Step 4: Implement area and wave views**

The area table columns are area, school count, window/split units, team-days, approved/recommended teams, wave, dates, slack, and risk. The wave view shows parallel areas and total teams; it must never imply school-to-team assignment.

- [ ] **Step 5: Make command center the default detail view**

Keep sections for `command`, `schools`, and `planning` in local URL search state (`?section=command`). Project navigation links preserve the role-specific base path. The first load defaults to command center; no extra route is required in `App.js`.

- [ ] **Step 6: Run focused and full frontend tests**

Run: `CI=true npm --prefix frontend test -- --watchAll=false --runTestsByPath src/pages/ProjectCommandCenter.test.jsx src/pages/ProjectWorkspace.test.jsx`

Expected: PASS.

Run: `npm --prefix frontend run test:ci`

Expected: PASS.

- [ ] **Step 7: Commit command center UI**

```bash
git add frontend/src/pages/ProjectCommandCenter.jsx frontend/src/pages/ProjectCommandCenter.test.jsx frontend/src/pages/ProjectWorkspace.jsx frontend/src/pages/ProjectWorkspace.test.jsx frontend/src/pages/ProjectWorkspace.css
git commit -m "feat: add project command center"
```

### Task 8: Update canonical docs and run all local gates

**Files:**
- Modify: `ARCHITECTURE.md`
- Modify: `API.md`
- Modify: `DATABASE.md`

**Interfaces:**
- Consumes: Tasks 1-7 implemented contracts.
- Produces: aligned documentation and local verification evidence.

- [ ] **Step 1: Document exact planning contracts**

Add the six endpoints, request/status bodies, profile optimistic version, immutable plan lifecycle, reason-code catalog, 7/4 official defaults, 8/5 opportunity scenario, wave algorithm boundary, and no-execution-assignment statement.

- [ ] **Step 2: Verify documentation terms**

Run: `rg -n "7.*window|4.*split|8.*window|5.*split|source revision|approved plan|superseded|command center" ARCHITECTURE.md API.md DATABASE.md`

Expected: every planning invariant is represented and no text says opportunity rates are the automatic baseline.

- [ ] **Step 3: Run required Worker gates**

```bash
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run
```

Expected: all exit 0.

- [ ] **Step 4: Run required frontend gates**

```bash
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
```

Expected: all exit 0.

- [ ] **Step 5: Commit documentation**

```bash
git add ARCHITECTURE.md API.md DATABASE.md
git commit -m "docs: document project planning command center"
```

### Task 9: Verify planning lifecycle on Staging and relock

**Files:**
- Create: `tests/staging-project-command-center.spec.js`
- Modify: `scripts/seed-staging-e2e.mjs`
- Modify: `tests/seed-staging-e2e.test.js`

**Interfaces:**
- Consumes: completed school registry/import and planning phases.
- Produces: authenticated evidence for conservative proposal, approval, supersession, stale-source warning, and cleanup.

- [ ] **Step 1: Add Staging-only seed guards**

```js
it('guards command-center fixtures with exact staging identifiers', () => {
  assert.equal(STAGING_SUPABASE_REF, 'dfxmvsydcjabmlkzmsru');
  assert.match(STAGING_PROJECT_CODE, /^E2E-COMMAND-CENTER-/);
});
```

- [ ] **Step 2: Add the authenticated browser flow**

```js
test('proposes, approves, and detects a stale project plan', async ({ page }) => {
  await loginAsStagingAdmin(page);
  await openSeededProject(page);
  await expect(page.getByText('7 window units / team / day')).toBeVisible();
  await expect(page.getByText('4 split units / team / day')).toBeVisible();
  await page.getByRole('button', { name: 'Generate proposal' }).click();
  await page.getByRole('button', { name: 'Approve plan' }).click();
  await expect(page.getByText('Approved plan')).toBeVisible();
  await commitRefreshedSchoolSource();
  await page.reload();
  await expect(page.getByText('A newer school source requires a new plan')).toBeVisible();
});
```

Add API assertions that active approved count is exactly one and the previous approval becomes `superseded` after approving a second proposal. Cleanup is restricted to the prefixed project.

- [ ] **Step 3: Run local seed tests**

Run: `npm run test:e2e:seed`

Expected: PASS.

- [ ] **Step 4: Verify Staging identity and remote gate before mutation**

Run: `test "$(tr -d '\n' < supabase/.temp/project-ref)" = "dfxmvsydcjabmlkzmsru"`

Expected: exit 0 and no output. Stop on failure.

Run: `npm run ops:staging-gate:remote`

Expected: `ok: true` with only Staging resources.

- [ ] **Step 5: Apply Staging migrations and run parity/advisors**

Use the repository-approved database workflow after the exact ref check. Verify remote migration history includes `20260818160000` and `20260818161000`. Run Supabase security and performance advisors; any new warning attributable to this phase blocks deployment.

- [ ] **Step 6: Deploy locked Staging, enable for the bounded test, and execute E2E**

Deploy API/frontend with `APP_ENABLED=false`, complete smoke checks, enable only for the authenticated test window, then run:

```bash
npx playwright test tests/staging-project-command-center.spec.js --project=chromium
```

Expected: PASS for defaults, proposal, approval, supersession, stale source, and cleanup.

- [ ] **Step 7: Relock Staging and confirm Production untouched**

Run: `npm run staging:wait:locked`

Expected: disabled Staging state. Record deployed Staging Worker versions and verify no Production command/resource identifier appeared.

- [ ] **Step 8: Commit the E2E harness**

```bash
git add tests/staging-project-command-center.spec.js scripts/seed-staging-e2e.mjs tests/seed-staging-e2e.test.js
git commit -m "test: verify project command center on staging"
```
