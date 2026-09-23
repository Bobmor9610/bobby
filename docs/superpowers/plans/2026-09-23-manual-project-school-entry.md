# Manual Project School Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let admins add, edit, re-quantify, deactivate, and reactivate project schools directly from the Projects UI, and let operations managers edit school details, without an Excel workbook.

**Architecture:** One `security definer` Postgres command function, `manage_project_school`, performs each operation atomically. It records a one-row "manual entry" import so every existing read keeps working, and, for quantity-affecting operations on projects that already have a published configuration, runs the existing draft → change request → approve → apply chain in the same transaction. A focused Worker service (`projectSchoolService.js` + `projectSchoolContract.js`) exposes six routes. A new React side-panel form (`ProjectSchoolForm.jsx`) is opened from the school registry and the school page. The Excel import commit becomes additive.

**Tech Stack:** Supabase Postgres (plpgsql), Cloudflare Worker (ES modules, `node:test`), React 18 (Jest via `react-scripts`/CRA test runner, `react-dom/client` + `act`), axios.

**Spec:** `docs/superpowers/specs/2026-09-23-manual-project-school-entry-design.md` (read it, including the "Planning addendum").

## Global Constraints

- Work only in the worktree `/home/bob/rentit/.worktrees/manual-project-school-entry` on branch `feature/manual-project-school-entry`. Never touch `/home/bob/rentit` (it holds unrelated uncommitted work).
- Migrations must not depend on the unapplied `20260921125344_school_operations_foundation.sql` or `20260921193000_system_owner_project_baseline_adjustment.sql` (they are not on this branch).
- Production Supabase ref `ebpdlfweiojtqwrragzc` is off-limits for any write in this plan. Staging ref is `dfxmvsydcjabmlkzmsru`. If any command resolves to the production ref, stop.
- Never print secrets; never read `.env` files wholesale.
- All new Postgres functions: `set search_path = ''`, fully schema-qualified names, `revoke all ... from public, anon, authenticated`; only `manage_project_school` is granted to `service_role`.
- Reason text: 10–1000 characters, required for `create`, `set_quantities`, `deactivate`, `reactivate`; not for `update_details`.
- Provisional ministry codes: numeric, next free value from `90001` upward per project; `site_code_provisional = true` until a real code is saved.
- Roles: admin → all operations; operations_manager → `GET` routes and `update_details` only.
- Worker writes: `Content-Type: application/json`, body ≤ 32 KB (`32 * 1024` bytes), `Idempotency-Key` header matching `/^[A-Za-z0-9][A-Za-z0-9._:-]{7,199}$/`.
- Error codes are `PROJECT_SCHOOL_*` (plus the reused `PROJECT_IDEMPOTENCY_KEY_REUSED`, `PROJECT_IDEMPOTENCY_KEY_REQUIRED`, `PROJECT_NOT_FOUND`). HTTP mapping: validation 400, role 403, missing 404, business conflicts 409.
- Match surrounding code style: double quotes in `edge-api/`, single quotes in `frontend/`, two-space indentation, no new dependencies.
- Commit after every task with a message ending in:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

## File Structure

| File | Responsibility |
| --- | --- |
| `supabase/migrations/20260923213514_project_manual_school_entry.sql` (create) | New columns, provisional-code helper, publication helper, `manage_project_school`. |
| `supabase/migrations/20260923213606_project_site_import_additive_commit.sql` (create) | Redefine `commit_project_site_import_legacy` so absent schools stay present. |
| `edge-api/test/projectManualSchoolEntryMigration.test.js` (create) | Static SQL contract tests for the first migration. |
| `edge-api/test/projectSiteImportAdditiveCommitMigration.test.js` (create) | Static SQL contract test for the second migration. |
| `edge-api/src/services/projectSchoolContract.js` (create) | Request parsing, validation, body limit, idempotency key, DTO mapping, error mapping. |
| `edge-api/test/projectSchoolContract.test.js` (create) | Contract unit tests. |
| `edge-api/src/db/supabaseAdapter.js` (modify) | New `projectSchools` store; list select adds `site_code_provisional,version`. |
| `edge-api/test/projectSchoolAdapter.test.js` (create) | Adapter request-shape tests with a stubbed `fetch`. |
| `edge-api/src/services/projectSchoolService.js` (create) | Route-level handlers: authorize, parse, call store, map errors. |
| `edge-api/test/projectSchoolService.test.js` (create) | Service tests with a fake store. |
| `edge-api/src/services/projectSiteImportService.js` (modify) | `mapSiteDto` adds `siteCodeProvisional`, `version`. |
| `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`, `edge-api/src/services/applicationService.js` (modify) | Route wiring. |
| `edge-api/src/services/projectsService.js` (modify) | Capabilities `canManageSchools`, `canEditSchoolDetails`. |
| `edge-api/test/routeMatcher.test.js`, `edge-api/test/routeHandlers.test.js`, `edge-api/test/projectsService.test.js` (modify) | Wiring and capability tests. |
| `frontend/src/services/projectsApi.js`, `frontend/src/repositories/coreRepository.js` (modify) | API client + repository methods. |
| `frontend/src/services/projectsApi.test.js` (modify) | Client tests. |
| `frontend/src/pages/ProjectSchoolForm.jsx` (create) | Create/edit side panel. |
| `frontend/src/pages/ProjectSchoolForm.test.jsx` (create) | Form tests. |
| `frontend/src/pages/ProjectSchoolRegistry.jsx` (modify) | Add button, edit buttons, provisional badge, inactive toggle, collapsed Excel section. |
| `frontend/src/pages/ProjectSchoolRegistry.test.jsx` (modify) | Registry tests. |
| `frontend/src/pages/ProjectSchoolPage.jsx` (modify) | "Edit school details" button. |
| `frontend/src/pages/ProjectWorkspace.css` (modify) | Form panel styles. |
| `API.md`, `DATABASE.md`, `ARCHITECTURE.md` (modify) | Canonical documentation. |

---

### Task 1: Database command migration

**Files:**
- Create: `supabase/migrations/20260923213514_project_manual_school_entry.sql`
- Test: `edge-api/test/projectManualSchoolEntryMigration.test.js`

**Interfaces:**
- Produces: `public.manage_project_school(p_project_id bigint, p_site_id bigint, p_command jsonb, p_expected_version integer, p_actor_user_id bigint, p_actor_role text, p_actor jsonb, p_idempotency_key text) returns jsonb` with result keys `siteId`, `siteCode`, `siteCodeProvisional`, `status`, `version`, `configurationVersionId`, `changeRequestId`.
- `p_command` shapes (camelCase keys): `create` → `{type, name, siteCode, projectAreaId, projectAreaCityId, educationOffice, address, latitude, longitude, contactName, contactPhone, engineerName, engineerPhone, supervisorName, supervisorPhone, guardName, guardPhone, notes, quantities: [{equipmentTypeId, units}], reason}`; `update_details` → same detail keys without `projectAreaId`, `quantities`, `reason`; `set_quantities` → `{type, quantities, reason}`; `deactivate` → `{type, reason}`; `reactivate` → `{type, quantities, reason}`.
- New columns `project_sites.site_code_provisional boolean`, `project_sites.version integer`.

- [ ] **Step 1: Write the failing static test**

Create `edge-api/test/projectManualSchoolEntryMigration.test.js`:

```js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const migrationUrl = new URL("../../supabase/migrations/20260923213514_project_manual_school_entry.sql", import.meta.url);
const load = async () => (await readFile(migrationUrl, "utf8")).toLowerCase();

describe("project manual school entry migration", () => {
  it("adds the provisional-code flag and optimistic version to project sites", async () => {
    const sql = await load();
    assert.match(sql, /add column site_code_provisional boolean not null default false/);
    assert.match(sql, /add column version integer not null default 1/);
    assert.match(sql, /check \(version > 0\)/);
  });

  it("defines the command function as a locked-down security definer", async () => {
    const sql = await load();
    assert.match(sql, /create or replace function public\.manage_project_school\(\s*p_project_id bigint,\s*p_site_id bigint,\s*p_command jsonb,\s*p_expected_version integer,\s*p_actor_user_id bigint,\s*p_actor_role text,\s*p_actor jsonb,\s*p_idempotency_key text\s*\)/);
    const body = sql.slice(sql.indexOf("create or replace function public.manage_project_school("));
    assert.match(body, /security definer/);
    assert.match(body, /set search_path = ''/);
    assert.match(sql, /revoke all on function public\.manage_project_school\(bigint, bigint, jsonb, integer, bigint, text, jsonb, text\)\s*from public, anon, authenticated;/);
    assert.match(sql, /grant execute on function public\.manage_project_school\(bigint, bigint, jsonb, integer, bigint, text, jsonb, text\)\s*to service_role;/);
  });

  it("keeps internal helpers off every api role", async () => {
    const sql = await load();
    assert.match(sql, /revoke all on function public\.next_project_provisional_site_code\(bigint\)\s*from public, anon, authenticated, service_role;/);
    assert.match(sql, /revoke all on function public\.publish_project_school_change\(bigint, bigint, text, text, bigint, text, jsonb, text\)\s*from public, anon, authenticated, service_role;/);
  });

  it("supports exactly the five command types with role and reason rules", async () => {
    const sql = await load();
    assert.match(sql, /v_type not in \('create', 'update_details', 'set_quantities', 'deactivate', 'reactivate'\)/);
    assert.match(sql, /v_role <> 'admin' and v_type <> 'update_details'/);
    assert.match(sql, /char_length\(v_reason\) not between 10 and 1000/);
    assert.match(sql, /project_school_access_denied/);
  });

  it("enforces idempotency, optimistic version and duplicate codes", async () => {
    const sql = await load();
    assert.match(sql, /project_command_receipts/);
    assert.match(sql, /project_idempotency_key_reused/);
    assert.match(sql, /v_site\.version <> p_expected_version/);
    assert.match(sql, /project_school_version_conflict/);
    assert.match(sql, /project_school_code_duplicate/);
  });

  it("protects executed work", async () => {
    const sql = await load();
    assert.match(sql, /project_school_quantity_below_executed/);
    assert.match(sql, /project_school_has_execution/);
    assert.match(sql, /project_school_assigned/);
    assert.match(sql, /stage <> 'unassigned'/);
  });

  it("records each structural change as a committed manual-entry import", async () => {
    const sql = await load();
    assert.match(sql, /insert into public\.project_site_imports/);
    assert.match(sql, /'manual-entry'/);
    assert.match(sql, /'committed'/);
    assert.match(sql, /gen_random_uuid\(\)/);
    assert.match(sql, /last_seen_import_id = v_import_id/);
  });

  it("publishes through the existing change-request chain and rejects drift", async () => {
    const sql = await load();
    for (const name of [
      "save_project_configuration_draft",
      "save_project_change_request_draft",
      "propose_project_configuration",
      "propose_project_change_request",
      "decide_project_change_request",
      "apply_project_change_request",
    ]) assert.match(sql, new RegExp(`public\\.${name}\\(`));
    assert.match(sql, /project_school_configuration_drift/);
    assert.match(sql, /'approved'/);
  });

  it("assigns provisional codes from 90001 upward", async () => {
    const sql = await load();
    assert.match(sql, /greatest\(90000,/);
    assert.match(sql, /site_code_provisional/);
  });

  it("writes an audit log row per command", async () => {
    const sql = await load();
    assert.match(sql, /insert into public\.audit_logs/);
    assert.match(sql, /'project_school_' \|\| v_type/);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd /home/bob/rentit/.worktrees/manual-project-school-entry && npm --prefix edge-api test -- --test-name-pattern="project manual school entry migration" 2>&1 | tail -20`
Expected: FAIL with `ENOENT` for the migration file. (If `--test-name-pattern` is not forwarded by the npm script, run `node --test edge-api/test/projectManualSchoolEntryMigration.test.js` instead.)

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20260923213514_project_manual_school_entry.sql`:

```sql
-- Manual school entry for projects. A school can be created, edited, re-quantified,
-- deactivated and reactivated from the Projects UI. Structural commands record a
-- one-row committed "manual-entry" import so every existing reader that joins
-- last_seen_import_id to a committed import keeps working, and they publish the
-- configuration through the existing change-request chain in the same transaction.

alter table public.project_sites
  add column site_code_provisional boolean not null default false,
  add column version integer not null default 1;

alter table public.project_sites
  add constraint project_sites_version_positive check (version > 0);

create or replace function public.next_project_provisional_site_code(p_project_id bigint)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_next bigint;
begin
  select greatest(90000, coalesce(max(site.site_code::bigint), 90000)) + 1
    into v_next
  from public.project_sites site
  where site.project_id = p_project_id
    and site.site_code_provisional
    and site.site_code ~ '^[0-9]{5,12}$';

  while exists (
    select 1 from public.project_sites site
    where site.project_id = p_project_id
      and lower(btrim(site.site_code)) = v_next::text
  ) loop
    v_next := v_next + 1;
  end loop;

  return v_next::text;
end;
$$;

revoke all on function public.next_project_provisional_site_code(bigint)
  from public, anon, authenticated, service_role;

create or replace function public.publish_project_school_change(
  p_project_id bigint,
  p_site_id bigint,
  p_request_type text,
  p_reason text,
  p_actor_user_id bigint,
  p_actor_role text,
  p_actor jsonb,
  p_key text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_base bigint;
  v_revision integer;
  v_areas jsonb;
  v_targets jsonb;
  v_result jsonb;
  v_config bigint;
  v_config_version integer;
  v_request bigint;
  v_request_version integer;
  v_foreign integer;
  v_prefix text := 'school:' || md5(p_key) || ':';
begin
  select id into v_base
  from public.project_configuration_versions
  where project_id = p_project_id and status = 'published';
  if v_base is null then
    return jsonb_build_object('configurationVersionId', null, 'changeRequestId', null);
  end if;

  select source_revision into v_revision from public.projects where id = p_project_id;

  select jsonb_agg(jsonb_build_object(
      'projectAreaId', area.project_area_id, 'code', area.code, 'name', area.name,
      'status', area.status, 'startDate', area.start_date,
      'targetCompletionDate', area.target_completion_date, 'teamCount', area.team_count,
      'dailyCapacity', area.daily_capacity, 'parallelGroupCode', area.parallel_group_code,
      'sortOrder', area.sort_order, 'changeStatus', 'unchanged'))
    into v_areas
  from public.project_configuration_areas area
  where area.configuration_version_id = v_base;

  select jsonb_agg(jsonb_build_object(
      'projectAreaId', target.project_area_id, 'equipmentTypeId', target.equipment_type_id,
      'unitsPerTeamDay', target.units_per_team_day, 'riskBufferPercent', target.risk_buffer_percent,
      'scheduleConstraints', target.schedule_constraints_json))
    into v_targets
  from public.project_configuration_targets target
  where target.configuration_version_id = v_base;

  -- The draft wrapper recomputes site targets from the source registry; the
  -- placeholder site-target array only satisfies its payload shape check.
  v_result := public.save_project_configuration_draft(
    p_project_id, null, 0, v_revision, p_reason, p_reason,
    coalesce(v_areas, '[]'::jsonb), coalesce(v_targets, '[]'::jsonb), '[{}]'::jsonb,
    p_actor_user_id, p_actor_role, p_actor, v_prefix || 'config');
  v_config := (v_result->>'configurationVersionId')::bigint;

  select count(*) into v_foreign
  from (
    select project_site_id, equipment_type_id, baseline_unit_count
    from public.project_configuration_site_targets
    where configuration_version_id = v_config
  ) draft
  full join (
    select project_site_id, equipment_type_id, baseline_unit_count
    from public.project_configuration_site_targets
    where configuration_version_id = v_base
  ) published using (project_site_id, equipment_type_id)
  where draft.baseline_unit_count is distinct from published.baseline_unit_count
    and project_site_id <> p_site_id;
  if v_foreign > 0 then
    raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_CONFIGURATION_DRIFT';
  end if;

  v_result := public.save_project_change_request_draft(
    p_project_id, null, 0, p_request_type, v_base, v_config, p_reason, p_reason,
    jsonb_build_object('projectSiteId', p_site_id), jsonb_build_object('projectSiteId', p_site_id),
    p_actor_user_id, p_actor_role, p_actor, v_prefix || 'change');
  v_request := (v_result->>'changeRequestId')::bigint;

  select version into v_config_version from public.project_configuration_versions where id = v_config;
  perform public.propose_project_configuration(
    p_project_id, v_config, v_config_version, null, p_reason, p_reason, '{}'::jsonb, '{}'::jsonb,
    p_actor_user_id, p_actor_role, p_actor, v_prefix || 'propose-config');

  select version into v_request_version from public.project_change_requests where id = v_request;
  perform public.propose_project_change_request(
    p_project_id, v_request, v_request_version, p_actor_user_id, p_actor_role, p_actor,
    v_prefix || 'propose-change');

  select version into v_request_version from public.project_change_requests where id = v_request;
  perform public.decide_project_change_request(
    p_project_id, v_request, v_request_version, 'approved', p_reason,
    p_actor_user_id, p_actor_role, p_actor, v_prefix || 'approve');

  select version into v_request_version from public.project_change_requests where id = v_request;
  select version into v_config_version from public.project_configuration_versions where id = v_config;
  perform public.apply_project_change_request(
    p_project_id, v_request, v_request_version, v_config_version,
    p_actor_user_id, p_actor_role, p_actor, v_prefix || 'apply');

  return jsonb_build_object('configurationVersionId', v_config, 'changeRequestId', v_request);
end;
$$;

revoke all on function public.publish_project_school_change(bigint, bigint, text, text, bigint, text, jsonb, text)
  from public, anon, authenticated, service_role;

create or replace function public.manage_project_school(
  p_project_id bigint,
  p_site_id bigint,
  p_command jsonb,
  p_expected_version integer,
  p_actor_user_id bigint,
  p_actor_role text,
  p_actor jsonb,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text := lower(btrim(coalesce(p_command->>'type', '')));
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_key text := btrim(coalesce(p_idempotency_key, ''));
  v_reason text := btrim(coalesce(p_command->>'reason', ''));
  v_command_type constant text := 'manage_project_school';
  v_payload text;
  v_fingerprint text;
  v_receipt_fingerprint text;
  v_replayed jsonb;
  v_project public.projects%rowtype;
  v_site public.project_sites%rowtype;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb;
  v_quantities jsonb := coalesce(p_command->'quantities', '[]'::jsonb);
  v_import_id uuid;
  v_revision integer;
  v_code text := btrim(coalesce(p_command->>'siteCode', ''));
  v_provisional boolean := false;
  v_area_id bigint;
  v_city_id bigint;
  v_latitude numeric;
  v_longitude numeric;
  v_item jsonb;
  v_minimum integer;
  v_request_type text;
  v_publication jsonb := jsonb_build_object('configurationVersionId', null, 'changeRequestId', null);
  v_result jsonb;
begin
  if v_type not in ('create', 'update_details', 'set_quantities', 'deactivate', 'reactivate') then
    raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_COMMAND_INVALID';
  end if;
  if char_length(v_key) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0
     or v_role not in ('admin', 'operations_manager')
     or (v_role <> 'admin' and v_type <> 'update_details')
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (actor.role = v_role or exists (
           select 1 from public.user_workspace_roles workspace_role
           where workspace_role.user_id = actor.id and workspace_role.role = v_role))
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_SCHOOL_ACCESS_DENIED';
  end if;
  if v_type <> 'update_details' and char_length(v_reason) not between 10 and 1000 then
    raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_REASON_REQUIRED';
  end if;
  if (v_type = 'create' and p_site_id is not null)
     or (v_type <> 'create' and (coalesce(p_site_id, 0) <= 0 or p_expected_version is null)) then
    raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_COMMAND_INVALID';
  end if;

  v_payload := jsonb_build_object(
    'projectId', p_project_id, 'siteId', p_site_id, 'command', p_command,
    'expectedVersion', p_expected_version, 'actorUserId', p_actor_user_id, 'actorRole', v_role
  )::text;
  -- 64 lowercase hex characters, matching the receipt and import checks.
  v_fingerprint := md5(v_payload) || md5('rentit-project-school:' || v_payload);

  select * into v_project from public.projects where id = p_project_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  select receipt.command_fingerprint, receipt.result
    into v_receipt_fingerprint, v_replayed
  from public.project_command_receipts receipt
  where receipt.project_id = p_project_id
    and receipt.actor_user_id = p_actor_user_id
    and receipt.command_type = v_command_type
    and receipt.idempotency_key = v_key;
  if found then
    if v_receipt_fingerprint is distinct from v_fingerprint then
      raise exception using errcode = 'P0001', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return v_replayed;
  end if;

  if v_type in ('create', 'set_quantities', 'reactivate') then
    if jsonb_typeof(v_quantities) <> 'array'
       or jsonb_array_length(v_quantities) not between 1 and 50
       or exists (
         select 1 from jsonb_array_elements(v_quantities) source(item)
         where jsonb_typeof(item) <> 'object'
            or jsonb_typeof(item->'equipmentTypeId') <> 'number'
            or jsonb_typeof(item->'units') <> 'number'
            or (item->>'units')::numeric <> trunc((item->>'units')::numeric)
            or (item->>'units')::numeric not between 0 and 100000
            or not exists (
              select 1 from public.project_equipment_types equipment
              where equipment.project_id = p_project_id
                and equipment.id = (item->>'equipmentTypeId')::bigint
                and equipment.status = 'active')
       )
       or (select count(*) from jsonb_array_elements(v_quantities))
          <> (select count(distinct item->>'equipmentTypeId') from jsonb_array_elements(v_quantities) source(item))
    then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_QUANTITIES_INVALID';
    end if;
  end if;

  if v_type <> 'create' then
    select * into v_site
    from public.project_sites
    where project_id = p_project_id and id = p_site_id and site_type = 'school'
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'PROJECT_SCHOOL_NOT_FOUND';
    end if;
    if v_site.version <> p_expected_version then
      raise exception using errcode = '40001', message = 'PROJECT_SCHOOL_VERSION_CONFLICT';
    end if;
    v_before := jsonb_build_object(
      'siteCode', v_site.site_code, 'siteCodeProvisional', v_site.site_code_provisional,
      'name', v_site.name, 'status', v_site.status, 'version', v_site.version,
      'projectAreaCityId', v_site.project_area_city_id,
      'baselines', (
        select coalesce(jsonb_object_agg(target.equipment_type_id::text, target.baseline_unit_count), '{}'::jsonb)
        from public.project_site_equipment_targets target
        where target.project_site_id = p_site_id));
  end if;

  if v_type in ('create', 'update_details') then
    if char_length(btrim(coalesce(p_command->>'name', ''))) not between 1 and 300 then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_NAME_REQUIRED';
    end if;
    if char_length(v_code) > 80 then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_CODE_INVALID';
    end if;
    v_area_id := case when v_type = 'create'
      then nullif(p_command->>'projectAreaId', '')::bigint
      else v_site.project_area_id end;
    if v_type = 'create' and not exists (
      select 1 from public.project_areas area
      where area.project_id = p_project_id and area.id = v_area_id
        and area.status in ('planned', 'active', 'on_hold')
    ) then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_AREA_INVALID';
    end if;
    v_city_id := nullif(p_command->>'projectAreaCityId', '')::bigint;
    if v_city_id is not null and not exists (
      select 1 from public.project_area_cities city
      where city.project_id = p_project_id and city.project_area_id = v_area_id
        and city.id = v_city_id and city.status = 'active'
    ) then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_CITY_INVALID';
    end if;
    v_latitude := nullif(p_command->>'latitude', '')::numeric;
    v_longitude := nullif(p_command->>'longitude', '')::numeric;
    if (v_latitude is null) <> (v_longitude is null)
       or v_latitude not between -90 and 90
       or v_longitude not between -180 and 180 then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_LOCATION_INVALID';
    end if;

    if v_code = '' then
      if v_type = 'create' then
        v_code := public.next_project_provisional_site_code(p_project_id);
        v_provisional := true;
      else
        v_code := v_site.site_code;
        v_provisional := v_site.site_code_provisional;
      end if;
    elsif v_type = 'update_details' and lower(v_code) = lower(btrim(v_site.site_code)) then
      v_provisional := v_site.site_code_provisional;
    else
      v_provisional := false;
    end if;

    if exists (
      select 1 from public.project_sites other
      where other.project_id = p_project_id
        and lower(btrim(other.site_code)) = lower(v_code)
        and other.id is distinct from p_site_id
    ) then
      raise exception using errcode = '23505', message = 'PROJECT_SCHOOL_CODE_DUPLICATE';
    end if;
  end if;

  if v_type = 'deactivate' then
    if v_site.status <> 'active' then
      raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_ALREADY_INACTIVE';
    end if;
    if exists (
      select 1 from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id and equipment.project_site_id = p_site_id
        and greatest(equipment.delivered_unit_count, equipment.installed_unit_count, equipment.accepted_unit_count) > 0
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_HAS_EXECUTION';
    end if;
    if exists (
      select 1 from public.project_site_executions execution
      where execution.project_id = p_project_id and execution.project_site_id = p_site_id
        and execution.stage <> 'unassigned'
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_ASSIGNED';
    end if;
  end if;

  if v_type = 'reactivate' and v_site.status <> 'inactive' then
    raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_ALREADY_ACTIVE';
  end if;

  if v_type = 'set_quantities' then
    for v_item in select value from jsonb_array_elements(v_quantities) loop
      select coalesce(max(greatest(
          equipment.delivered_unit_count, equipment.installed_unit_count, equipment.accepted_unit_count)), 0)::integer
        into v_minimum
      from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id
        and equipment.project_site_id = p_site_id
        and equipment.equipment_type_id = (v_item->>'equipmentTypeId')::bigint;
      if (v_item->>'units')::integer < v_minimum then
        raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_QUANTITY_BELOW_EXECUTED';
      end if;
    end loop;
  end if;

  if v_type <> 'update_details' then
    v_revision := v_project.source_revision + 1;
    update public.projects set source_revision = v_revision, updated_at = now() where id = p_project_id;

    insert into public.project_site_imports (
      id, project_id, file_name, content_sha256, status, source_revision,
      row_count, valid_row_count, error_count, warning_count, added_count, updated_count,
      unchanged_count, missing_count, unique_school_count, window_unit_count, split_unit_count,
      variance_reason, previewed_by_user_id, committed_by_user_id, previewed_at, expires_at, committed_at
    ) values (
      gen_random_uuid(), p_project_id, 'manual-entry', v_fingerprint, 'committed', v_revision,
      1, 1, 0, 0, case when v_type = 'create' then 1 else 0 end, case when v_type = 'create' then 0 else 1 end,
      0, 0, 1,
      coalesce((select sum((item->>'units')::integer) from jsonb_array_elements(v_quantities) source(item)
        join public.project_equipment_types equipment on equipment.id = (item->>'equipmentTypeId')::bigint
        where equipment.code = 'window'), 0),
      coalesce((select sum((item->>'units')::integer) from jsonb_array_elements(v_quantities) source(item)
        join public.project_equipment_types equipment on equipment.id = (item->>'equipmentTypeId')::bigint
        where equipment.code = 'split'), 0),
      v_reason, p_actor_user_id, p_actor_user_id, now(), now(), now()
    ) returning id into v_import_id;
  end if;

  if v_type = 'create' then
    insert into public.project_sites (
      project_id, project_area_id, project_area_city_id, site_code, site_code_provisional, site_type,
      name, address, latitude, longitude, contact_name, contact_phone,
      engineer_name, engineer_phone, supervisor_name, supervisor_phone, guard_name, guard_phone,
      notes, education_office, status, last_seen_import_id, source_presence_status,
      source_fingerprint, source_revision, version
    ) values (
      p_project_id, v_area_id, v_city_id, v_code, v_provisional, 'school',
      btrim(p_command->>'name'), left(btrim(coalesce(p_command->>'address', '')), 500), v_latitude, v_longitude,
      left(btrim(coalesce(p_command->>'contactName', '')), 200), left(btrim(coalesce(p_command->>'contactPhone', '')), 40),
      left(btrim(coalesce(p_command->>'engineerName', '')), 200), left(btrim(coalesce(p_command->>'engineerPhone', '')), 40),
      left(btrim(coalesce(p_command->>'supervisorName', '')), 200), left(btrim(coalesce(p_command->>'supervisorPhone', '')), 40),
      left(btrim(coalesce(p_command->>'guardName', '')), 200), left(btrim(coalesce(p_command->>'guardPhone', '')), 40),
      left(btrim(coalesce(p_command->>'notes', '')), 2000), left(btrim(coalesce(p_command->>'educationOffice', '')), 200),
      'active', v_import_id, 'present', '', v_revision, 1
    ) returning * into v_site;

    insert into public.project_site_equipment_targets (
      project_id, project_site_id, equipment_type_id, equipment_type_code,
      planned_unit_count, baseline_unit_count, source_import_id, source_presence_status
    )
    select p_project_id, v_site.id, equipment.id, equipment.code,
           coalesce(requested.units, 0), coalesce(requested.units, 0), v_import_id, 'present'
    from public.project_equipment_types equipment
    left join (
      select (item->>'equipmentTypeId')::bigint as equipment_type_id, (item->>'units')::integer as units
      from jsonb_array_elements(v_quantities) source(item)
    ) requested on requested.equipment_type_id = equipment.id
    where equipment.project_id = p_project_id and equipment.status = 'active';
  elsif v_type = 'update_details' then
    update public.project_sites
    set name = btrim(p_command->>'name'),
        site_code = v_code,
        site_code_provisional = v_provisional,
        project_area_city_id = v_city_id,
        education_office = left(btrim(coalesce(p_command->>'educationOffice', '')), 200),
        address = left(btrim(coalesce(p_command->>'address', '')), 500),
        latitude = v_latitude,
        longitude = v_longitude,
        contact_name = left(btrim(coalesce(p_command->>'contactName', '')), 200),
        contact_phone = left(btrim(coalesce(p_command->>'contactPhone', '')), 40),
        engineer_name = left(btrim(coalesce(p_command->>'engineerName', '')), 200),
        engineer_phone = left(btrim(coalesce(p_command->>'engineerPhone', '')), 40),
        supervisor_name = left(btrim(coalesce(p_command->>'supervisorName', '')), 200),
        supervisor_phone = left(btrim(coalesce(p_command->>'supervisorPhone', '')), 40),
        guard_name = left(btrim(coalesce(p_command->>'guardName', '')), 200),
        guard_phone = left(btrim(coalesce(p_command->>'guardPhone', '')), 40),
        notes = left(btrim(coalesce(p_command->>'notes', '')), 2000),
        version = version + 1,
        updated_at = now()
    where id = p_site_id
    returning * into v_site;
  else
    if v_type = 'deactivate' then
      update public.project_site_equipment_targets
      set planned_unit_count = 0, baseline_unit_count = 0, source_import_id = v_import_id
      where project_site_id = p_site_id;
    else
      insert into public.project_site_equipment_targets (
        project_id, project_site_id, equipment_type_id, equipment_type_code,
        planned_unit_count, baseline_unit_count, source_import_id, source_presence_status
      )
      select p_project_id, p_site_id, equipment.id, equipment.code,
             (item->>'units')::integer, (item->>'units')::integer, v_import_id, 'present'
      from jsonb_array_elements(v_quantities) source(item)
      join public.project_equipment_types equipment
        on equipment.project_id = p_project_id and equipment.id = (item->>'equipmentTypeId')::bigint
      on conflict (project_site_id, equipment_type_id) do update
      set planned_unit_count = excluded.planned_unit_count,
          baseline_unit_count = excluded.baseline_unit_count,
          source_import_id = excluded.source_import_id,
          source_presence_status = 'present';
    end if;

    update public.project_sites
    set status = case v_type when 'deactivate' then 'inactive' when 'reactivate' then 'active' else status end,
        last_seen_import_id = v_import_id,
        source_presence_status = 'present',
        source_revision = v_revision,
        version = version + 1,
        updated_at = now()
    where id = p_site_id
    returning * into v_site;
  end if;

  if v_type <> 'update_details' then
    v_request_type := case when v_type = 'set_quantities' then 'quantity' else 'site' end;
    v_publication := public.publish_project_school_change(
      p_project_id, v_site.id, v_request_type, v_reason,
      p_actor_user_id, v_role, p_actor, v_key);
  end if;

  v_after := jsonb_build_object(
    'siteCode', v_site.site_code, 'siteCodeProvisional', v_site.site_code_provisional,
    'name', v_site.name, 'status', v_site.status, 'version', v_site.version,
    'projectAreaCityId', v_site.project_area_city_id,
    'baselines', (
      select coalesce(jsonb_object_agg(target.equipment_type_id::text, target.baseline_unit_count), '{}'::jsonb)
      from public.project_site_equipment_targets target
      where target.project_site_id = v_site.id));

  v_result := jsonb_build_object(
    'siteId', v_site.id,
    'siteCode', v_site.site_code,
    'siteCodeProvisional', v_site.site_code_provisional,
    'status', v_site.status,
    'version', v_site.version,
    'configurationVersionId', v_publication->'configurationVersionId',
    'changeRequestId', v_publication->'changeRequestId');

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_school', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), v_role,
    'project_site', v_site.id::text, v_site.name,
    'project_school_' || v_type, v_before, v_after,
    jsonb_build_object(
      'projectId', p_project_id, 'reason', v_reason, 'idempotencyKey', v_key,
      'configurationVersionId', v_publication->'configurationVersionId',
      'changeRequestId', v_publication->'changeRequestId',
      'requestId', left(coalesce(p_actor->'requestMetadata'->>'requestId', ''), 100)),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key, command_fingerprint, result
  ) values (
    p_project_id, p_actor_user_id, v_command_type, v_key, v_fingerprint, v_result
  );

  return v_result;
end;
$$;

revoke all on function public.manage_project_school(bigint, bigint, jsonb, integer, bigint, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.manage_project_school(bigint, bigint, jsonb, integer, bigint, text, jsonb, text)
  to service_role;
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `cd /home/bob/rentit/.worktrees/manual-project-school-entry && node --test edge-api/test/projectManualSchoolEntryMigration.test.js`
Expected: PASS, 10 tests.

- [ ] **Step 5: Syntax-check the SQL in a throwaway local Postgres**

`/usr/bin/psql` exists; a server may not. Run:
`ls /usr/lib/postgresql/*/bin/initdb 2>/dev/null || echo "no local postgres server"`
If a server binary exists, run the parser only (no schema needed):
```bash
PGBIN=$(dirname $(ls /usr/lib/postgresql/*/bin/initdb | tail -1)); D=$(mktemp -d); "$PGBIN/initdb" -D "$D" -A trust -U postgres >/dev/null && "$PGBIN/pg_ctl" -D "$D" -o "-k $D -p 55439 -c listen_addresses=''" -w start >/dev/null && psql -h "$D" -p 55439 -U postgres -v ON_ERROR_STOP=1 -c "create table public.project_sites(id bigint);" -f supabase/migrations/20260923213514_project_manual_school_entry.sql; "$PGBIN/pg_ctl" -D "$D" -m fast stop >/dev/null; rm -rf "$D"
```
Expected: statements up to the first `alter table ... add column version` succeed, and function creation succeeds because plpgsql bodies are only parsed at call time (`check_function_bodies` validates syntax only). Any `syntax error` output means fix the SQL before continuing. If no server exists, record "local SQL syntax check skipped: no postgres server" in the task report; Task 11 runs the real check on Staging.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20260923213514_project_manual_school_entry.sql edge-api/test/projectManualSchoolEntryMigration.test.js
git commit -m "Add manage_project_school command for manual school entry

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Additive Excel import commit

**Files:**
- Create: `supabase/migrations/20260923213606_project_site_import_additive_commit.sql`
- Test: `edge-api/test/projectSiteImportAdditiveCommitMigration.test.js`

**Interfaces:**
- Consumes: current `public.commit_project_site_import_legacy(p_project_id bigint, p_import_id uuid, p_committed_by_user_id bigint, p_variance_reason text, p_expected_source_revision integer, p_actor jsonb)` from `supabase/migrations/20260916160000_project_site_contacts.sql`.
- Produces: same signature; schools absent from a workbook keep `source_presence_status`.

- [ ] **Step 1: Write the failing test**

Create `edge-api/test/projectSiteImportAdditiveCommitMigration.test.js`:

```js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const migrationUrl = new URL("../../supabase/migrations/20260923213606_project_site_import_additive_commit.sql", import.meta.url);
const previousUrl = new URL("../../supabase/migrations/20260916160000_project_site_contacts.sql", import.meta.url);

describe("additive project site import commit migration", () => {
  it("redefines the legacy commit worker with the same signature", async () => {
    const sql = (await readFile(migrationUrl, "utf8")).toLowerCase();
    assert.match(sql, /create or replace function public\.commit_project_site_import_legacy\(p_project_id bigint, p_import_id uuid, p_committed_by_user_id bigint, p_variance_reason text, p_expected_source_revision integer, p_actor jsonb\)/);
  });

  it("never marks existing schools missing_from_latest", async () => {
    const sql = (await readFile(migrationUrl, "utf8")).toLowerCase();
    assert.doesNotMatch(sql, /set source_presence_status = 'missing_from_latest'/);
    assert.match(sql, /update public\.project_sites\s+set source_revision = v_current_revision \+ 1\s+where project_id = p_project_id;/);
  });

  it("keeps the upsert that marks workbook rows present", async () => {
    const sql = (await readFile(migrationUrl, "utf8")).toLowerCase();
    assert.match(sql, /source_presence_status = 'present'/);
    assert.match(sql, /'project_school_import_committed'/);
  });

  it("differs from the previous definition only in the presence update", async () => {
    const previous = await readFile(previousUrl, "utf8");
    const start = previous.indexOf("create or replace function public.commit_project_site_import_legacy(");
    const end = previous.indexOf("$$;", start) + 3;
    const expected = previous.slice(start, end).replace(
      "  update public.project_sites\n  set source_presence_status = 'missing_from_latest',\n      source_revision = v_current_revision + 1\n  where project_id = p_project_id;",
      "  update public.project_sites\n  set source_revision = v_current_revision + 1\n  where project_id = p_project_id;",
    );
    const current = await readFile(migrationUrl, "utf8");
    assert.ok(current.includes(expected), "function body must equal the previous one except for the presence update");
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `node --test edge-api/test/projectSiteImportAdditiveCommitMigration.test.js`
Expected: FAIL with `ENOENT`.

- [ ] **Step 3: Confirm production and Staging match the migration source before copying**

The copy must start from what is actually deployed. Using the Supabase MCP `execute_sql` tool **read-only** on Staging `dfxmvsydcjabmlkzmsru` only:
```sql
begin read only;
select md5(pg_get_functiondef('public.commit_project_site_import_legacy(bigint,uuid,bigint,text,integer,jsonb)'::regprocedure));
commit;
```
Then confirm the body contains `set source_presence_status = 'missing_from_latest'` (select `position(... in pg_get_functiondef(...)) > 0`). If Staging lacks the function or the statement, stop and report — the migration history differs from this branch.

- [ ] **Step 4: Create the migration by copying the previous definition with one change**

```bash
cd /home/bob/rentit/.worktrees/manual-project-school-entry
python3 - <<'EOF'
from pathlib import Path
prev = Path("supabase/migrations/20260916160000_project_site_contacts.sql").read_text(encoding="utf-8")
start = prev.index("create or replace function public.commit_project_site_import_legacy(")
end = prev.index("$$;", start) + 3
body = prev[start:end]
old = ("  update public.project_sites\n  set source_presence_status = 'missing_from_latest',\n"
       "      source_revision = v_current_revision + 1\n  where project_id = p_project_id;")
new = ("  update public.project_sites\n  set source_revision = v_current_revision + 1\n  where project_id = p_project_id;")
assert body.count(old) == 1, "expected exactly one presence update"
header = ("-- Excel imports become additive: schools absent from a workbook keep their\n"
          "-- presence and targets. Removal happens only through manual deactivation\n"
          "-- (manage_project_school). missing_count stays informational.\n"
          "-- Body copied from 20260916160000_project_site_contacts.sql with only the\n"
          "-- presence update changed; the public wrapper delegates here unchanged.\n\n")
Path("supabase/migrations/20260923213606_project_site_import_additive_commit.sql").write_text(
    header + body.replace(old, new) + "\n", encoding="utf-8")
EOF
```

- [ ] **Step 5: Run the test and confirm it passes**

Run: `node --test edge-api/test/projectSiteImportAdditiveCommitMigration.test.js`
Expected: PASS, 4 tests.

- [ ] **Step 6: Check existing import tests still pass**

Run: `npm --prefix edge-api test 2>&1 | tail -15`
Expected: all tests pass. If a runtime import test asserts `missing_from_latest` after commit using the new migration, it does not load this file (runtime tests load explicit older files) — no change expected.

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20260923213606_project_site_import_additive_commit.sql edge-api/test/projectSiteImportAdditiveCommitMigration.test.js
git commit -m "Make school import commit additive

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Worker request contract

**Files:**
- Create: `edge-api/src/services/projectSchoolContract.js`
- Test: `edge-api/test/projectSchoolContract.test.js`

**Interfaces:**
- Produces (named exports):
  - `SCHOOL_MANAGER_ROLES` = `["admin","operations_manager"]`, `SCHOOL_ADMIN_ROLES` = `["admin"]`, `MAX_SCHOOL_COMMAND_BYTES` = `32768`
  - `class ProjectSchoolContractError extends Error { code: string; status: number }`
  - `readIdempotencyKey(headers: Headers): string`
  - `readSchoolCommandBody(request: Request): Promise<object>`
  - `parseCreateSchool(body) → { expectedVersion: null, command }`
  - `parseUpdateSchool(body) → { expectedVersion: number, command }`
  - `parseSetQuantities(body) → { expectedVersion, command }`
  - `parseDeactivateSchool(body) → { expectedVersion, command }`
  - `parseReactivateSchool(body) → { expectedVersion, command }`
  - `parseSiteId(value) → number` (throws `PROJECT_SCHOOL_ID_INVALID`)
  - `mapSchoolDetail(row) → SchoolDetailDto`, `mapFormOptions({ equipmentTypes, areas }) → FormOptionsDto`, `mapCommandResult(result) → { siteId, siteCode, siteCodeProvisional, status, version, configurationVersionId, changeRequestId }`
  - `schoolErrorResponse(error, request, env, json) → Response` (rethrows unknown errors)

- [ ] **Step 1: Write the failing tests**

Create `edge-api/test/projectSchoolContract.test.js`:

```js
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_SCHOOL_COMMAND_BYTES,
  ProjectSchoolContractError,
  mapCommandResult,
  mapFormOptions,
  mapSchoolDetail,
  parseCreateSchool,
  parseDeactivateSchool,
  parseReactivateSchool,
  parseSetQuantities,
  parseSiteId,
  parseUpdateSchool,
  readIdempotencyKey,
  readSchoolCommandBody,
  schoolErrorResponse,
} from "../src/services/projectSchoolContract.js";

const json = (data, status) => ({ data, status });
const reason = "إضافة مدرسة معتمدة من العميل";
const expectCode = (fn, code) => assert.throws(fn, (error) => error instanceof ProjectSchoolContractError && error.code === code);

describe("project school contract", () => {
  it("parses a create command with trimmed details and optional code", () => {
    const parsed = parseCreateSchool({
      name: "  ابتدائية النور ", siteCode: "", projectAreaId: 16, projectAreaCityId: 3,
      contactPhone: "0550000000", latitude: 26.5, longitude: 50.0,
      quantities: [{ equipmentTypeId: 14, units: 6 }], reason,
    });
    assert.equal(parsed.expectedVersion, null);
    assert.equal(parsed.command.type, "create");
    assert.equal(parsed.command.name, "ابتدائية النور");
    assert.equal(parsed.command.siteCode, "");
    assert.equal(parsed.command.projectAreaId, 16);
    assert.deepEqual(parsed.command.quantities, [{ equipmentTypeId: 14, units: 6 }]);
    assert.equal(parsed.command.address, "");
  });

  it("rejects unknown fields, missing name, bad area, half coordinates and bad phones", () => {
    const base = { name: "مدرسة", projectAreaId: 1, quantities: [{ equipmentTypeId: 1, units: 1 }], reason };
    expectCode(() => parseCreateSchool({ ...base, extra: 1 }), "PROJECT_SCHOOL_FIELD_NOT_ALLOWED");
    expectCode(() => parseCreateSchool({ ...base, name: "  " }), "PROJECT_SCHOOL_NAME_REQUIRED");
    expectCode(() => parseCreateSchool({ ...base, projectAreaId: "1" }), "PROJECT_SCHOOL_AREA_INVALID");
    expectCode(() => parseCreateSchool({ ...base, latitude: 26 }), "PROJECT_SCHOOL_LOCATION_INVALID");
    expectCode(() => parseCreateSchool({ ...base, contactPhone: "abc" }), "PROJECT_SCHOOL_PHONE_INVALID");
  });

  it("requires a 10-1000 character reason for structural commands", () => {
    expectCode(() => parseCreateSchool({ name: "م", projectAreaId: 1, quantities: [{ equipmentTypeId: 1, units: 1 }], reason: "قصير" }), "PROJECT_SCHOOL_REASON_REQUIRED");
    expectCode(() => parseDeactivateSchool({ expectedVersion: 2, reason: "x".repeat(1001) }), "PROJECT_SCHOOL_REASON_REQUIRED");
  });

  it("validates quantities as unique non-negative integers", () => {
    const body = { expectedVersion: 3, reason };
    expectCode(() => parseSetQuantities({ ...body, quantities: [] }), "PROJECT_SCHOOL_QUANTITIES_INVALID");
    expectCode(() => parseSetQuantities({ ...body, quantities: [{ equipmentTypeId: 1, units: -1 }] }), "PROJECT_SCHOOL_QUANTITIES_INVALID");
    expectCode(() => parseSetQuantities({ ...body, quantities: [{ equipmentTypeId: 1, units: 1.5 }] }), "PROJECT_SCHOOL_QUANTITIES_INVALID");
    expectCode(() => parseSetQuantities({ ...body, quantities: [{ equipmentTypeId: 1, units: 1 }, { equipmentTypeId: 1, units: 2 }] }), "PROJECT_SCHOOL_QUANTITIES_INVALID");
    const parsed = parseSetQuantities({ ...body, quantities: [{ equipmentTypeId: 14, units: 13 }] });
    assert.deepEqual(parsed, { expectedVersion: 3, command: { type: "set_quantities", quantities: [{ equipmentTypeId: 14, units: 13 }], reason } });
  });

  it("parses update, deactivate and reactivate with an expected version", () => {
    const update = parseUpdateSchool({ expectedVersion: 4, name: "مدرسة", siteCode: "55167" });
    assert.equal(update.expectedVersion, 4);
    assert.equal(update.command.type, "update_details");
    assert.equal("projectAreaId" in update.command, false);
    expectCode(() => parseUpdateSchool({ expectedVersion: 4, name: "مدرسة", projectAreaId: 2 }), "PROJECT_SCHOOL_FIELD_NOT_ALLOWED");
    expectCode(() => parseUpdateSchool({ name: "مدرسة" }), "PROJECT_SCHOOL_VERSION_REQUIRED");
    assert.deepEqual(parseDeactivateSchool({ expectedVersion: 1, reason }), { expectedVersion: 1, command: { type: "deactivate", reason } });
    assert.equal(parseReactivateSchool({ expectedVersion: 5, reason, quantities: [{ equipmentTypeId: 14, units: 2 }] }).command.type, "reactivate");
  });

  it("parses numeric site ids only", () => {
    assert.equal(parseSiteId("902"), 902);
    expectCode(() => parseSiteId("form-options"), "PROJECT_SCHOOL_ID_INVALID");
  });

  it("reads a strict idempotency key", () => {
    assert.equal(readIdempotencyKey(new Headers({ "idempotency-key": "3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d" })), "3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d");
    assert.equal(readIdempotencyKey(new Headers({ "idempotency-key": "project-1790000000000-abc123" })), "project-1790000000000-abc123");
    expectCode(() => readIdempotencyKey(new Headers()), "PROJECT_IDEMPOTENCY_KEY_REQUIRED");
  });

  it("enforces json content type and the 32 KB limit", async () => {
    const ok = new Request("https://x.test", { method: "POST", headers: { "content-type": "application/json" }, body: "{\"a\":1}" });
    assert.deepEqual(await readSchoolCommandBody(ok), { a: 1 });
    const text = new Request("https://x.test", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    await assert.rejects(readSchoolCommandBody(text), (error) => error.code === "PROJECT_SCHOOL_CONTENT_TYPE_REQUIRED" && error.status === 415);
    const big = new Request("https://x.test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ notes: "x".repeat(MAX_SCHOOL_COMMAND_BYTES) }) });
    await assert.rejects(readSchoolCommandBody(big), (error) => error.code === "PROJECT_SCHOOL_PAYLOAD_TOO_LARGE" && error.status === 413);
    const broken = new Request("https://x.test", { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    await assert.rejects(readSchoolCommandBody(broken), (error) => error.code === "PROJECT_SCHOOL_PAYLOAD_INVALID");
  });

  it("maps a school row with executed minimums and execution state", () => {
    const dto = mapSchoolDetail({
      id: 902, project_id: 10, project_area_id: 16, project_area_city_id: null, site_code: "90001",
      site_code_provisional: true, version: 3, name: "مدرسة", status: "active",
      project_site_equipment_targets: [{ equipment_type_id: 14, baseline_unit_count: 13 }, { equipment_type_id: 13, baseline_unit_count: 0 }],
      project_site_equipment_executions: [{ equipment_type_id: 14, delivered_unit_count: 8, installed_unit_count: 8, accepted_unit_count: 0 }],
      project_site_executions: [{ stage: "assigned" }],
    });
    assert.equal(dto.siteCodeProvisional, true);
    assert.equal(dto.version, 3);
    assert.deepEqual(dto.quantities, [
      { equipmentTypeId: 13, units: 0, executedMinimum: 0 },
      { equipmentTypeId: 14, units: 13, executedMinimum: 8 },
    ]);
    assert.equal(dto.stage, "assigned");
    assert.equal(dto.hasExecution, true);
  });

  it("maps form options with active cities only", () => {
    const options = mapFormOptions({
      equipmentTypes: [{ id: 14, code: "split", name_ar: "سبلت", name_en: "Split", unit_name: "unit" }],
      areas: [{ id: 16, code: "QTF", name: "القطيف", project_area_cities: [
        { id: 3, city_code: "qatif", status: "active", operational_cities: { name_ar: "القطيف", name_en: "Qatif" } },
        { id: 4, city_code: "old", status: "inactive", operational_cities: { name_ar: "قديم", name_en: "Old" } },
      ] }],
    });
    assert.deepEqual(options.equipmentTypes, [{ id: 14, code: "split", nameAr: "سبلت", nameEn: "Split", unitName: "unit" }]);
    assert.deepEqual(options.areas[0].cities, [{ id: 3, cityCode: "qatif", nameAr: "القطيف", nameEn: "Qatif" }]);
  });

  it("maps command results", () => {
    assert.deepEqual(mapCommandResult({ siteId: 5, siteCode: "90001", siteCodeProvisional: true, status: "active", version: 1, configurationVersionId: 12, changeRequestId: null }),
      { siteId: 5, siteCode: "90001", siteCodeProvisional: true, status: "active", version: 1, configurationVersionId: 12, changeRequestId: null });
  });

  it("maps database errors to HTTP statuses", () => {
    const cases = [
      [{ code: "42501", message: "PROJECT_SCHOOL_ACCESS_DENIED" }, 403],
      [{ code: "P0002", message: "PROJECT_SCHOOL_NOT_FOUND" }, 404],
      [{ code: "40001", message: "PROJECT_SCHOOL_VERSION_CONFLICT" }, 409],
      [{ code: "23505", message: "PROJECT_SCHOOL_CODE_DUPLICATE" }, 409],
      [{ code: "23514", message: "PROJECT_SCHOOL_HAS_EXECUTION" }, 409],
      [{ code: "23514", message: "PROJECT_SCHOOL_CONFIGURATION_DRIFT" }, 409],
      [{ code: "P0001", message: "PROJECT_IDEMPOTENCY_KEY_REUSED" }, 409],
      [{ code: "22023", message: "PROJECT_SCHOOL_QUANTITIES_INVALID" }, 400],
      [{ code: "22P02", message: "invalid input syntax for type bigint" }, 400],
    ];
    for (const [error, status] of cases) {
      const response = schoolErrorResponse(Object.assign(new Error(error.message), { code: error.code }), null, {}, json);
      assert.equal(response.status, status, error.message);
    }
    assert.equal(schoolErrorResponse(new ProjectSchoolContractError("PROJECT_SCHOOL_NAME_REQUIRED"), null, {}, json).status, 400);
    assert.throws(() => schoolErrorResponse(new Error("socket hang up"), null, {}, json), /socket hang up/);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `node --test edge-api/test/projectSchoolContract.test.js`
Expected: FAIL with `Cannot find module .../projectSchoolContract.js`.

- [ ] **Step 3: Implement the contract module**

Create `edge-api/src/services/projectSchoolContract.js`:

```js
export const SCHOOL_MANAGER_ROLES = Object.freeze(["admin", "operations_manager"]);
export const SCHOOL_ADMIN_ROLES = Object.freeze(["admin"]);
export const MAX_SCHOOL_COMMAND_BYTES = 32 * 1024;

const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,199}$/;
const PHONE = /^[0-9+() -]{0,40}$/;
const DETAIL_FIELDS = Object.freeze([
  "name", "siteCode", "projectAreaCityId", "educationOffice", "address", "latitude", "longitude",
  "contactName", "contactPhone", "engineerName", "engineerPhone", "supervisorName", "supervisorPhone",
  "guardName", "guardPhone", "notes",
]);

export class ProjectSchoolContractError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.name = "ProjectSchoolContractError";
    this.code = code;
    this.status = status;
  }
}

function fail(code, status = 400) {
  throw new ProjectSchoolContractError(code, status);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function onlyFields(body, allowed) {
  if (!isObject(body)) fail("PROJECT_SCHOOL_PAYLOAD_INVALID");
  if (Object.keys(body).some((key) => !allowed.includes(key))) fail("PROJECT_SCHOOL_FIELD_NOT_ALLOWED");
}

function text(value, { max, min = 0, code }) {
  const raw = value === undefined || value === null ? "" : value;
  if (typeof raw !== "string") fail(code);
  const trimmed = raw.trim();
  if (trimmed.length < min || trimmed.length > max) fail(code);
  return trimmed;
}

function positiveId(value, code) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(code);
  return value;
}

function coordinate(value, limit) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > limit) fail("PROJECT_SCHOOL_LOCATION_INVALID");
  return value;
}

function phone(value) {
  const trimmed = text(value, { max: 40, code: "PROJECT_SCHOOL_PHONE_INVALID" });
  if (!PHONE.test(trimmed)) fail("PROJECT_SCHOOL_PHONE_INVALID");
  return trimmed;
}

function person(value) {
  return text(value, { max: 200, code: "PROJECT_SCHOOL_CONTACT_INVALID" });
}

function details(body) {
  const latitude = coordinate(body.latitude, 90);
  const longitude = coordinate(body.longitude, 180);
  if ((latitude === null) !== (longitude === null)) fail("PROJECT_SCHOOL_LOCATION_INVALID");
  return {
    name: text(body.name, { min: 1, max: 300, code: "PROJECT_SCHOOL_NAME_REQUIRED" }),
    siteCode: text(body.siteCode, { max: 80, code: "PROJECT_SCHOOL_CODE_INVALID" }),
    projectAreaCityId: body.projectAreaCityId === undefined || body.projectAreaCityId === null
      ? null
      : positiveId(body.projectAreaCityId, "PROJECT_SCHOOL_CITY_INVALID"),
    educationOffice: text(body.educationOffice, { max: 200, code: "PROJECT_SCHOOL_OFFICE_INVALID" }),
    address: text(body.address, { max: 500, code: "PROJECT_SCHOOL_ADDRESS_INVALID" }),
    latitude,
    longitude,
    contactName: person(body.contactName),
    contactPhone: phone(body.contactPhone),
    engineerName: person(body.engineerName),
    engineerPhone: phone(body.engineerPhone),
    supervisorName: person(body.supervisorName),
    supervisorPhone: phone(body.supervisorPhone),
    guardName: person(body.guardName),
    guardPhone: phone(body.guardPhone),
    notes: text(body.notes, { max: 2000, code: "PROJECT_SCHOOL_NOTES_INVALID" }),
  };
}

function quantities(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) fail("PROJECT_SCHOOL_QUANTITIES_INVALID");
  const seen = new Set();
  return value.map((item) => {
    if (!isObject(item) || Object.keys(item).some((key) => !["equipmentTypeId", "units"].includes(key))) fail("PROJECT_SCHOOL_QUANTITIES_INVALID");
    if (!Number.isSafeInteger(item.equipmentTypeId) || item.equipmentTypeId <= 0) fail("PROJECT_SCHOOL_QUANTITIES_INVALID");
    if (!Number.isSafeInteger(item.units) || item.units < 0 || item.units > 100000) fail("PROJECT_SCHOOL_QUANTITIES_INVALID");
    if (seen.has(item.equipmentTypeId)) fail("PROJECT_SCHOOL_QUANTITIES_INVALID");
    seen.add(item.equipmentTypeId);
    return { equipmentTypeId: item.equipmentTypeId, units: item.units };
  });
}

function reason(value) {
  return text(value, { min: 10, max: 1000, code: "PROJECT_SCHOOL_REASON_REQUIRED" });
}

function expectedVersion(value) {
  if (!Number.isSafeInteger(value) || value <= 0) fail("PROJECT_SCHOOL_VERSION_REQUIRED");
  return value;
}

export function parseCreateSchool(body) {
  onlyFields(body, [...DETAIL_FIELDS, "projectAreaId", "quantities", "reason"]);
  return {
    expectedVersion: null,
    command: {
      type: "create",
      ...details(body),
      projectAreaId: positiveId(body.projectAreaId, "PROJECT_SCHOOL_AREA_INVALID"),
      quantities: quantities(body.quantities),
      reason: reason(body.reason),
    },
  };
}

export function parseUpdateSchool(body) {
  onlyFields(body, ["expectedVersion", ...DETAIL_FIELDS]);
  return { expectedVersion: expectedVersion(body.expectedVersion), command: { type: "update_details", ...details(body) } };
}

export function parseSetQuantities(body) {
  onlyFields(body, ["expectedVersion", "quantities", "reason"]);
  return {
    expectedVersion: expectedVersion(body.expectedVersion),
    command: { type: "set_quantities", quantities: quantities(body.quantities), reason: reason(body.reason) },
  };
}

export function parseDeactivateSchool(body) {
  onlyFields(body, ["expectedVersion", "reason"]);
  return { expectedVersion: expectedVersion(body.expectedVersion), command: { type: "deactivate", reason: reason(body.reason) } };
}

export function parseReactivateSchool(body) {
  onlyFields(body, ["expectedVersion", "quantities", "reason"]);
  return {
    expectedVersion: expectedVersion(body.expectedVersion),
    command: { type: "reactivate", quantities: quantities(body.quantities), reason: reason(body.reason) },
  };
}

export function parseSiteId(value) {
  const text = String(value ?? "");
  if (!/^[1-9]\d{0,15}$/.test(text)) fail("PROJECT_SCHOOL_ID_INVALID");
  return Number(text);
}

export function readIdempotencyKey(headers) {
  const key = String(headers?.get?.("idempotency-key") || "").trim();
  if (!IDEMPOTENCY_KEY.test(key)) fail("PROJECT_IDEMPOTENCY_KEY_REQUIRED");
  return key;
}

export async function readSchoolCommandBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) {
    fail("PROJECT_SCHOOL_CONTENT_TYPE_REQUIRED", 415);
  }
  if (Number(request.headers.get("content-length") || 0) > MAX_SCHOOL_COMMAND_BYTES) {
    fail("PROJECT_SCHOOL_PAYLOAD_TOO_LARGE", 413);
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_SCHOOL_COMMAND_BYTES) fail("PROJECT_SCHOOL_PAYLOAD_TOO_LARGE", 413);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return fail("PROJECT_SCHOOL_PAYLOAD_INVALID");
  }
}

function one(value) {
  return Array.isArray(value) ? value[0] || null : value || null;
}

function count(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0;
}

export function mapSchoolDetail(row = {}) {
  const executions = Array.isArray(row.project_site_equipment_executions) ? row.project_site_equipment_executions : [];
  const executedMinimum = (equipmentTypeId) => executions
    .filter((item) => Number(item.equipment_type_id) === equipmentTypeId)
    .reduce((minimum, item) => Math.max(
      minimum, count(item.delivered_unit_count), count(item.installed_unit_count), count(item.accepted_unit_count),
    ), 0);
  const quantities = (Array.isArray(row.project_site_equipment_targets) ? row.project_site_equipment_targets : [])
    .map((target) => {
      const equipmentTypeId = Number(target.equipment_type_id);
      return {
        equipmentTypeId,
        units: count(target.baseline_unit_count ?? target.planned_unit_count),
        executedMinimum: executedMinimum(equipmentTypeId),
      };
    })
    .sort((left, right) => left.equipmentTypeId - right.equipmentTypeId);
  const stage = String(one(row.project_site_executions)?.stage || "");
  const numberOrNull = (value) => (value === null || value === undefined || value === "" ? null : Number(value));
  return {
    id: Number(row.id || 0),
    projectId: Number(row.project_id || 0),
    projectAreaId: Number(row.project_area_id || 0),
    projectAreaCityId: numberOrNull(row.project_area_city_id),
    siteCode: String(row.site_code || ""),
    siteCodeProvisional: row.site_code_provisional === true,
    version: Number(row.version || 1),
    name: String(row.name || ""),
    status: String(row.status || ""),
    educationOffice: String(row.education_office || ""),
    address: String(row.address || ""),
    latitude: numberOrNull(row.latitude),
    longitude: numberOrNull(row.longitude),
    contactName: String(row.contact_name || ""),
    contactPhone: String(row.contact_phone || ""),
    engineerName: String(row.engineer_name || ""),
    engineerPhone: String(row.engineer_phone || ""),
    supervisorName: String(row.supervisor_name || ""),
    supervisorPhone: String(row.supervisor_phone || ""),
    guardName: String(row.guard_name || ""),
    guardPhone: String(row.guard_phone || ""),
    notes: String(row.notes || ""),
    stage,
    quantities,
    hasExecution: quantities.some((item) => item.executedMinimum > 0) || (stage !== "" && stage !== "unassigned"),
  };
}

export function mapFormOptions({ equipmentTypes = [], areas = [] } = {}) {
  return {
    equipmentTypes: equipmentTypes.map((type) => ({
      id: Number(type.id),
      code: String(type.code || ""),
      nameAr: String(type.name_ar || ""),
      nameEn: String(type.name_en || ""),
      unitName: String(type.unit_name || ""),
    })),
    areas: areas.map((area) => ({
      id: Number(area.id),
      code: String(area.code || ""),
      name: String(area.name || ""),
      cities: (Array.isArray(area.project_area_cities) ? area.project_area_cities : [])
        .filter((city) => String(city.status || "active") === "active")
        .map((city) => {
          const canonical = one(city.operational_cities) || {};
          return {
            id: Number(city.id),
            cityCode: String(city.city_code || ""),
            nameAr: String(canonical.name_ar || ""),
            nameEn: String(canonical.name_en || ""),
          };
        }),
    })),
  };
}

export function mapCommandResult(result = {}) {
  const idOrNull = (value) => (value === null || value === undefined ? null : Number(value));
  return {
    siteId: Number(result.siteId || 0),
    siteCode: String(result.siteCode || ""),
    siteCodeProvisional: result.siteCodeProvisional === true,
    status: String(result.status || ""),
    version: Number(result.version || 1),
    configurationVersionId: idOrNull(result.configurationVersionId),
    changeRequestId: idOrNull(result.changeRequestId),
  };
}

export function schoolErrorResponse(error, request, env, json) {
  if (error instanceof ProjectSchoolContractError) {
    return json({ message: error.code, code: error.code }, error.status, request, env);
  }
  const message = String(error?.message || "");
  const code = message.match(/\bPROJECT_[A-Z0-9_]+\b/)?.[0] || "";
  const databaseCode = String(error?.code || "");
  const respond = (status, fallback) => json({ message: code || fallback, code: code || fallback }, status, request, env);
  if (databaseCode === "42501" || /ACCESS_DENIED/.test(code)) return respond(403, "PROJECT_SCHOOL_ACCESS_DENIED");
  if (databaseCode === "P0002" || /NOT_FOUND/.test(code)) return respond(404, "PROJECT_SCHOOL_NOT_FOUND");
  if (["40001", "23505", "23514"].includes(databaseCode)
      || /CONFLICT|DUPLICATE|REUSED|HAS_EXECUTION|ASSIGNED|BELOW_EXECUTED|ALREADY_|DRIFT/.test(code)) {
    return respond(409, "PROJECT_SCHOOL_CONFLICT");
  }
  if (databaseCode.startsWith("22") || /INVALID|REQUIRED/.test(code)) return respond(400, "PROJECT_SCHOOL_PAYLOAD_INVALID");
  throw error;
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test edge-api/test/projectSchoolContract.test.js`
Expected: PASS, 12 tests.

- [ ] **Step 5: Lint and commit**

Run: `npm --prefix edge-api run lint`
Expected: no errors.

```bash
git add edge-api/src/services/projectSchoolContract.js edge-api/test/projectSchoolContract.test.js
git commit -m "Add project school request contract

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Supabase adapter store

**Files:**
- Modify: `edge-api/src/db/supabaseAdapter.js` (add a `projectSchools` store next to `projectImports`; extend `projectImports.listSites` select)
- Modify: `edge-api/src/services/projectSiteImportService.js:416-450` (`mapSiteDto`)
- Test: `edge-api/test/projectSchoolAdapter.test.js`

**Interfaces:**
- Consumes: internal adapter helpers `request(path, { params, method, body, headers })` and `first(table, params)` already defined in `supabaseAdapter.js`.
- Produces: `adapter.projectSchools.getFormOptions(projectId) → Promise<{ equipmentTypes: object[], areas: object[] }>`, `adapter.projectSchools.getSchool(projectId, siteId) → Promise<object|null>`, `adapter.projectSchools.manage(payload) → Promise<object|null>`; site list DTOs gain `siteCodeProvisional: boolean` and `version: number`.

- [ ] **Step 1: Write the failing tests**

Create `edge-api/test/projectSchoolAdapter.test.js`:

```js
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";

const originalFetch = globalThis.fetch;
const env = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" };

describe("project school Supabase adapter", () => {
  afterEach(() => { globalThis.fetch = originalFetch; });

  it("loads active equipment types and project areas with cities", async () => {
    const urls = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      urls.push(url);
      return Response.json(url.pathname.endsWith("/project_equipment_types")
        ? [{ id: 14, code: "split" }]
        : [{ id: 16, code: "QTF", name: "القطيف", project_area_cities: [] }]);
    };
    const options = await createSupabaseDatabaseAdapter(env).projectSchools.getFormOptions(10);
    const types = urls.find((url) => url.pathname === "/rest/v1/project_equipment_types");
    const areas = urls.find((url) => url.pathname === "/rest/v1/project_areas");
    assert.equal(types.searchParams.get("project_id"), "eq.10");
    assert.equal(types.searchParams.get("status"), "eq.active");
    assert.equal(areas.searchParams.get("status"), "in.(planned,active,on_hold)");
    assert.match(areas.searchParams.get("select"), /project_area_cities\(id,city_code,status,operational_cities\(name_ar,name_en\)\)/);
    assert.equal(options.equipmentTypes[0].code, "split");
    assert.equal(options.areas[0].code, "QTF");
  });

  it("loads one school with targets, equipment executions and execution stage", async () => {
    let captured;
    globalThis.fetch = async (input) => {
      captured = new URL(String(input));
      return Response.json([{ id: 902, version: 2 }]);
    };
    const row = await createSupabaseDatabaseAdapter(env).projectSchools.getSchool(10, 902);
    assert.equal(captured.pathname, "/rest/v1/project_sites");
    assert.equal(captured.searchParams.get("id"), "eq.902");
    assert.equal(captured.searchParams.get("project_id"), "eq.10");
    assert.equal(captured.searchParams.get("site_type"), "eq.school");
    const select = captured.searchParams.get("select");
    for (const part of ["site_code_provisional", "version", "project_site_equipment_targets(", "project_site_equipment_executions(", "project_site_executions(stage)"]) {
      assert.ok(select.includes(part), part);
    }
    assert.equal(row.id, 902);
  });

  it("calls the manage_project_school rpc", async () => {
    let captured;
    globalThis.fetch = async (input, init) => {
      captured = { url: new URL(String(input)), body: JSON.parse(init.body) };
      return Response.json({ siteId: 5 });
    };
    const result = await createSupabaseDatabaseAdapter(env).projectSchools.manage({ p_project_id: 10, p_site_id: null });
    assert.equal(captured.url.pathname, "/rest/v1/rpc/manage_project_school");
    assert.deepEqual(captured.body, { p_project_id: 10, p_site_id: null });
    assert.deepEqual(result, { siteId: 5 });
  });

  it("includes provisional flag and version in the school list", async () => {
    let captured;
    globalThis.fetch = async (input) => {
      captured = new URL(String(input));
      return Response.json([]);
    };
    await createSupabaseDatabaseAdapter(env).projectImports.listSites({ projectId: 10, limit: 25, offset: 0, status: "active" });
    const select = captured.searchParams.get("select");
    assert.ok(select.includes("site_code_provisional"));
    assert.ok(select.includes(",version,"));
    assert.equal(captured.searchParams.get("status"), "eq.active");
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `node --test edge-api/test/projectSchoolAdapter.test.js`
Expected: FAIL — `Cannot read properties of undefined (reading 'getFormOptions')` and the list select assertion.

- [ ] **Step 3: Extend the list select**

In `edge-api/src/db/supabaseAdapter.js`, inside `projectImports.listSites`, change the select string start from
`` `id,project_id,project_area_id,project_area_city_id,education_office,site_code,name,status,`` to
`` `id,project_id,project_area_id,project_area_city_id,education_office,site_code,site_code_provisional,version,name,status,``
(leave the rest of the template literal unchanged).

- [ ] **Step 4: Add the `projectSchools` store**

In the same file, directly before the line `    projectImports: {`, insert:

```js
    projectSchools: {
      getFormOptions: async (projectId) => {
        const [types, areas] = await Promise.all([
          request("project_equipment_types", {
            params: {
              select: "id,code,name_ar,name_en,unit_name,sort_order",
              project_id: `eq.${Number(projectId)}`,
              status: "eq.active",
              order: "sort_order.asc,id.asc",
            },
          }),
          request("project_areas", {
            params: {
              select: "id,code,name,status,sort_order,project_area_cities(id,city_code,status,operational_cities(name_ar,name_en))",
              project_id: `eq.${Number(projectId)}`,
              status: "in.(planned,active,on_hold)",
              order: "sort_order.asc,id.asc",
            },
          }),
        ]);
        return {
          equipmentTypes: Array.isArray(types.body) ? types.body : [],
          areas: Array.isArray(areas.body) ? areas.body : [],
        };
      },
      getSchool: async (projectId, siteId) => first("project_sites", {
        select: "id,project_id,project_area_id,project_area_city_id,site_code,site_code_provisional,version,name,status,education_office,address,latitude,longitude,contact_name,contact_phone,engineer_name,engineer_phone,supervisor_name,supervisor_phone,guard_name,guard_phone,notes,project_site_equipment_targets(equipment_type_id,baseline_unit_count,planned_unit_count),project_site_equipment_executions(equipment_type_id,delivered_unit_count,installed_unit_count,accepted_unit_count),project_site_executions(stage)",
        id: `eq.${Number(siteId)}`,
        project_id: `eq.${Number(projectId)}`,
        site_type: "eq.school",
      }),
      manage: async (payload) => {
        const { body } = await request("rpc/manage_project_school", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
    },
```

Before inserting, confirm the helper name and signature: `grep -n "const first = \|async function first(" edge-api/src/db/supabaseAdapter.js` must show a `first(table, params)` helper in scope of the returned object (it is used at the `projectExecution` store). If its name differs, use the existing one.

- [ ] **Step 5: Map the new list fields**

In `edge-api/src/services/projectSiteImportService.js` `mapSiteDto`, after the line `    siteCode: String(row.site_code || ""),` add:

```js
    siteCodeProvisional: row.site_code_provisional === true,
    version: Number(row.version || 1),
```

- [ ] **Step 6: Run the tests and confirm they pass**

Run: `node --test edge-api/test/projectSchoolAdapter.test.js edge-api/test/projectSiteImportService.test.js`
Expected: PASS. If a `projectSiteImportService` test deep-equals a site DTO, add `siteCodeProvisional: false, version: 1` to its expected object.

- [ ] **Step 7: Commit**

```bash
git add edge-api/src/db/supabaseAdapter.js edge-api/src/services/projectSiteImportService.js edge-api/test/projectSchoolAdapter.test.js edge-api/test/projectSiteImportService.test.js
git commit -m "Add project school adapter store

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Worker service

**Files:**
- Create: `edge-api/src/services/projectSchoolService.js`
- Test: `edge-api/test/projectSchoolService.test.js`

**Interfaces:**
- Consumes: Task 3 exports; Task 4 `store.getFormOptions`, `store.getSchool`, `store.manage`.
- Produces: `createProjectSchoolService({ getDatabase, json, requireRoles })` returning `{ getFormOptions(request, projectId, env), getSchool(request, projectId, siteId, env), createSchool(request, projectId, env), updateSchool(request, projectId, siteId, env), setSchoolQuantities(request, projectId, siteId, env), deactivateSchool(request, projectId, siteId, env), reactivateSchool(request, projectId, siteId, env) }`.

- [ ] **Step 1: Write the failing tests**

Create `edge-api/test/projectSchoolService.test.js`:

```js
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createProjectSchoolService } from "../src/services/projectSchoolService.js";

const KEY = "3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d";
const json = (data, status = 200) => ({ data, status });
const reason = "تعديل الكمية حسب تحديث الميدان";

function setup({ role = "admin", store = {} } = {}) {
  const calls = [];
  const fakeStore = {
    getFormOptions: async () => ({ equipmentTypes: [{ id: 14, code: "split", name_ar: "سبلت", name_en: "Split" }], areas: [] }),
    getSchool: async () => ({ id: 902, project_id: 10, version: 2, name: "مدرسة", status: "active", project_site_equipment_targets: [] }),
    manage: async (payload) => { calls.push(payload); return { siteId: 902, siteCode: "55167", siteCodeProvisional: false, status: "active", version: 3, configurationVersionId: 12, changeRequestId: 7 }; },
    ...store,
  };
  const service = createProjectSchoolService({
    getDatabase: () => ({ projectSchools: fakeStore }),
    json,
    requireRoles: async (_request, _env, roles) => (roles.includes(role) ? { sub: 87, role, name: "Bob", email: "b@example.test" } : null),
  });
  return { service, calls };
}

function write(body, { method = "POST", headers = {} } = {}) {
  return new Request("https://api.test/api/projects/10/sites", {
    method,
    headers: { "content-type": "application/json", "idempotency-key": KEY, "x-request-id": "req-1", ...headers },
    body: JSON.stringify(body),
  });
}

describe("project school service", () => {
  it("returns form options to managers", async () => {
    const { service } = setup({ role: "operations_manager" });
    const response = await service.getFormOptions(new Request("https://api.test"), "10", {});
    assert.equal(response.status, 200);
    assert.equal(response.data.equipmentTypes[0].code, "split");
  });

  it("returns a mapped school or 404", async () => {
    const { service } = setup();
    const found = await service.getSchool(new Request("https://api.test"), "10", "902", {});
    assert.equal(found.status, 200);
    assert.equal(found.data.version, 2);
    const missing = setup({ store: { getSchool: async () => null } });
    assert.equal((await missing.service.getSchool(new Request("https://api.test"), "10", "902", {})).status, 404);
  });

  it("creates a school as admin and forwards the audit actor", async () => {
    const { service, calls } = setup();
    const response = await service.createSchool(write({ name: "مدرسة جديدة", projectAreaId: 16, quantities: [{ equipmentTypeId: 14, units: 4 }], reason }), "10", {});
    assert.equal(response.status, 200);
    assert.equal(calls[0].p_project_id, 10);
    assert.equal(calls[0].p_site_id, null);
    assert.equal(calls[0].p_expected_version, null);
    assert.equal(calls[0].p_command.type, "create");
    assert.equal(calls[0].p_actor_user_id, 87);
    assert.equal(calls[0].p_actor_role, "admin");
    assert.equal(calls[0].p_idempotency_key, KEY);
    assert.equal(calls[0].p_actor.requestMetadata.requestId, "req-1");
    assert.equal(response.data.changeRequestId, 7);
  });

  it("lets operations managers edit details but not quantities or create", async () => {
    const { service, calls } = setup({ role: "operations_manager" });
    const update = await service.updateSchool(write({ expectedVersion: 2, name: "اسم مصحح" }, { method: "PATCH" }), "10", "902", {});
    assert.equal(update.status, 200);
    assert.equal(calls[0].p_command.type, "update_details");
    assert.equal(calls[0].p_site_id, 902);
    assert.equal(calls[0].p_expected_version, 2);
    assert.equal((await service.setSchoolQuantities(write({ expectedVersion: 2, quantities: [{ equipmentTypeId: 14, units: 1 }], reason }, { method: "PUT" }), "10", "902", {})).status, 403);
    assert.equal((await service.createSchool(write({ name: "م", projectAreaId: 16, quantities: [{ equipmentTypeId: 14, units: 1 }], reason }), "10", {})).status, 403);
    assert.equal((await service.deactivateSchool(write({ expectedVersion: 2, reason }), "10", "902", {})).status, 403);
  });

  it("rejects technicians entirely", async () => {
    const { service } = setup({ role: "technician" });
    assert.equal((await service.getSchool(new Request("https://api.test"), "10", "902", {})).status, 403);
  });

  it("validates ids, idempotency key and payload before calling the database", async () => {
    const { service, calls } = setup();
    assert.equal((await service.getSchool(new Request("https://api.test"), "abc", "902", {})).status, 400);
    assert.equal((await service.updateSchool(write({ expectedVersion: 2, name: "م" }, { method: "PATCH" }), "10", "x", {})).status, 400);
    assert.equal((await service.deactivateSchool(write({ expectedVersion: 2, reason }, { headers: { "idempotency-key": "" } }), "10", "902", {})).status, 400);
    assert.equal((await service.deactivateSchool(write({ expectedVersion: 2, reason: "short" }), "10", "902", {})).status, 400);
    assert.equal(calls.length, 0);
  });

  it("maps database conflicts to 409", async () => {
    const { service } = setup({ store: { manage: async () => { throw Object.assign(new Error("PROJECT_SCHOOL_HAS_EXECUTION"), { code: "23514" }); } } });
    const response = await service.deactivateSchool(write({ expectedVersion: 2, reason }), "10", "902", {});
    assert.equal(response.status, 409);
    assert.equal(response.data.code, "PROJECT_SCHOOL_HAS_EXECUTION");
  });

  it("forwards reactivate and set_quantities payloads", async () => {
    const { service, calls } = setup();
    await service.setSchoolQuantities(write({ expectedVersion: 2, quantities: [{ equipmentTypeId: 14, units: 13 }], reason }, { method: "PUT" }), "10", "902", {});
    await service.reactivateSchool(write({ expectedVersion: 3, quantities: [{ equipmentTypeId: 14, units: 2 }], reason }), "10", "902", {});
    assert.deepEqual(calls.map((call) => call.p_command.type), ["set_quantities", "reactivate"]);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `node --test edge-api/test/projectSchoolService.test.js`
Expected: FAIL with `Cannot find module .../projectSchoolService.js`.

- [ ] **Step 3: Implement the service**

Create `edge-api/src/services/projectSchoolService.js`:

```js
import {
  SCHOOL_ADMIN_ROLES,
  SCHOOL_MANAGER_ROLES,
  mapCommandResult,
  mapFormOptions,
  mapSchoolDetail,
  parseCreateSchool,
  parseDeactivateSchool,
  parseReactivateSchool,
  parseSetQuantities,
  parseSiteId,
  parseUpdateSchool,
  readIdempotencyKey,
  readSchoolCommandBody,
  schoolErrorResponse,
} from "./projectSchoolContract.js";

function auditActor(actor = {}, request) {
  return {
    name: String(actor.name || ""),
    email: String(actor.email || ""),
    role: String(actor.role || ""),
    ipAddress: String(request.headers.get("cf-connecting-ip") || ""),
    userAgent: String(request.headers.get("user-agent") || "").slice(0, 500),
    requestMetadata: { requestId: String(request.headers.get("x-request-id") || "") },
  };
}

export function createProjectSchoolService({ getDatabase, json, requireRoles } = {}) {
  async function authorize(request, env, projectId, roles) {
    const actor = await requireRoles(request, env, roles);
    if (!actor || !roles.includes(actor.role)) {
      return { response: json({ message: "Project school access required", code: "PROJECT_SCHOOL_ACCESS_DENIED" }, 403, request, env) };
    }
    const id = Number(projectId);
    if (!/^[1-9]\d{0,15}$/.test(String(projectId ?? "")) || !Number.isSafeInteger(id)) {
      return { response: json({ message: "Valid project id is required", code: "PROJECT_ID_INVALID" }, 400, request, env) };
    }
    const userId = Number(actor.sub || actor.id || 0);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return { response: json({ message: "Project school access required", code: "PROJECT_SCHOOL_ACCESS_DENIED" }, 403, request, env) };
    }
    const store = getDatabase(env)?.projectSchools;
    if (!store) throw new Error("Project school storage is unavailable for the selected database provider");
    return { actor, projectId: id, store, userId };
  }

  async function getFormOptions(request, projectId, env) {
    const access = await authorize(request, env, projectId, SCHOOL_MANAGER_ROLES);
    if (access.response) return access.response;
    return json(mapFormOptions(await access.store.getFormOptions(access.projectId)), 200, request, env);
  }

  async function getSchool(request, projectId, siteId, env) {
    const access = await authorize(request, env, projectId, SCHOOL_MANAGER_ROLES);
    if (access.response) return access.response;
    try {
      const row = await access.store.getSchool(access.projectId, parseSiteId(siteId));
      if (!row) return json({ message: "School not found", code: "PROJECT_SCHOOL_NOT_FOUND" }, 404, request, env);
      return json(mapSchoolDetail(row), 200, request, env);
    } catch (error) {
      return schoolErrorResponse(error, request, env, json);
    }
  }

  async function runCommand(request, projectId, siteId, env, roles, parse) {
    const access = await authorize(request, env, projectId, roles);
    if (access.response) return access.response;
    try {
      const normalizedSiteId = siteId === null ? null : parseSiteId(siteId);
      const idempotencyKey = readIdempotencyKey(request.headers);
      const { command, expectedVersion } = parse(await readSchoolCommandBody(request));
      const result = await access.store.manage({
        p_project_id: access.projectId,
        p_site_id: normalizedSiteId,
        p_command: command,
        p_expected_version: expectedVersion,
        p_actor_user_id: access.userId,
        p_actor_role: access.actor.role,
        p_actor: auditActor(access.actor, request),
        p_idempotency_key: idempotencyKey,
      });
      return json(mapCommandResult(result || {}), 200, request, env);
    } catch (error) {
      return schoolErrorResponse(error, request, env, json);
    }
  }

  return {
    getFormOptions,
    getSchool,
    createSchool: (request, projectId, env) => runCommand(request, projectId, null, env, SCHOOL_ADMIN_ROLES, parseCreateSchool),
    updateSchool: (request, projectId, siteId, env) => runCommand(request, projectId, siteId, env, SCHOOL_MANAGER_ROLES, parseUpdateSchool),
    setSchoolQuantities: (request, projectId, siteId, env) => runCommand(request, projectId, siteId, env, SCHOOL_ADMIN_ROLES, parseSetQuantities),
    deactivateSchool: (request, projectId, siteId, env) => runCommand(request, projectId, siteId, env, SCHOOL_ADMIN_ROLES, parseDeactivateSchool),
    reactivateSchool: (request, projectId, siteId, env) => runCommand(request, projectId, siteId, env, SCHOOL_ADMIN_ROLES, parseReactivateSchool),
  };
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test edge-api/test/projectSchoolService.test.js`
Expected: PASS, 8 tests.

- [ ] **Step 5: Lint and commit**

Run: `npm --prefix edge-api run lint`

```bash
git add edge-api/src/services/projectSchoolService.js edge-api/test/projectSchoolService.test.js
git commit -m "Add project school worker service

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Route wiring and capabilities

**Files:**
- Modify: `edge-api/src/routeMatcher.js` (after the `projectSitesList` line, currently line 45)
- Modify: `edge-api/src/routeHandlers.js` (destructuring near line 44; handler map near line 259)
- Modify: `edge-api/src/services/applicationService.js` (import near line 51; construction near line 758; exported deps list near line 377)
- Modify: `edge-api/src/services/projectsService.js:198-207` (`projectCapabilities`)
- Test: `edge-api/test/routeMatcher.test.js`, `edge-api/test/routeHandlers.test.js`, `edge-api/test/projectsService.test.js`

**Interfaces:**
- Consumes: Task 5 service functions.
- Produces: route ids `projectSchoolFormOptions`, `projectSchoolCreate`, `projectSchoolGet`, `projectSchoolUpdate`, `projectSchoolQuantitiesSet`, `projectSchoolDeactivate`, `projectSchoolReactivate`; handler deps `getProjectSchoolFormOptions`, `getProjectSchool`, `createProjectSchool`, `updateProjectSchool`, `setProjectSchoolQuantities`, `deactivateProjectSchool`, `reactivateProjectSchool`; capabilities `canManageSchools` (admin), `canEditSchoolDetails` (admin, operations_manager).

- [ ] **Step 1: Write the failing route tests**

In `edge-api/test/routeMatcher.test.js`, add to the `cases` array right after the `projectSitesList` entry:

```js
    ["GET", "/api/projects/42/sites/form-options", "projectSchoolFormOptions", { id: "42" }],
    ["POST", "/api/projects/42/sites", "projectSchoolCreate", { id: "42" }],
    ["GET", "/api/projects/42/sites/902", "projectSchoolGet", { id: "42", siteId: "902" }],
    ["PATCH", "/api/projects/42/sites/902", "projectSchoolUpdate", { id: "42", siteId: "902" }],
    ["PUT", "/api/projects/42/sites/902/quantities", "projectSchoolQuantitiesSet", { id: "42", siteId: "902" }],
    ["POST", "/api/projects/42/sites/902/deactivate", "projectSchoolDeactivate", { id: "42", siteId: "902" }],
    ["POST", "/api/projects/42/sites/902/reactivate", "projectSchoolReactivate", { id: "42", siteId: "902" }],
```

In `edge-api/test/routeHandlers.test.js`, add a new `it` inside `describe("route handlers", ...)`:

```js
  it("forwards project school routes with project and site ids", async () => {
    const calls = [];
    const record = (name) => async (...args) => { calls.push([name, ...args]); return `${name}-response`; };
    const env = { name: "env" };
    const request = new Request("https://api.example.test/api/projects/42/sites/902");
    const handlers = createRouteHandlers({
      getProjectSchoolFormOptions: record("options"),
      getProjectSchool: record("get"),
      createProjectSchool: record("create"),
      updateProjectSchool: record("update"),
      setProjectSchoolQuantities: record("quantities"),
      deactivateProjectSchool: record("deactivate"),
      reactivateProjectSchool: record("reactivate"),
    });
    assert.equal(await handlers.projectSchoolFormOptions({ request, id: "42", env }), "options-response");
    assert.equal(await handlers.projectSchoolCreate({ request, id: "42", env }), "create-response");
    assert.equal(await handlers.projectSchoolGet({ request, id: "42", siteId: "902", env }), "get-response");
    assert.equal(await handlers.projectSchoolUpdate({ request, id: "42", siteId: "902", env }), "update-response");
    assert.equal(await handlers.projectSchoolQuantitiesSet({ request, id: "42", siteId: "902", env }), "quantities-response");
    assert.equal(await handlers.projectSchoolDeactivate({ request, id: "42", siteId: "902", env }), "deactivate-response");
    assert.equal(await handlers.projectSchoolReactivate({ request, id: "42", siteId: "902", env }), "reactivate-response");
    assert.deepEqual(calls, [
      ["options", request, "42", env],
      ["create", request, "42", env],
      ["get", request, "42", "902", env],
      ["update", request, "42", "902", env],
      ["quantities", request, "42", "902", env],
      ["deactivate", request, "42", "902", env],
      ["reactivate", request, "42", "902", env],
    ]);
  });
```

In `edge-api/test/projectsService.test.js`, in the existing test "lists only linked projects for an excel uploader and returns preview-only capabilities", extend the `assert.deepEqual(detailResponse.data.capabilities, {...})` object with two keys after `canReadProjectAudit: false,`:

```js
      canManageSchools: false,
      canEditSchoolDetails: false,
```

Then add a new test inside the same `describe` (it reuses the file's `createService` helper and `projectRow` fixture):

```js
  it("grants manual school management to admins and detail edits to operations managers", async () => {
    const expectations = [
      ["admin", { canManageSchools: true, canEditSchoolDetails: true }],
      ["operations_manager", { canManageSchools: false, canEditSchoolDetails: true }],
    ];
    for (const [role, expected] of expectations) {
      const { service } = createService({ actor: { sub: "7", role }, project: projectRow });
      const response = await service.getProjectWorkspace(new Request("https://example.test/api/projects/7"), "7", {});
      assert.equal(response.status, 200, role);
      assert.equal(response.data.capabilities.canManageSchools, expected.canManageSchools, role);
      assert.equal(response.data.capabilities.canEditSchoolDetails, expected.canEditSchoolDetails, role);
    }
  });
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `node --test edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js edge-api/test/projectsService.test.js`
Expected: FAIL on the new cases.

- [ ] **Step 3: Add routes**

In `edge-api/src/routeMatcher.js`, after the `projectSitesList` line insert:

```js
  { id: "projectSchoolFormOptions", method: "GET", pattern: /^\/api\/projects\/([^/]+)\/sites\/form-options$/ },
  { id: "projectSchoolCreate", method: "POST", pattern: /^\/api\/projects\/([^/]+)\/sites$/ },
  { id: "projectSchoolGet", method: "GET", pattern: /^\/api\/projects\/([^/]+)\/sites\/([1-9]\d{0,15})$/, paramNames: ["id", "siteId"] },
  { id: "projectSchoolUpdate", method: "PATCH", pattern: /^\/api\/projects\/([^/]+)\/sites\/([1-9]\d{0,15})$/, paramNames: ["id", "siteId"] },
  { id: "projectSchoolQuantitiesSet", method: "PUT", pattern: /^\/api\/projects\/([^/]+)\/sites\/([1-9]\d{0,15})\/quantities$/, paramNames: ["id", "siteId"] },
  { id: "projectSchoolDeactivate", method: "POST", pattern: /^\/api\/projects\/([^/]+)\/sites\/([1-9]\d{0,15})\/deactivate$/, paramNames: ["id", "siteId"] },
  { id: "projectSchoolReactivate", method: "POST", pattern: /^\/api\/projects\/([^/]+)\/sites\/([1-9]\d{0,15})\/reactivate$/, paramNames: ["id", "siteId"] },
```

- [ ] **Step 4: Add handlers**

In `edge-api/src/routeHandlers.js`, add to the destructured deps list (after `listProjectSites,`):

```js
    getProjectSchoolFormOptions,
    getProjectSchool,
    createProjectSchool,
    updateProjectSchool,
    setProjectSchoolQuantities,
    deactivateProjectSchool,
    reactivateProjectSchool,
```

and to the handler map (after the `projectSitesList` handler):

```js
    projectSchoolFormOptions: ({ request, id, env }) => getProjectSchoolFormOptions(request, id, env),
    projectSchoolCreate: ({ request, id, env }) => createProjectSchool(request, id, env),
    projectSchoolGet: ({ request, id, siteId, env }) => getProjectSchool(request, id, siteId, env),
    projectSchoolUpdate: ({ request, id, siteId, env }) => updateProjectSchool(request, id, siteId, env),
    projectSchoolQuantitiesSet: ({ request, id, siteId, env }) => setProjectSchoolQuantities(request, id, siteId, env),
    projectSchoolDeactivate: ({ request, id, siteId, env }) => deactivateProjectSchool(request, id, siteId, env),
    projectSchoolReactivate: ({ request, id, siteId, env }) => reactivateProjectSchool(request, id, siteId, env),
```

- [ ] **Step 5: Construct the service in the application**

In `edge-api/src/services/applicationService.js`:
- add `import { createProjectSchoolService } from "./projectSchoolService.js";` next to the `createProjectSiteImportService` import;
- after the `createProjectSiteImportService({...});` block add:

```js
const {
  getFormOptions: getProjectSchoolFormOptions,
  getSchool: getProjectSchool,
  createSchool: createProjectSchool,
  updateSchool: updateProjectSchool,
  setSchoolQuantities: setProjectSchoolQuantities,
  deactivateSchool: deactivateProjectSchool,
  reactivateSchool: reactivateProjectSchool,
} = createProjectSchoolService({
  getDatabase,
  json,
  requireRoles,
});
```

- in the object that lists `listProjectSites,` (around line 377) add the seven names after it, in the same order as Step 4.

- [ ] **Step 6: Add capabilities**

In `edge-api/src/services/projectsService.js` `projectCapabilities`, add two keys:

```js
    canManageSchools: isAdmin,
    canEditSchoolDetails: isManager,
```

- [ ] **Step 7: Run the full Worker suite and lint**

Run: `npm --prefix edge-api test 2>&1 | tail -15 && npm --prefix edge-api run lint`
Expected: all tests pass; lint clean.

- [ ] **Step 8: Commit**

```bash
git add edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/src/services/applicationService.js edge-api/src/services/projectsService.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js edge-api/test/projectsService.test.js
git commit -m "Wire project school routes and capabilities

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Frontend API client and repository

**Files:**
- Modify: `frontend/src/services/projectsApi.js` (inside `createRemoteProjectsApi`, after `listSites`)
- Modify: `frontend/src/repositories/coreRepository.js` (after `listSites`, around line 47)
- Test: `frontend/src/services/projectsApi.test.js`

**Interfaces:**
- Produces on `coreRepository.projects`: `getSchoolFormOptions(projectId)`, `getSchool(projectId, siteId)`, `createSchool(projectId, payload, idempotencyKey)`, `updateSchool(projectId, siteId, payload, idempotencyKey)`, `setSchoolQuantities(projectId, siteId, payload, idempotencyKey)`, `deactivateSchool(projectId, siteId, payload, idempotencyKey)`, `reactivateSchool(projectId, siteId, payload, idempotencyKey)` — each resolves to the response `data` object.

- [ ] **Step 1: Write the failing client test**

Append to `frontend/src/services/projectsApi.test.js` (reuse the file's existing import of `createRemoteProjectsApi`; if it imports differently, follow that import):

```js
describe('project school commands', () => {
  const apiClient = { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn() };
  const api = createRemoteProjectsApi(apiClient);
  const key = '3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d';

  beforeEach(() => jest.clearAllMocks());

  it('reads form options and a school', () => {
    api.getSchoolFormOptions(10);
    api.getSchool(10, 902);
    expect(apiClient.get).toHaveBeenNthCalledWith(1, '/projects/10/sites/form-options');
    expect(apiClient.get).toHaveBeenNthCalledWith(2, '/projects/10/sites/902');
  });

  it('sends school commands with an idempotency key', () => {
    const config = { headers: { 'Idempotency-Key': key } };
    api.createSchool(10, { name: 'م' }, key);
    api.updateSchool(10, 902, { expectedVersion: 2 }, key);
    api.setSchoolQuantities(10, 902, { expectedVersion: 2 }, key);
    api.deactivateSchool(10, 902, { expectedVersion: 2 }, key);
    api.reactivateSchool(10, 902, { expectedVersion: 3 }, key);
    expect(apiClient.post).toHaveBeenCalledWith('/projects/10/sites', { name: 'م' }, config);
    expect(apiClient.patch).toHaveBeenCalledWith('/projects/10/sites/902', { expectedVersion: 2 }, config);
    expect(apiClient.put).toHaveBeenCalledWith('/projects/10/sites/902/quantities', { expectedVersion: 2 }, config);
    expect(apiClient.post).toHaveBeenCalledWith('/projects/10/sites/902/deactivate', { expectedVersion: 2 }, config);
    expect(apiClient.post).toHaveBeenCalledWith('/projects/10/sites/902/reactivate', { expectedVersion: 3 }, config);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd /home/bob/rentit/.worktrees/manual-project-school-entry/frontend && CI=true npx react-scripts test --watchAll=false src/services/projectsApi.test.js 2>&1 | tail -20`
(If the project uses a different runner, run `npm run test:ci -- src/services/projectsApi.test.js`; check `frontend/package.json` `scripts.test:ci`.)
Expected: FAIL — `api.getSchoolFormOptions is not a function`.

- [ ] **Step 3: Add client methods**

In `frontend/src/services/projectsApi.js`, after the `listSites:` entry add:

```js
    getSchoolFormOptions: (projectId) => apiClient.get(`${projectPath(projectId)}/sites/form-options`),
    getSchool: (projectId, siteId) => apiClient.get(`${projectPath(projectId)}/sites/${encodeURIComponent(String(siteId))}`),
    createSchool: (projectId, payload, idempotencyKey = createKey()) =>
      apiClient.post(`${projectPath(projectId)}/sites`, payload, commandConfig(idempotencyKey)),
    updateSchool: (projectId, siteId, payload, idempotencyKey = createKey()) =>
      apiClient.patch(`${projectPath(projectId)}/sites/${encodeURIComponent(String(siteId))}`, payload, commandConfig(idempotencyKey)),
    setSchoolQuantities: (projectId, siteId, payload, idempotencyKey = createKey()) =>
      apiClient.put(`${projectPath(projectId)}/sites/${encodeURIComponent(String(siteId))}/quantities`, payload, commandConfig(idempotencyKey)),
    deactivateSchool: (projectId, siteId, payload, idempotencyKey = createKey()) =>
      apiClient.post(`${projectPath(projectId)}/sites/${encodeURIComponent(String(siteId))}/deactivate`, payload, commandConfig(idempotencyKey)),
    reactivateSchool: (projectId, siteId, payload, idempotencyKey = createKey()) =>
      apiClient.post(`${projectPath(projectId)}/sites/${encodeURIComponent(String(siteId))}/reactivate`, payload, commandConfig(idempotencyKey)),
```

In `frontend/src/repositories/coreRepository.js`, after the `listSites` method add:

```js
    async getSchoolFormOptions(projectId) {
      return getPayloadData(await projectsService.getSchoolFormOptions(projectId));
    },

    async getSchool(projectId, siteId) {
      return getPayloadData(await projectsService.getSchool(projectId, siteId));
    },

    async createSchool(projectId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.createSchool(projectId, payload, idempotencyKey));
    },

    async updateSchool(projectId, siteId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.updateSchool(projectId, siteId, payload, idempotencyKey));
    },

    async setSchoolQuantities(projectId, siteId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.setSchoolQuantities(projectId, siteId, payload, idempotencyKey));
    },

    async deactivateSchool(projectId, siteId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.deactivateSchool(projectId, siteId, payload, idempotencyKey));
    },

    async reactivateSchool(projectId, siteId, payload, idempotencyKey) {
      return getPayloadData(await projectsService.reactivateSchool(projectId, siteId, payload, idempotencyKey));
    },
```

- [ ] **Step 4: Run it and confirm it passes**

Run the Step 2 command again. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/services/projectsApi.js frontend/src/repositories/coreRepository.js frontend/src/services/projectsApi.test.js
git commit -m "Add project school API client methods

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: School form component

**Files:**
- Create: `frontend/src/pages/ProjectSchoolForm.jsx`
- Test: `frontend/src/pages/ProjectSchoolForm.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.css` (append styles)

**Interfaces:**
- Consumes: Task 7 repository methods.
- Produces: `export default function ProjectSchoolForm({ projectId, siteId = null, lang = 'ar', canManageSchools = false, onClose, onSaved })`. `onSaved(result)` receives the last command result (`{ siteId, siteCode, siteCodeProvisional, status, version, ... }`).

Behaviour:
- Loads `getSchoolFormOptions(projectId)`; when `siteId` is set, also `getSchool(projectId, siteId)`.
- Create mode (`siteId === null`, admin only): fields name, siteCode, area (select), city (select filtered by area), educationOffice, address, latitude, longitude, the four contacts with phones, notes, one quantity input per equipment type, reason (required). Submits `createSchool` once.
- Edit mode: same detail fields (area shown read-only). Quantities shown only when `canManageSchools`; each shows "installed: N" hint and uses `min={executedMinimum}`. On save: if any detail changed → `updateSchool` with `expectedVersion`; then if quantities changed → `setSchoolQuantities` with the version returned by the previous call. The reason field appears and is required only when quantities changed.
- Deactivate/reactivate (admin, edit mode): confirmation area with its own reason (≥10 chars). Deactivate disabled with the `hasExecutionHint` text when `school.hasExecution`.
- Error `code` values map to copy keys; unknown codes show `saveFailed`. `PROJECT_SCHOOL_VERSION_CONFLICT` shows a reload button that re-fetches the school.
- Each submit generates one idempotency key per command via `window.crypto.randomUUID()`.

- [ ] **Step 1: Write the failing tests**

Create `frontend/src/pages/ProjectSchoolForm.test.jsx`:

```jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectSchoolForm from './ProjectSchoolForm';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    projects: {
      getSchoolFormOptions: jest.fn(),
      getSchool: jest.fn(),
      createSchool: jest.fn(),
      updateSchool: jest.fn(),
      setSchoolQuantities: jest.fn(),
      deactivateSchool: jest.fn(),
      reactivateSchool: jest.fn(),
    },
  },
}));

const options = {
  equipmentTypes: [{ id: 14, code: 'split', nameAr: 'سبلت', nameEn: 'Split', unitName: 'unit' }],
  areas: [{ id: 16, code: 'QTF', name: 'القطيف', cities: [{ id: 3, cityCode: 'qatif', nameAr: 'القطيف', nameEn: 'Qatif' }] }],
};
const school = {
  id: 902, projectAreaId: 16, projectAreaCityId: 3, siteCode: '55167', siteCodeProvisional: false, version: 2,
  name: 'الابتدائية الخامسة بصفوى', status: 'active', educationOffice: '', address: '', latitude: null, longitude: null,
  contactName: '', contactPhone: '', engineerName: '', engineerPhone: '', supervisorName: '', supervisorPhone: '',
  guardName: '', guardPhone: '', notes: '', stage: 'assigned',
  quantities: [{ equipmentTypeId: 14, units: 13, executedMinimum: 8 }], hasExecution: true,
};

let container;
let root;

async function render(props) {
  await act(async () => { root.render(<ProjectSchoolForm projectId={10} lang="ar" onClose={jest.fn()} onSaved={jest.fn()} {...props} />); });
}

function setValue(element, value) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set;
  setter.call(element, value);
  // React listens to "input" for text fields and "change" for selects.
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  jest.clearAllMocks();
  window.crypto.randomUUID = jest.fn(() => '3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d');
  coreRepository.projects.getSchoolFormOptions.mockResolvedValue(options);
  coreRepository.projects.getSchool.mockResolvedValue(school);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it('creates a school with a reason and quantities', async () => {
  const onSaved = jest.fn();
  coreRepository.projects.createSchool.mockResolvedValue({ siteId: 5, siteCode: '90001', siteCodeProvisional: true, version: 1 });
  await render({ canManageSchools: true, onSaved });
  await act(async () => {
    setValue(container.querySelector('input[name="name"]'), 'مدرسة جديدة');
    setValue(container.querySelector('select[name="projectAreaId"]'), '16');
    setValue(container.querySelector('input[name="quantity-14"]'), '6');
    setValue(container.querySelector('textarea[name="reason"]'), 'إضافة مدرسة معتمدة من العميل');
  });
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(coreRepository.projects.createSchool).toHaveBeenCalledWith(10, expect.objectContaining({
    name: 'مدرسة جديدة', siteCode: '', projectAreaId: 16, quantities: [{ equipmentTypeId: 14, units: 6 }], reason: 'إضافة مدرسة معتمدة من العميل',
  }), '3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d');
  expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ siteId: 5 }));
});

it('hides quantities and deactivation from operations managers', async () => {
  await render({ siteId: 902, canManageSchools: false });
  expect(container.querySelector('input[name="quantity-14"]')).toBeNull();
  expect(container.querySelector('[data-testid="school-deactivate"]')).toBeNull();
  expect(container.querySelector('textarea[name="reason"]')).toBeNull();
});

it('updates details only when quantities are unchanged', async () => {
  coreRepository.projects.updateSchool.mockResolvedValue({ siteId: 902, version: 3 });
  await render({ siteId: 902, canManageSchools: true });
  await act(async () => { setValue(container.querySelector('input[name="contactPhone"]'), '0550000000'); });
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(coreRepository.projects.updateSchool).toHaveBeenCalledWith(10, 902, expect.objectContaining({ expectedVersion: 2, contactPhone: '0550000000' }), expect.any(String));
  expect(coreRepository.projects.setSchoolQuantities).not.toHaveBeenCalled();
});

it('requires a reason when quantities change and uses the returned version', async () => {
  coreRepository.projects.setSchoolQuantities.mockResolvedValue({ siteId: 902, version: 3 });
  await render({ siteId: 902, canManageSchools: true });
  const quantity = container.querySelector('input[name="quantity-14"]');
  expect(quantity.getAttribute('min')).toBe('8');
  await act(async () => { setValue(quantity, '12'); });
  expect(container.querySelector('textarea[name="reason"]')).not.toBeNull();
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(coreRepository.projects.setSchoolQuantities).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]').textContent).toContain('سبب');
  await act(async () => { setValue(container.querySelector('textarea[name="reason"]'), 'تعديل الكمية حسب تحديث الميدان'); });
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(coreRepository.projects.setSchoolQuantities).toHaveBeenCalledWith(10, 902, {
    expectedVersion: 2, quantities: [{ equipmentTypeId: 14, units: 12 }], reason: 'تعديل الكمية حسب تحديث الميدان',
  }, expect.any(String));
});

it('disables deactivation when the school has execution', async () => {
  await render({ siteId: 902, canManageSchools: true });
  const button = container.querySelector('[data-testid="school-deactivate"]');
  expect(button.disabled).toBe(true);
  expect(container.textContent).toContain('لا يمكن تعطيل');
});

it('shows a reload action on version conflict', async () => {
  coreRepository.projects.updateSchool.mockRejectedValue({ response: { data: { code: 'PROJECT_SCHOOL_VERSION_CONFLICT' } } });
  await render({ siteId: 902, canManageSchools: false });
  await act(async () => { setValue(container.querySelector('input[name="name"]'), 'اسم جديد'); });
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(container.querySelector('[role="alert"]').textContent).toContain('عدّل');
  const reload = container.querySelector('[data-testid="school-reload"]');
  await act(async () => { reload.click(); });
  expect(coreRepository.projects.getSchool).toHaveBeenCalledTimes(2);
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd frontend && CI=true npx react-scripts test --watchAll=false src/pages/ProjectSchoolForm.test.jsx 2>&1 | tail -20`
Expected: FAIL — cannot find module `./ProjectSchoolForm`.

- [ ] **Step 3: Implement the component**

Create `frontend/src/pages/ProjectSchoolForm.jsx`:

```jsx
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import coreRepository from '../repositories/coreRepository';

const copy = {
  ar: {
    createTitle: 'إضافة مدرسة', editTitle: 'تعديل بيانات المدرسة', basic: 'البيانات الأساسية', location: 'الموقع',
    contacts: 'جهات الاتصال', quantities: 'الكميات', name: 'اسم المدرسة', siteCode: 'الرقم الوزاري',
    siteCodeHint: 'اتركه فارغاً ليُعطى رقماً مؤقتاً يمكن تعديله لاحقاً', area: 'المنطقة', city: 'المدينة',
    noCity: 'بدون مدينة', office: 'مكتب التعليم', address: 'العنوان', latitude: 'خط العرض', longitude: 'خط الطول',
    checkMap: 'التحقق على الخريطة', contactName: 'مسؤول المدرسة', contactPhone: 'جوال مسؤول المدرسة',
    engineerName: 'المهندس', engineerPhone: 'جوال المهندس', supervisorName: 'المشرف', supervisorPhone: 'جوال المشرف',
    guardName: 'الحارس', guardPhone: 'جوال الحارس', notes: 'ملاحظات', installed: 'المنفّذ: {n} (الحد الأدنى)',
    reason: 'سبب التعديل', reasonHint: 'مطلوب عند الإضافة أو تغيير الكميات (10 أحرف على الأقل)', save: 'حفظ',
    saving: 'جارٍ الحفظ...', cancel: 'إلغاء', loading: 'جارٍ التحميل...', provisional: 'رقم مؤقت',
    deactivate: 'تعطيل المدرسة', reactivate: 'إعادة تفعيل المدرسة', statusReason: 'سبب التعطيل أو إعادة التفعيل',
    hasExecutionHint: 'لا يمكن تعطيل مدرسة مسندة لفريق أو فيها تسليم أو تركيب.', reload: 'إعادة التحميل',
    nothingChanged: 'لا توجد تغييرات للحفظ.', loadFailed: 'تعذر تحميل بيانات المدرسة.', saveFailed: 'تعذر الحفظ. حاول مرة أخرى.',
    errors: {
      PROJECT_SCHOOL_REASON_REQUIRED: 'اكتب سبباً من 10 أحرف على الأقل.',
      PROJECT_SCHOOL_NAME_REQUIRED: 'اسم المدرسة مطلوب.',
      PROJECT_SCHOOL_AREA_INVALID: 'اختر المنطقة.',
      PROJECT_SCHOOL_CITY_INVALID: 'المدينة لا تتبع هذه المنطقة.',
      PROJECT_SCHOOL_LOCATION_INVALID: 'أدخل خط العرض وخط الطول معاً وبقيم صحيحة.',
      PROJECT_SCHOOL_PHONE_INVALID: 'رقم الجوال غير صحيح.',
      PROJECT_SCHOOL_CODE_DUPLICATE: 'الرقم الوزاري مستخدم لمدرسة أخرى في المشروع.',
      PROJECT_SCHOOL_QUANTITY_BELOW_EXECUTED: 'لا يمكن أن تقل الكمية عن المنفّذ فعلياً.',
      PROJECT_SCHOOL_QUANTITIES_INVALID: 'الكميات غير صحيحة.',
      PROJECT_SCHOOL_HAS_EXECUTION: 'لا يمكن تعطيل مدرسة فيها تسليم أو تركيب.',
      PROJECT_SCHOOL_ASSIGNED: 'لا يمكن تعطيل مدرسة مسندة لفريق.',
      PROJECT_SCHOOL_VERSION_CONFLICT: 'عدّل شخص آخر هذه المدرسة. أعد التحميل ثم كرر التعديل.',
      PROJECT_SCHOOL_CONFIGURATION_DRIFT: 'يوجد استيراد Excel غير منشور. انشر إعدادات المشروع أولاً.',
      PROJECT_SCHOOL_ACCESS_DENIED: 'لا تملك صلاحية هذا الإجراء.',
    },
  },
  en: {
    createTitle: 'Add school', editTitle: 'Edit school details', basic: 'Basic details', location: 'Location',
    contacts: 'Contacts', quantities: 'Quantities', name: 'School name', siteCode: 'Ministry code',
    siteCodeHint: 'Leave empty to assign a provisional code you can change later', area: 'Area', city: 'City',
    noCity: 'No city', office: 'Education office', address: 'Address', latitude: 'Latitude', longitude: 'Longitude',
    checkMap: 'Check on map', contactName: 'School contact', contactPhone: 'School contact phone',
    engineerName: 'Engineer', engineerPhone: 'Engineer phone', supervisorName: 'Supervisor', supervisorPhone: 'Supervisor phone',
    guardName: 'Guard', guardPhone: 'Guard phone', notes: 'Notes', installed: 'Executed: {n} (minimum)',
    reason: 'Reason', reasonHint: 'Required when adding or changing quantities (at least 10 characters)', save: 'Save',
    saving: 'Saving...', cancel: 'Cancel', loading: 'Loading...', provisional: 'Provisional code',
    deactivate: 'Deactivate school', reactivate: 'Reactivate school', statusReason: 'Deactivation or reactivation reason',
    hasExecutionHint: 'A school assigned to a team or with deliveries or installations cannot be deactivated.', reload: 'Reload',
    nothingChanged: 'Nothing to save.', loadFailed: 'Could not load the school.', saveFailed: 'Could not save. Try again.',
    errors: {
      PROJECT_SCHOOL_REASON_REQUIRED: 'Enter a reason of at least 10 characters.',
      PROJECT_SCHOOL_NAME_REQUIRED: 'School name is required.',
      PROJECT_SCHOOL_AREA_INVALID: 'Choose an area.',
      PROJECT_SCHOOL_CITY_INVALID: 'The city does not belong to this area.',
      PROJECT_SCHOOL_LOCATION_INVALID: 'Enter both latitude and longitude with valid values.',
      PROJECT_SCHOOL_PHONE_INVALID: 'Phone number is invalid.',
      PROJECT_SCHOOL_CODE_DUPLICATE: 'This ministry code is already used in the project.',
      PROJECT_SCHOOL_QUANTITY_BELOW_EXECUTED: 'Quantity cannot be below executed units.',
      PROJECT_SCHOOL_QUANTITIES_INVALID: 'Quantities are invalid.',
      PROJECT_SCHOOL_HAS_EXECUTION: 'A school with deliveries or installations cannot be deactivated.',
      PROJECT_SCHOOL_ASSIGNED: 'A school assigned to a team cannot be deactivated.',
      PROJECT_SCHOOL_VERSION_CONFLICT: 'Someone else changed this school. Reload and try again.',
      PROJECT_SCHOOL_CONFIGURATION_DRIFT: 'An Excel import is not published yet. Publish the project configuration first.',
      PROJECT_SCHOOL_ACCESS_DENIED: 'You do not have permission for this action.',
    },
  },
};

const DETAIL_KEYS = ['name', 'siteCode', 'educationOffice', 'address', 'contactName', 'contactPhone', 'engineerName',
  'engineerPhone', 'supervisorName', 'supervisorPhone', 'guardName', 'guardPhone', 'notes'];
const CONTACT_KEYS = ['contactName', 'contactPhone', 'engineerName', 'engineerPhone', 'supervisorName', 'supervisorPhone', 'guardName', 'guardPhone'];

function emptyForm() {
  return {
    name: '', siteCode: '', projectAreaId: '', projectAreaCityId: '', educationOffice: '', address: '',
    latitude: '', longitude: '', contactName: '', contactPhone: '', engineerName: '', engineerPhone: '',
    supervisorName: '', supervisorPhone: '', guardName: '', guardPhone: '', notes: '',
  };
}

function formFromSchool(school) {
  const form = emptyForm();
  DETAIL_KEYS.forEach((key) => { form[key] = school[key] || ''; });
  form.projectAreaId = String(school.projectAreaId || '');
  form.projectAreaCityId = school.projectAreaCityId ? String(school.projectAreaCityId) : '';
  form.latitude = school.latitude === null || school.latitude === undefined ? '' : String(school.latitude);
  form.longitude = school.longitude === null || school.longitude === undefined ? '' : String(school.longitude);
  return form;
}

function detailPayload(form) {
  const payload = {};
  DETAIL_KEYS.forEach((key) => { payload[key] = form[key].trim(); });
  payload.projectAreaCityId = form.projectAreaCityId ? Number(form.projectAreaCityId) : null;
  payload.latitude = form.latitude === '' ? null : Number(form.latitude);
  payload.longitude = form.longitude === '' ? null : Number(form.longitude);
  return payload;
}

function errorCode(error) {
  return error?.response?.data?.code || error?.code || '';
}

function newKey() {
  return window.crypto?.randomUUID?.() || `school-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function ProjectSchoolForm({ projectId, siteId = null, lang = 'ar', canManageSchools = false, onClose, onSaved }) {
  const ui = copy[lang] || copy.ar;
  const isCreate = siteId === null || siteId === undefined;
  const [options, setOptions] = useState({ equipmentTypes: [], areas: [] });
  const [school, setSchool] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [quantities, setQuantities] = useState({});
  const [reason, setReason] = useState('');
  const [statusReason, setStatusReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState({ code: '', text: '' });

  const load = useCallback(async () => {
    setLoading(true);
    setError({ code: '', text: '' });
    try {
      const [nextOptions, nextSchool] = await Promise.all([
        coreRepository.projects.getSchoolFormOptions(projectId),
        isCreate ? Promise.resolve(null) : coreRepository.projects.getSchool(projectId, siteId),
      ]);
      setOptions({ equipmentTypes: nextOptions.equipmentTypes || [], areas: nextOptions.areas || [] });
      setSchool(nextSchool);
      setForm(nextSchool ? formFromSchool(nextSchool) : emptyForm());
      const initial = {};
      (nextOptions.equipmentTypes || []).forEach((type) => {
        const current = nextSchool?.quantities?.find((item) => item.equipmentTypeId === type.id);
        initial[type.id] = String(current ? current.units : 0);
      });
      setQuantities(initial);
      setReason('');
      setStatusReason('');
    } catch {
      setError({ code: '', text: ui.loadFailed });
    } finally {
      setLoading(false);
    }
  }, [isCreate, projectId, siteId, ui.loadFailed]);

  useEffect(() => { load(); }, [load]);

  const selectedArea = options.areas.find((area) => String(area.id) === String(form.projectAreaId));
  const quantityList = options.equipmentTypes.map((type) => ({ equipmentTypeId: type.id, units: Number(quantities[type.id] || 0) }));
  const quantitiesChanged = useMemo(() => {
    if (isCreate || !school) return false;
    return quantityList.some((item) => {
      const current = school.quantities?.find((entry) => entry.equipmentTypeId === item.equipmentTypeId);
      return (current ? current.units : 0) !== item.units;
    });
  }, [isCreate, quantityList, school]);
  const detailsChanged = !isCreate && school
    && JSON.stringify(detailPayload(form)) !== JSON.stringify(detailPayload(formFromSchool(school)));
  const showReason = isCreate || (canManageSchools && quantitiesChanged);

  const fail = (caught) => {
    const code = errorCode(caught);
    setError({ code, text: ui.errors[code] || ui.saveFailed });
  };

  const update = (key) => (event) => setForm((current) => ({
    ...current,
    [key]: event.target.value,
    ...(key === 'projectAreaId' ? { projectAreaCityId: '' } : {}),
  }));

  async function handleSubmit(event) {
    event.preventDefault();
    setError({ code: '', text: '' });
    if (showReason && reason.trim().length < 10) {
      setError({ code: 'PROJECT_SCHOOL_REASON_REQUIRED', text: ui.errors.PROJECT_SCHOOL_REASON_REQUIRED });
      return;
    }
    setSaving(true);
    try {
      if (isCreate) {
        const result = await coreRepository.projects.createSchool(projectId, {
          ...detailPayload(form), projectAreaId: Number(form.projectAreaId), quantities: quantityList, reason: reason.trim(),
        }, newKey());
        onSaved?.(result);
        return;
      }
      if (!detailsChanged && !quantitiesChanged) {
        setError({ code: '', text: ui.nothingChanged });
        return;
      }
      let version = school.version;
      let result = null;
      if (detailsChanged) {
        result = await coreRepository.projects.updateSchool(projectId, siteId, { expectedVersion: version, ...detailPayload(form) }, newKey());
        version = result.version;
      }
      if (canManageSchools && quantitiesChanged) {
        result = await coreRepository.projects.setSchoolQuantities(projectId, siteId, {
          expectedVersion: version, quantities: quantityList, reason: reason.trim(),
        }, newKey());
      }
      onSaved?.(result);
    } catch (caught) {
      fail(caught);
    } finally {
      setSaving(false);
    }
  }

  async function handleStatus(nextAction) {
    setError({ code: '', text: '' });
    if (statusReason.trim().length < 10) {
      setError({ code: 'PROJECT_SCHOOL_REASON_REQUIRED', text: ui.errors.PROJECT_SCHOOL_REASON_REQUIRED });
      return;
    }
    setSaving(true);
    try {
      const payload = { expectedVersion: school.version, reason: statusReason.trim() };
      const result = nextAction === 'deactivate'
        ? await coreRepository.projects.deactivateSchool(projectId, siteId, payload, newKey())
        : await coreRepository.projects.reactivateSchool(projectId, siteId, { ...payload, quantities: quantityList }, newKey());
      onSaved?.(result);
    } catch (caught) {
      fail(caught);
    } finally {
      setSaving(false);
    }
  }

  const field = (key, props = {}) => (
    <label className="project-school-form-field">
      <span>{ui[key]}</span>
      <input name={key} value={form[key]} onChange={update(key)} {...props} />
    </label>
  );
  const mapUrl = form.latitude !== '' && form.longitude !== ''
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${form.latitude},${form.longitude}`)}`
    : '';

  return (
    <aside className="project-school-form-panel" role="dialog" aria-modal="true" aria-label={isCreate ? ui.createTitle : ui.editTitle}>
      <header>
        <h2>{isCreate ? ui.createTitle : ui.editTitle}</h2>
        {school?.siteCodeProvisional ? <span className="project-school-provisional">{ui.provisional}</span> : null}
      </header>
      {loading ? <p role="status">{ui.loading}</p> : (
        <form onSubmit={handleSubmit} noValidate>
          {error.text ? (
            <div className="project-form-error" role="alert">
              {error.text}
              {error.code === 'PROJECT_SCHOOL_VERSION_CONFLICT'
                ? <button type="button" data-testid="school-reload" onClick={load}>{ui.reload}</button>
                : null}
            </div>
          ) : null}
          <fieldset>
            <legend>{ui.basic}</legend>
            {field('name', { required: true, maxLength: 300 })}
            <label className="project-school-form-field">
              <span>{ui.siteCode}</span>
              <input name="siteCode" value={form.siteCode} onChange={update('siteCode')} maxLength={80} />
              <small>{ui.siteCodeHint}</small>
            </label>
            <label className="project-school-form-field">
              <span>{ui.area}</span>
              <select name="projectAreaId" value={form.projectAreaId} onChange={update('projectAreaId')} disabled={!isCreate} required>
                <option value="">—</option>
                {options.areas.map((area) => <option key={area.id} value={area.id}>{area.name || area.code}</option>)}
              </select>
            </label>
            <label className="project-school-form-field">
              <span>{ui.city}</span>
              <select name="projectAreaCityId" value={form.projectAreaCityId} onChange={update('projectAreaCityId')}>
                <option value="">{ui.noCity}</option>
                {(selectedArea?.cities || []).map((city) => (
                  <option key={city.id} value={city.id}>{lang === 'ar' ? city.nameAr || city.cityCode : city.nameEn || city.cityCode}</option>
                ))}
              </select>
            </label>
            {field('educationOffice', { maxLength: 200 })}
          </fieldset>
          <fieldset>
            <legend>{ui.location}</legend>
            {field('address', { maxLength: 500 })}
            {field('latitude', { type: 'number', step: 'any', min: -90, max: 90 })}
            {field('longitude', { type: 'number', step: 'any', min: -180, max: 180 })}
            {mapUrl ? <a href={mapUrl} target="_blank" rel="noreferrer">{ui.checkMap}</a> : null}
          </fieldset>
          <fieldset>
            <legend>{ui.contacts}</legend>
            {CONTACT_KEYS.map((key) => (
              <React.Fragment key={key}>{field(key, { maxLength: key.endsWith('Phone') ? 40 : 200, inputMode: key.endsWith('Phone') ? 'tel' : undefined })}</React.Fragment>
            ))}
            <label className="project-school-form-field">
              <span>{ui.notes}</span>
              <textarea name="notes" value={form.notes} onChange={update('notes')} maxLength={2000} />
            </label>
          </fieldset>
          {canManageSchools ? (
            <fieldset>
              <legend>{ui.quantities}</legend>
              {options.equipmentTypes.map((type) => {
                const minimum = school?.quantities?.find((item) => item.equipmentTypeId === type.id)?.executedMinimum || 0;
                return (
                  <label key={type.id} className="project-school-form-field">
                    <span>{lang === 'ar' ? type.nameAr || type.code : type.nameEn || type.code}</span>
                    <input
                      name={`quantity-${type.id}`}
                      type="number"
                      min={minimum}
                      step="1"
                      value={quantities[type.id] ?? '0'}
                      onChange={(event) => setQuantities((current) => ({ ...current, [type.id]: event.target.value }))}
                    />
                    {minimum > 0 ? <small>{ui.installed.replace('{n}', String(minimum))}</small> : null}
                  </label>
                );
              })}
            </fieldset>
          ) : null}
          {showReason ? (
            <label className="project-school-form-field">
              <span>{ui.reason}</span>
              <textarea name="reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} required />
              <small>{ui.reasonHint}</small>
            </label>
          ) : null}
          <div className="project-school-form-actions">
            <button type="submit" disabled={saving}>{saving ? ui.saving : ui.save}</button>
            <button type="button" onClick={onClose}>{ui.cancel}</button>
          </div>
          {!isCreate && canManageSchools && school ? (
            <section className="project-school-form-status">
              <label className="project-school-form-field">
                <span>{ui.statusReason}</span>
                <textarea name="statusReason" value={statusReason} onChange={(event) => setStatusReason(event.target.value)} maxLength={1000} />
              </label>
              {school.status === 'active' ? (
                <>
                  <button type="button" data-testid="school-deactivate" disabled={saving || school.hasExecution} onClick={() => handleStatus('deactivate')}>{ui.deactivate}</button>
                  {school.hasExecution ? <small>{ui.hasExecutionHint}</small> : null}
                </>
              ) : (
                <button type="button" data-testid="school-reactivate" disabled={saving} onClick={() => handleStatus('reactivate')}>{ui.reactivate}</button>
              )}
            </section>
          ) : null}
        </form>
      )}
    </aside>
  );
}
```

- [ ] **Step 4: Add styles**

Append to `frontend/src/pages/ProjectWorkspace.css`:

```css
.project-school-form-panel {
  position: fixed;
  inset-block: 0;
  inset-inline-end: 0;
  z-index: 40;
  width: min(560px, 100vw);
  overflow-y: auto;
  padding: 20px 16px 32px;
  background: var(--surface, #fff);
  box-shadow: -8px 0 24px rgba(15, 23, 42, 0.18);
}
.project-school-form-panel header { display: flex; align-items: center; gap: 12px; }
.project-school-form-panel fieldset { border: 1px solid var(--border, #e2e8f0); border-radius: 12px; margin: 12px 0; padding: 12px; display: grid; gap: 10px; }
.project-school-form-field { display: grid; gap: 4px; }
.project-school-form-field input,
.project-school-form-field select,
.project-school-form-field textarea { width: 100%; box-sizing: border-box; }
.project-school-form-field small { color: var(--muted, #64748b); }
.project-school-form-actions,
.project-school-form-status { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; align-items: center; }
.project-school-provisional { border-radius: 999px; padding: 2px 10px; font-size: 0.8rem; background: #fef3c7; color: #92400e; }
```

- [ ] **Step 5: Run the tests and confirm they pass**

Run the Step 2 command. Expected: PASS, 6 tests.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/pages/ProjectSchoolForm.jsx frontend/src/pages/ProjectSchoolForm.test.jsx frontend/src/pages/ProjectWorkspace.css
git commit -m "Add project school create/edit form

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Registry and school page integration

**Files:**
- Modify: `frontend/src/pages/ProjectSchoolRegistry.jsx`
- Modify: `frontend/src/pages/ProjectSchoolRegistry.test.jsx`
- Modify: `frontend/src/pages/ProjectSchoolPage.jsx`
- Modify: `frontend/src/pages/ProjectSchoolPage.test.jsx`

**Interfaces:**
- Consumes: `ProjectSchoolForm` (Task 8); capabilities `canManageSchools`, `canEditSchoolDetails` (Task 6); list DTO `siteCodeProvisional` (Task 4).

- [ ] **Step 1: Write the failing registry tests**

In `frontend/src/pages/ProjectSchoolRegistry.test.jsx`:
- extend the `jest.mock` `projects` object with `getSchoolFormOptions: jest.fn()`, `getSchool: jest.fn()`, `createSchool: jest.fn()`;
- add `siteCodeProvisional: true` to the first site in `sitePage` (id `51`);
- add these tests inside the file's top-level `describe`. They use the file's existing `renderRegistry({ capabilities, lang })` helper (it mocks `listSites`/`listSiteImports`, renders with `projectId="7"`, and returns `{ container, unmount }`):

```jsx
it('requests active schools by default and all schools when the inactive toggle is on', async () => {
  const { container, unmount } = await renderRegistry({ lang: 'ar', capabilities: { canBrowseRegistry: true, canCommitSiteImport: true, canPreviewSiteImport: true, canManageSchools: true, canEditSchoolDetails: true } });
  expect(coreRepository.projects.listSites).toHaveBeenLastCalledWith('7', expect.objectContaining({ status: 'active' }));
  const toggle = container.querySelector('input[name="includeInactive"]');
  await act(async () => { toggle.click(); await flush(); });
  expect(coreRepository.projects.listSites.mock.calls.at(-1)[1]).not.toHaveProperty('status');
  await unmount();
});

it('shows add and edit actions by capability and marks provisional codes', async () => {
  const { container, unmount } = await renderRegistry({ lang: 'ar', capabilities: { canBrowseRegistry: true, canManageSchools: false, canEditSchoolDetails: true } });
  expect(container.querySelector('[data-testid="school-add"]')).toBeNull();
  expect(container.querySelector('[data-testid="school-edit-51"]')).not.toBeNull();
  expect(container.textContent).toContain('رقم مؤقت');
  await unmount();
});

it('opens the form from the add button', async () => {
  coreRepository.projects.getSchoolFormOptions.mockResolvedValue({ equipmentTypes: [], areas: [] });
  const { container, unmount } = await renderRegistry({ lang: 'ar', capabilities: { canBrowseRegistry: true, canManageSchools: true, canEditSchoolDetails: true } });
  await act(async () => { container.querySelector('[data-testid="school-add"]').click(); await flush(); });
  expect(container.querySelector('.project-school-form-panel')).not.toBeNull();
  await unmount();
});

it('keeps the excel import inside a collapsed optional section', async () => {
  const { container, unmount } = await renderRegistry({ lang: 'ar', capabilities: { canBrowseRegistry: true, canPreviewSiteImport: true, canCommitSiteImport: true } });
  const details = container.querySelector('details.project-import-disclosure');
  expect(details).not.toBeNull();
  expect(details.open).toBe(false);
  expect(details.querySelector('summary').textContent).toContain('اختياري');
  await unmount();
});
```


- [ ] **Step 2: Run them and confirm they fail**

Run: `cd frontend && CI=true npx react-scripts test --watchAll=false src/pages/ProjectSchoolRegistry.test.jsx 2>&1 | tail -30`
Expected: the four new tests FAIL.

- [ ] **Step 3: Implement the registry changes**

In `frontend/src/pages/ProjectSchoolRegistry.jsx`:

1. `import ProjectSchoolForm from './ProjectSchoolForm';`
2. Add to `copy.ar`: `addSchool: 'إضافة مدرسة', editSchool: 'تعديل', provisionalCode: 'رقم مؤقت', includeInactive: 'إظهار المدارس غير النشطة', inactive: 'غير نشطة', optionalImport: 'استيراد مجمّع من Excel (اختياري)', importNeverRemoves: 'الاستيراد يضيف ويحدّث فقط ولا يحذف أي مدرسة.', schoolSaved: 'تم حفظ بيانات المدرسة.', actions: 'إجراءات'`; add to `copy.en`: `addSchool: 'Add school', editSchool: 'Edit', provisionalCode: 'Provisional code', includeInactive: 'Show inactive schools', inactive: 'Inactive', optionalImport: 'Bulk import from Excel (optional)', importNeverRemoves: 'Import only adds and updates; it never removes a school.', schoolSaved: 'School saved.', actions: 'Actions'`.
3. State: `const [includeInactive, setIncludeInactive] = useState(false);` and `const [schoolForm, setSchoolForm] = useState(null);` (`null` closed, `{ siteId: null }` create, `{ siteId: n }` edit).
4. In the params builder used for `listSites` (the function returning `{ page, pageSize, ...(query ? { q: query } : {}), ... }`), add a parameter `includeInactive` and spread `...(includeInactive ? {} : { status: 'active' })`. Pass `includeInactive` where it is called, and add `includeInactive` to the loader effect's dependency array (currently ending `registryReloadRevision, ui.loadFailed]`).
5. Wrap the whole import `<article className="project-panel project-import-panel" id="project-school-import">...</article>` in:
   ```jsx
   <details className="project-import-disclosure">
     <summary>{ui.optionalImport}</summary>
     <p className="project-muted">{ui.importNeverRemoves}</p>
     {/* existing import article unchanged */}
   </details>
   ```
6. Above the registry table (inside the registry article, before `<div className="project-table-wrap project-school-table-wrap">`) add:
   ```jsx
   <div className="project-registry-toolbar">
     {access.canManageSchools ? (
       <button type="button" data-testid="school-add" onClick={() => setSchoolForm({ siteId: null })}>{ui.addSchool}</button>
     ) : null}
     <label>
       <input name="includeInactive" type="checkbox" checked={includeInactive} onChange={(event) => { setSitePage(1); setIncludeInactive(event.target.checked); }} />
       {ui.includeInactive}
     </label>
   </div>
   ```
7. In the table header add `<th>{ui.actions}</th>` as the last column; change both empty-state `colSpan="9"` to `colSpan="10"`.
8. In each row: render the code cell as
   `<td><strong>{site.siteCode}</strong>{site.siteCodeProvisional ? <span className="project-school-provisional">{ui.provisionalCode}</span> : null}{site.status === 'inactive' ? <span className="project-muted"> {ui.inactive}</span> : null}</td>`
   and add the last cell
   `<td>{access.canEditSchoolDetails ? <button type="button" data-testid={`school-edit-${site.id}`} onClick={() => setSchoolForm({ siteId: site.id })}>{ui.editSchool}</button> : null}</td>`.
9. At the end of the returned `<section>`, before its closing tag:
   ```jsx
   {schoolForm ? (
     <ProjectSchoolForm
       projectId={projectId}
       siteId={schoolForm.siteId}
       lang={lang}
       canManageSchools={access.canManageSchools === true}
       onClose={() => setSchoolForm(null)}
       onSaved={() => {
         setSchoolForm(null);
         setAnnouncement(ui.schoolSaved);
         setRegistryReloadRevision((current) => current + 1);
         onWorkspaceRefresh?.();
       }}
     />
   ) : null}
   ```
   (`setRegistryReloadRevision` is the existing setter behind `registryReloadRevision`; confirm with `grep -n "registryReloadRevision" frontend/src/pages/ProjectSchoolRegistry.jsx`.)

- [ ] **Step 4: Add the school page button**

In `frontend/src/pages/ProjectSchoolPage.jsx`:
- `import ProjectSchoolForm from './ProjectSchoolForm';`
- add copy keys `editSchool: 'Edit school details'` (en) and `editSchool: 'تعديل بيانات المدرسة'` (ar);
- state `const [editingSchool, setEditingSchool] = useState(false);`
- `const canEditSchool = ['admin', 'operations_manager'].includes(user?.role);`
- in the hero header, after the export PDF button: `{canEditSchool ? <button type="button" data-testid="school-page-edit" onClick={() => setEditingSchool(true)}>{ui.editSchool}</button> : null}`
- before the closing `</main>` of the loaded page:
  ```jsx
  {editingSchool ? (
    <ProjectSchoolForm
      projectId={projectId}
      siteId={siteId}
      lang={lang}
      canManageSchools={user?.role === 'admin'}
      onClose={() => setEditingSchool(false)}
      onSaved={() => { setEditingSchool(false); load(); }}
    />
  ) : null}
  ```
  (`load` is the page's existing reload callback used by its retry button.)

In `frontend/src/pages/ProjectSchoolPage.test.jsx`, add `getSchoolFormOptions: jest.fn(), getSchool: jest.fn()` to the mocked `projects` object, and add this test inside `describe('ProjectSchoolPage', ...)` (the file already mocks `useAuth` through `mockUseAuth`, `useParams` to project 5 / site 41, and `useLang` to `en`):

```jsx
  it('offers school detail editing to managers only', async () => {
    const data = {
      project: { id: 5, name: 'School AC 2026' },
      teams: [],
      sites: [{ id: 41, site_code: 'SCH-041', name: 'School 41', address: 'Riyadh', execution: { id: 7, stage: 'assigned', version: 1 }, capabilities: { actions: [] }, equipment: [] }],
      events: [],
    };
    coreRepository.projects.getExecution.mockResolvedValue(data);
    for (const [role, visible] of [['admin', true], ['operations_manager', true], ['technician', false]]) {
      mockUseAuth.mockReturnValue({ user: { role, id: 9 } });
      const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
      await act(async () => { root.render(<ProjectSchoolPage />); await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(Boolean(container.querySelector('[data-testid="school-page-edit"]'))).toBe(visible);
      await act(async () => root.unmount()); container.remove();
    }
  });
```

- [ ] **Step 5: Run the page tests**

Run: `cd frontend && CI=true npx react-scripts test --watchAll=false src/pages/ProjectSchoolRegistry.test.jsx src/pages/ProjectSchoolPage.test.jsx 2>&1 | tail -30`
Expected: PASS, including pre-existing tests. If a pre-existing registry test asserts the exact `listSites` params object, add `status: 'active'` to its expectation.

- [ ] **Step 6: Run the full frontend gate**

Run:
```bash
cd /home/bob/rentit/.worktrees/manual-project-school-entry
npm --prefix frontend run test:ci 2>&1 | tail -15
npm --prefix frontend run lint 2>&1 | tail -15
npm --prefix frontend run build 2>&1 | tail -15
```
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add frontend/src/pages/ProjectSchoolRegistry.jsx frontend/src/pages/ProjectSchoolRegistry.test.jsx frontend/src/pages/ProjectSchoolPage.jsx frontend/src/pages/ProjectSchoolPage.test.jsx
git commit -m "Add manual school entry to the project registry and school page

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Canonical documentation

**Files:**
- Modify: `API.md`, `DATABASE.md`, `ARCHITECTURE.md`

- [ ] **Step 1: Locate the sections to update**

Run: `grep -n -i "site-imports\|project_site_imports\|missing_from_latest\|school registry\|site import" API.md DATABASE.md ARCHITECTURE.md | head -40`

- [ ] **Step 2: Update API.md**

Next to the existing `/api/projects/:id/sites` and `site-imports` entries add a "Project schools (manual entry)" subsection listing the seven routes from Task 6 with methods, roles (`admin`; `admin, operations_manager` for `GET` and `PATCH`), required headers (`Content-Type: application/json`, `Idempotency-Key`), 32 KB body limit, request bodies (the Task 3 field lists), response shape (`siteId, siteCode, siteCodeProvisional, status, version, configurationVersionId, changeRequestId`), and error codes with statuses (400/403/404/409 as in `schoolErrorResponse`). State that `GET /sites` returns `siteCodeProvisional` and `version`, and that the UI uses `status=active` unless inactive schools are shown. State that import commit is additive.

- [ ] **Step 3: Update DATABASE.md**

Document the two new `project_sites` columns, `manage_project_school` (security definer, `service_role` only, command types, receipts, audit, manual-entry import rows with `file_name = 'manual-entry'`), the two internal helpers (no API role may execute them), the publication chain and `PROJECT_SCHOOL_CONFIGURATION_DRIFT`, and that `commit_project_site_import_legacy` no longer sets `missing_from_latest`. Replace any sentence claiming imports mark absent schools `missing_from_latest`.

- [ ] **Step 4: Update ARCHITECTURE.md**

In the projects/school registry section, describe the two entry paths (manual command vs. additive Excel import), that structural manual changes publish configuration through the change-request chain atomically, and that removal is deactivation only.

- [ ] **Step 5: Commit**

```bash
git add API.md DATABASE.md ARCHITECTURE.md
git commit -m "Document manual project school entry

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Verification gates and Staging validation

**Files:** none created; evidence recorded in the task report.

- [ ] **Step 1: Worker gates**

```bash
cd /home/bob/rentit/.worktrees/manual-project-school-entry
npm --prefix edge-api test 2>&1 | tail -8
npm --prefix edge-api run lint 2>&1 | tail -8
npm --prefix edge-api run staging:gate 2>&1 | tail -8
npm --prefix edge-api run staging:dry-run 2>&1 | tail -12
```
Expected: all succeed. `staging:dry-run` must report the Staging Worker `tarkeeb-pro-edge-api-staging`; if it names a production Worker, stop.

- [ ] **Step 2: Frontend gates**

```bash
npm --prefix frontend run test:ci 2>&1 | tail -8
npm --prefix frontend run worker:test 2>&1 | tail -8
npm --prefix frontend run lint 2>&1 | tail -8
npm --prefix frontend run build 2>&1 | tail -8
npm --prefix frontend run staging:gate 2>&1 | tail -8
npm --prefix frontend run staging:build:verify 2>&1 | tail -8
```
Expected: all succeed.

- [ ] **Step 3: Confirm Staging migration history is at this branch's base**

With the Supabase MCP tool on project `dfxmvsydcjabmlkzmsru` only: `list_migrations`. The latest applied version must be `20260919233514` (or earlier migrations present on `main`). If Staging already has `20260921125344` or `20260921193000` applied, report it before continuing — ordering would need a rename.

- [ ] **Step 4: Apply the two migrations to Staging**

Use `apply_migration` on `dfxmvsydcjabmlkzmsru` with name `project_manual_school_entry` and the full contents of `supabase/migrations/20260923213514_project_manual_school_entry.sql`; then name `project_site_import_additive_commit` with `supabase/migrations/20260923213606_project_site_import_additive_commit.sql`. Then `list_migrations` again and record the two new versions. Rename the local files to the versions Staging assigned if they differ (so migration parity holds), commit the rename.

- [ ] **Step 5: Functional test on Staging inside a rolled-back transaction**

Pick a Staging project with a published configuration and one without:
```sql
begin read only;
select p.id, (select count(*) from public.project_configuration_versions v where v.project_id = p.id and v.status = 'published') as published
from public.projects p order by p.id;
select id from public.users where status = 'active' and role = 'admin' limit 1;
select id, code from public.project_equipment_types where project_id = <P> and status = 'active';
select id from public.project_areas where project_id = <P> and status in ('planned','active','on_hold') limit 1;
commit;
```
Then run one transaction ending in `rollback;` that exercises every path and returns a JSON report (replace `<P>`, `<ADMIN>`, `<AREA>`, `<SPLIT>`):
```sql
begin;
create temp table r(step text, result jsonb) on commit drop;
insert into r select 'create', public.manage_project_school(<P>, null,
  jsonb_build_object('type','create','name','مدرسة اختبار','siteCode','','projectAreaId',<AREA>,
    'quantities', jsonb_build_array(jsonb_build_object('equipmentTypeId',<SPLIT>,'units',4)),'reason','اختبار الإضافة اليدوية'),
  null, <ADMIN>, 'admin', '{"name":"staging-test"}'::jsonb, 'staging-test-create-0001');
insert into r select 'replay', public.manage_project_school(<P>, null,
  jsonb_build_object('type','create','name','مدرسة اختبار','siteCode','','projectAreaId',<AREA>,
    'quantities', jsonb_build_array(jsonb_build_object('equipmentTypeId',<SPLIT>,'units',4)),'reason','اختبار الإضافة اليدوية'),
  null, <ADMIN>, 'admin', '{"name":"staging-test"}'::jsonb, 'staging-test-create-0001');
insert into r select 'details', public.manage_project_school(<P>, (select (result->>'siteId')::bigint from r where step='create'),
  jsonb_build_object('type','update_details','name','مدرسة اختبار معدلة','siteCode','TEST-REAL-1'),
  1, <ADMIN>, 'admin', '{"name":"staging-test"}'::jsonb, 'staging-test-details-0001');
insert into r select 'quantities', public.manage_project_school(<P>, (select (result->>'siteId')::bigint from r where step='create'),
  jsonb_build_object('type','set_quantities','quantities', jsonb_build_array(jsonb_build_object('equipmentTypeId',<SPLIT>,'units',6)),'reason','اختبار تعديل الكمية'),
  2, <ADMIN>, 'admin', '{"name":"staging-test"}'::jsonb, 'staging-test-qty-0001');
insert into r select 'deactivate', public.manage_project_school(<P>, (select (result->>'siteId')::bigint from r where step='create'),
  jsonb_build_object('type','deactivate','reason','اختبار التعطيل اليدوي'),
  3, <ADMIN>, 'admin', '{"name":"staging-test"}'::jsonb, 'staging-test-deact-0001');
insert into r select 'reactivate', public.manage_project_school(<P>, (select (result->>'siteId')::bigint from r where step='create'),
  jsonb_build_object('type','reactivate','quantities', jsonb_build_array(jsonb_build_object('equipmentTypeId',<SPLIT>,'units',2)),'reason','اختبار إعادة التفعيل'),
  4, <ADMIN>, 'admin', '{"name":"staging-test"}'::jsonb, 'staging-test-react-0001');
select json_build_object(
  'steps', (select json_object_agg(step, result) from r),
  'published', (select json_agg(json_build_array(id, status)) from public.project_configuration_versions where project_id=<P> and created_at > now() - interval '1 minute'),
  'site', (select row_to_json(s) from (select site_code, site_code_provisional, status, version, last_seen_import_id is not null as has_import from public.project_sites where id = (select (result->>'siteId')::bigint from r where step='create')) s));
rollback;
```
Expected: `create` returns a provisional code `≥ 90001` and, on the published project, non-null `configurationVersionId` and `changeRequestId`; `replay` equals `create`; `details` returns `siteCodeProvisional: false`; each later step bumps `version`; `deactivate` then `reactivate` switch `status`. Repeat `create` on the project without a published configuration and expect null publication ids. Then, each in its own `begin; ... rollback;`, confirm the rejections: duplicate code (`PROJECT_SCHOOL_CODE_DUPLICATE`), stale version (`PROJECT_SCHOOL_VERSION_CONFLICT`), operations_manager `set_quantities` (`PROJECT_SCHOOL_ACCESS_DENIED`), reused key with a different payload (`PROJECT_IDEMPOTENCY_KEY_REUSED`), quantity below executed on a site with installed units if Staging has one (`PROJECT_SCHOOL_QUANTITY_BELOW_EXECUTED`), deactivate on an assigned site if one exists (`PROJECT_SCHOOL_ASSIGNED`).

- [ ] **Step 6: Supabase advisors**

Run `get_advisors` on `dfxmvsydcjabmlkzmsru` for `security` and `performance`. Record any finding that names `manage_project_school`, `next_project_provisional_site_code`, `publish_project_school_change`, `project_sites`, or `commit_project_site_import_legacy`, and fix it in a follow-up migration before continuing.

- [ ] **Step 7: Stop for owner approval before any deployment**

Report the evidence from Steps 1–6 to the owner. Deploying the Staging Worker and frontend (`npm run ops:staging-gate:remote` first, per `AGENTS.md`) and any production migration are separate actions that require the owner's explicit go-ahead; do not run them from this plan.
