# Customer Installation Report & Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a customer self-service export an Excel installation report (one sheet per equipment type, matching their existing manual tracking template) and see the same information as a dashboard inside the existing customer portal — driven by one new backend data source.

**Architecture:** One new `security invoker` Postgres RPC (`read_project_customer_installation_report`) returns every school in a project with per-equipment-type completion/dates and category-split evidence in one payload. A JSON endpoint feeds the portal dashboard; an `.xlsx` endpoint renders the same payload as a workbook (SheetJS, one sheet per equipment type, with a live `SUM()` total row and evidence hyperlinks) for download. Both endpoints are customer-role-gated, matching every existing `/api/customer/*` route.

**Tech Stack:** Cloudflare Workers (`edge-api`, ESM, `node --test`), Supabase Postgres (PostgREST + RPC), React 18 (`frontend`, Create React App, Jest via `react-scripts test`), SheetJS (`xlsx` npm package, community edition) for `.xlsx` generation.

**Spec:** `docs/superpowers/specs/2026-09-15-customer-installation-report-design.md`

## Global Constraints

- New Postgres functions are `security invoker`, `set search_path = ''`, and follow the existing customer-RPC pattern (e.g. `read_project_customer_sites` in `supabase/migrations/20260913090501_project_customer_sites_evidence_count_visibility_gate.sql`): access check against `project_customer_access` with errcode `42501` on denial.
- Evidence arrays are populated only when `can_view_evidence` is true on the customer's access row — never leak evidence existence otherwise, matching every other customer evidence read path.
- No schema/table changes — this plan only adds new functions, adapter methods, service endpoints, and reads an already-existing column (`project_site_equipment_executions.installed_at`).
- Backend tests run via `cd edge-api && node --test`; frontend tests via `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2` (the sandboxed test environment OOMs above 2 workers).
- `npm` is not on `PATH` in this environment; use the full path `/home/bob/node-v24.18.1-linux-x64/bin/npm` for any install commands. Verify with `/home/bob/node-v24.18.1-linux-x64/bin/npm --version` if unsure.
- Migrations are written as files only — a human applies them to the live Supabase project separately (implementer agents have no DB credentials). Do not attempt `supabase db push` or similar.
- SheetJS community edition does not write cell background/fill styling — do not attempt to replicate the reference template's zebra striping; content, merges, formulas, hyperlinks, and column widths are all that's in scope.

---

## Task 1: Surface per-equipment-type installed date on the customer school-detail page

**Files:**
- Modify: `edge-api/src/db/supabaseAdapter.js` (`getCustomerSite`, around line 2740 — the `project_site_equipment_executions` select string)
- Modify: `edge-api/src/services/projectCustomerService.js` (`mapCustomerSite`, the `equipment` map around line 224)
- Modify: `edge-api/test/projectCustomerService.test.js`
- Modify: `frontend/src/utils/projectExecution.js` (`equipmentLines`)
- Modify: `frontend/src/pages/CustomerPortal.jsx` (the `customer-school-equipment` table)
- Modify: `frontend/src/pages/CustomerPortal.test.jsx`

**Interfaces:**
- Produces: `equipmentLines(site)` (frontend) now returns `{ equipmentTypeId, code, name, baseline, delivered, installed, accepted, installedAt }` — the new `installedAt` field is consumed by Task 8's dashboard work and by this task's own table column.

- [ ] **Step 1: Write the failing backend test for the mapped `installedAt` field**

Add to `edge-api/test/projectCustomerService.test.js`, right after the existing `'tags each evidence item with its content category...'` test:

```js
  it('surfaces each equipment line\'s installed date to the customer', () => {
    const mapped = mapCustomerSite({
      site: {
        id: 20,
        school_code: 'A',
        equipment: [{ equipment_type_id: 7, baseline_unit_count: 4, delivered_unit_count: 4, installed_unit_count: 4, accepted_unit_count: 0, installed_at: '2026-09-10T08:00:00Z' }],
      },
      events: [],
      evidence: [],
    });
    assert.equal(mapped.site.equipment[0].installed_at, '2026-09-10T08:00:00Z');
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd edge-api && node --test test/projectCustomerService.test.js`
Expected: FAIL — `mapped.site.equipment[0].installed_at` is `undefined` (the `pick` list in `mapCustomerSite` doesn't include `installed_at` yet).

- [ ] **Step 3: Add `installed_at` to the adapter select and the DTO pick list**

In `edge-api/src/db/supabaseAdapter.js`, find the `getCustomerSite` method's `select` string for `project_sites` (currently ending `...project_site_equipment_executions(equipment_type_id,baseline_unit_count,delivered_unit_count,installed_unit_count,accepted_unit_count)`). Change that trailing segment to:

```
project_site_equipment_executions(equipment_type_id,baseline_unit_count,delivered_unit_count,installed_unit_count,accepted_unit_count,installed_at)
```

In `edge-api/src/services/projectCustomerService.js`, find `mapCustomerSite`'s `equipment` mapping:

```js
      equipment: (site.equipment || []).map((line) => pick(line, [
        'equipment_type_id', 'baseline_unit_count', 'delivered_unit_count', 'installed_unit_count', 'accepted_unit_count',
      ])),
```

Change the field list to:

```js
      equipment: (site.equipment || []).map((line) => pick(line, [
        'equipment_type_id', 'baseline_unit_count', 'delivered_unit_count', 'installed_unit_count', 'accepted_unit_count', 'installed_at',
      ])),
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd edge-api && node --test test/projectCustomerService.test.js`
Expected: PASS.

- [ ] **Step 5: Run the full backend suite to confirm no regressions**

Run: `cd edge-api && node --test`
Expected: same pass count as before this change, plus the one new test. The only allowed failure is the pre-existing `test-integration/projectSchoolImportConcurrency.test.mjs` (container-gated, unrelated).

- [ ] **Step 6: Write the failing frontend test for `equipmentLines`' new field**

Find `frontend/src/utils/projectExecution.test.js` (create it if it does not already exist — check with `ls frontend/src/utils/projectExecution.test.js` first; if it's missing, this step creates a new minimal file rather than assuming coverage exists elsewhere). Add:

```js
import { equipmentLines } from './projectExecution';

describe('equipmentLines', () => {
  it('carries each line\'s installed_at through as installedAt', () => {
    const lines = equipmentLines({
      project_site_equipment_targets: [{ equipment_type_id: 7, baseline_unit_count: 4 }],
      equipment: [{ equipment_type_id: 7, delivered_unit_count: 4, installed_unit_count: 4, accepted_unit_count: 0, installed_at: '2026-09-10T08:00:00Z' }],
    });
    expect(lines[0].installedAt).toBe('2026-09-10T08:00:00Z');
  });
});
```

- [ ] **Step 7: Run it to verify it fails**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 --testPathPattern="projectExecution.test"`
Expected: FAIL — `lines[0].installedAt` is `undefined`.

- [ ] **Step 8: Add `installedAt` to `equipmentLines`**

In `frontend/src/utils/projectExecution.js`, inside `equipmentLines`'s `.map(...)` return object, after the `accepted` field, add:

```js
      accepted: Number(line.accepted_unit_count ?? line.acceptedUnitCount ?? 0),
      installedAt: line.installed_at ?? line.installedAt ?? null,
```

(Replace the existing single `accepted:` line with these two lines.)

- [ ] **Step 9: Run it to verify it passes**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 --testPathPattern="projectExecution.test"`
Expected: PASS.

- [ ] **Step 10: Add the "Installed date" column to the customer school-detail equipment table**

In `frontend/src/pages/CustomerPortal.jsx`, the equipment table is:

```jsx
            <section className="customer-portal-card customer-school-equipment"><h2><FiTool /> {ui.equipment}</h2>
              <div className="customer-table-wrap"><table className="customer-table"><thead><tr><th>{ui.equipment}</th><th>{ui.baseline}</th><th>{ui.delivered}</th><th>{ui.installed}</th><th>{ui.accepted}</th></tr></thead>
                <tbody>{lines.map((line) => <tr key={line.equipmentTypeId}><td><strong>{line.name}</strong></td><td>{number(line.baseline, lang)}</td><td>{number(line.delivered, lang)}</td><td>{number(line.installed, lang)}</td><td>{number(line.accepted, lang)}</td></tr>)}</tbody>
              </table></div>
            </section>
```

Replace it with (adding an `installedDate` header/column):

```jsx
            <section className="customer-portal-card customer-school-equipment"><h2><FiTool /> {ui.equipment}</h2>
              <div className="customer-table-wrap"><table className="customer-table"><thead><tr><th>{ui.equipment}</th><th>{ui.baseline}</th><th>{ui.delivered}</th><th>{ui.installed}</th><th>{ui.accepted}</th><th>{ui.installedDate}</th></tr></thead>
                <tbody>{lines.map((line) => <tr key={line.equipmentTypeId}><td><strong>{line.name}</strong></td><td>{number(line.baseline, lang)}</td><td>{number(line.delivered, lang)}</td><td>{number(line.installed, lang)}</td><td>{number(line.accepted, lang)}</td><td>{line.installedAt ? new Date(line.installedAt).toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'en-US') : '—'}</td></tr>)}</tbody>
              </table></div>
            </section>
```

Add `installedDate` to both `copy.ar` and `copy.en` objects at the top of the file (each is a single long object literal — append the key near `accepted`):

In `copy.ar` (after `accepted: 'المقبول',`): `installedDate: 'تاريخ التركيب',`
In `copy.en` (after `accepted: 'Accepted',`): `installedDate: 'Installed date',`

- [ ] **Step 11: Write the failing frontend test for the new column**

In `frontend/src/pages/CustomerPortal.test.jsx`, find the test that opens a school detail view (search for `getCustomerProjectSchool.mockResolvedValue`). Add an `installed_at` field to its equipment fixture and assert the column renders. If the existing school-detail test's fixture equipment array looks like:

```js
equipment: [{ equipment_type_id: 7, delivered_unit_count: 4, installed_unit_count: 3, accepted_unit_count: 0 }],
```

change it to:

```js
equipment: [{ equipment_type_id: 7, delivered_unit_count: 4, installed_unit_count: 3, accepted_unit_count: 0, installed_at: '2026-09-10T08:00:00Z' }],
```

and add an assertion after the existing `expect(container.textContent).toContain('Window AC')` line (or equivalent):

```js
  expect(container.textContent).toContain('Installed date');
```

- [ ] **Step 12: Run the frontend suite to verify the new assertion passes and nothing else broke**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 --testPathPattern="CustomerPortal"`
Expected: PASS, all tests in the file green.

- [ ] **Step 13: Commit**

```bash
git add edge-api/src/db/supabaseAdapter.js edge-api/src/services/projectCustomerService.js edge-api/test/projectCustomerService.test.js frontend/src/utils/projectExecution.js frontend/src/utils/projectExecution.test.js frontend/src/pages/CustomerPortal.jsx frontend/src/pages/CustomerPortal.test.jsx
git commit -m "feat(customer): show installed date per equipment type on school page"
```

---

## Task 2: New RPC — full-project customer installation report

**Files:**
- Create: `supabase/migrations/20260915090000_project_customer_installation_report.sql`
- Create: `edge-api/test/projectCustomerInstallationReportMigration.test.js`

**Interfaces:**
- Produces: Postgres function `public.read_project_customer_installation_report(p_project_id bigint, p_customer_user_id bigint) returns jsonb`, returning `{"schools": [...]}`. Each school object has `id, schoolCode, schoolName, projectAreaId, city{code,nameAr,nameEn}, educationOffice, execution{stage,assignedAt,deliveredAt,installedAt,inspectedAt,closedAt}|null, equipment[{code,nameAr,nameEn,baselineUnitCount,deliveredUnitCount,installedUnitCount,acceptedUnitCount,installedAt}], serialNumberEvidence[{id,fileName}], installationEvidence[{id,fileName}], oldUnitEvidence[{id,fileName}]`. Consumed by Task 3's adapter method.

- [ ] **Step 1: Write the migration file**

Create `supabase/migrations/20260915090000_project_customer_installation_report.sql`:

```sql
-- Full-project (non-paginated) per-school installation report for the
-- customer portal: equipment completion by type with each type's own
-- installed date, and category-split client-visible evidence. Unlike
-- read_project_customer_sites (paginated, for browsing), this returns every
-- school in one payload — it is a report, not a list view — and feeds both
-- the portal dashboard and the .xlsx export from the same query.

create or replace function public.read_project_customer_installation_report(
  p_project_id bigint,
  p_customer_user_id bigint
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_can_view_evidence boolean;
  v_result jsonb;
begin
  if coalesce(p_project_id, 0) <= 0 or coalesce(p_customer_user_id, 0) <= 0 then
    raise exception 'INVALID_PROJECT_CUSTOMER_READ_SCOPE' using errcode = '22023';
  end if;

  select access.can_view_evidence
  into v_can_view_evidence
  from public.project_customer_access access
  where access.project_id = p_project_id
    and access.user_id = p_customer_user_id
    and access.status = 'active';

  if not found then
    raise exception 'PROJECT_CUSTOMER_ACCESS_REQUIRED' using errcode = '42501';
  end if;

  v_can_view_evidence := coalesce(v_can_view_evidence, false);

  with base_sites as materialized (
    select
      site.id,
      site.site_code,
      site.name as school_name,
      site.project_area_id,
      coalesce(site.education_office, '') as education_office,
      project_city.city_code,
      operational_city.name_ar as city_name_ar,
      operational_city.name_en as city_name_en,
      execution.stage,
      execution.assigned_at,
      execution.delivered_at,
      execution.installed_at,
      execution.inspected_at,
      execution.closed_at
    from public.project_sites site
    join public.project_site_imports committed_import
      on committed_import.id = site.last_seen_import_id
     and committed_import.project_id = site.project_id
     and committed_import.status = 'committed'
    left join public.project_area_cities project_city
      on project_city.id = site.project_area_city_id
     and project_city.project_id = site.project_id
     and project_city.project_area_id = site.project_area_id
    left join public.operational_cities operational_city
      on operational_city.code = project_city.city_code
    left join public.project_site_executions execution
      on execution.project_id = site.project_id
     and execution.project_site_id = site.id
    where site.project_id = p_project_id
      and site.site_type = 'school'
      and site.status = 'active'
      and site.source_presence_status = 'present'
  ),
  equipment as materialized (
    select
      equipment.project_site_id,
      type.code,
      type.name_ar,
      type.name_en,
      equipment.baseline_unit_count,
      equipment.delivered_unit_count,
      equipment.installed_unit_count,
      equipment.accepted_unit_count,
      equipment.installed_at
    from public.project_site_equipment_executions equipment
    join public.project_equipment_types type
      on type.id = equipment.equipment_type_id
     and type.project_id = equipment.project_id
    where equipment.project_id = p_project_id
  ),
  evidence as materialized (
    select
      evt.project_site_id,
      evd.id,
      evd.file_name,
      evd.evidence_category
    from public.project_execution_events evt
    join public.project_execution_evidence evd
      on evd.event_id = evt.id
     and evd.project_id = evt.project_id
     and evd.visibility = 'client'
    where evt.project_id = p_project_id
  )
  select jsonb_build_object(
    'schools', coalesce(jsonb_agg(jsonb_build_object(
      'id', base.id,
      'schoolCode', base.site_code,
      'schoolName', base.school_name,
      'projectAreaId', base.project_area_id,
      'city', jsonb_build_object(
        'code', coalesce(base.city_code, ''),
        'nameAr', coalesce(base.city_name_ar, ''),
        'nameEn', coalesce(base.city_name_en, '')
      ),
      'educationOffice', base.education_office,
      'execution', case when base.stage is null then null else jsonb_build_object(
        'stage', base.stage,
        'assignedAt', base.assigned_at,
        'deliveredAt', base.delivered_at,
        'installedAt', base.installed_at,
        'inspectedAt', base.inspected_at,
        'closedAt', base.closed_at
      ) end,
      'equipment', coalesce((
        select jsonb_agg(jsonb_build_object(
          'code', eq.code,
          'nameAr', eq.name_ar,
          'nameEn', eq.name_en,
          'baselineUnitCount', eq.baseline_unit_count,
          'deliveredUnitCount', eq.delivered_unit_count,
          'installedUnitCount', eq.installed_unit_count,
          'acceptedUnitCount', eq.accepted_unit_count,
          'installedAt', eq.installed_at
        ) order by eq.code)
        from equipment eq
        where eq.project_site_id = base.id
      ), '[]'::jsonb),
      'serialNumberEvidence', case when v_can_view_evidence then coalesce((
        select jsonb_agg(jsonb_build_object('id', ev.id, 'fileName', ev.file_name) order by ev.id)
        from evidence ev
        where ev.project_site_id = base.id and ev.evidence_category = 'serial_number'
      ), '[]'::jsonb) else '[]'::jsonb end,
      'installationEvidence', case when v_can_view_evidence then coalesce((
        select jsonb_agg(jsonb_build_object('id', ev.id, 'fileName', ev.file_name) order by ev.id)
        from evidence ev
        where ev.project_site_id = base.id and ev.evidence_category = 'installation'
      ), '[]'::jsonb) else '[]'::jsonb end,
      'oldUnitEvidence', case when v_can_view_evidence then coalesce((
        select jsonb_agg(jsonb_build_object('id', ev.id, 'fileName', ev.file_name) order by ev.id)
        from evidence ev
        where ev.project_site_id = base.id and ev.evidence_category = 'old_unit'
      ), '[]'::jsonb) else '[]'::jsonb end
    ) order by base.school_name asc nulls last, base.id asc), '[]'::jsonb)
  ) into v_result
  from base_sites base;

  return v_result;
end;
$$;

revoke all on function public.read_project_customer_installation_report(bigint, bigint) from public, anon, authenticated;
grant execute on function public.read_project_customer_installation_report(bigint, bigint) to service_role;

comment on function public.read_project_customer_installation_report(bigint, bigint)
  is 'Full-project, non-paginated per-school installation report for the customer portal: equipment by type with installed dates, and category-split client-visible evidence.';
```

- [ ] **Step 2: Write the migration content test**

Create `edge-api/test/projectCustomerInstallationReportMigration.test.js`:

```js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260915090000_project_customer_installation_report.sql', import.meta.url);

describe('project customer installation report migration', () => {
  it('gates on active project_customer_access and can_view_evidence', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /function public\.read_project_customer_installation_report/);
    assert.match(sql, /raise exception 'project_customer_access_required' using errcode = '42501'/);
    assert.match(sql, /v_can_view_evidence := coalesce\(v_can_view_evidence, false\)/);
    assert.match(sql, /case when v_can_view_evidence then coalesce\(\(/);
  });

  it('reports equipment installed counts and dates per type, not summed', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /'installedunitcount', eq\.installed_unit_count/);
    assert.match(sql, /'installedat', eq\.installed_at/);
    assert.match(sql, /join public\.project_equipment_types type/);
  });

  it('splits evidence into serial-number, installation, and old-unit arrays', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /'serialnumberevidence'/);
    assert.match(sql, /'installationevidence'/);
    assert.match(sql, /'oldunitevidence'/);
    assert.match(sql, /ev\.evidence_category = 'serial_number'/);
    assert.match(sql, /ev\.evidence_category = 'installation'/);
    assert.match(sql, /ev\.evidence_category = 'old_unit'/);
  });

  it('is security invoker with an empty search_path, and grants only service_role', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /security invoker/);
    assert.match(sql, /set search_path = ''/);
    assert.match(sql, /revoke all on function public\.read_project_customer_installation_report\(bigint, bigint\) from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.read_project_customer_installation_report\(bigint, bigint\) to service_role/);
  });
});
```

- [ ] **Step 3: Run the test to verify it passes**

Run: `cd edge-api && node --test test/projectCustomerInstallationReportMigration.test.js`
Expected: PASS (this is a static content test — it does not touch a live database, matching every other migration test in this repo).

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20260915090000_project_customer_installation_report.sql edge-api/test/projectCustomerInstallationReportMigration.test.js
git commit -m "feat(db): add read_project_customer_installation_report RPC"
```

**Note for the controller (not part of this task's automated steps):** this migration must be applied to the live Supabase project (`ebpdlfweiojtqwrragzc`) via the Supabase MCP `apply_migration` tool before Task 4's endpoint can work end-to-end against production data — implementer subagents have no DB credentials to do this themselves.

---

## Task 3: Adapter method for the new RPC

**Files:**
- Modify: `edge-api/src/db/supabaseAdapter.js` (inside the `projectCustomers` store object, after `getCustomerSite`, around line 2778)

**Interfaces:**
- Consumes: RPC `read_project_customer_installation_report` (Task 2), the existing `first`/`request` helpers already used by every other method in this file's `projectCustomers` store.
- Produces: `getCustomerInstallationReport(userId, projectId)` returning `null` (no access) or `{ project: {id, project_code, name}, schools: [...] }` — where `schools` is the RPC's raw `schools` array (camelCase field names, not yet DTO-mapped; Task 4 maps it).

- [ ] **Step 1: Write the failing adapter test**

There is currently no dedicated test file for `supabaseAdapter.js` methods in isolation (they're exercised indirectly through service tests in this codebase). This task is verified through Task 4's service-level test instead — skip directly to Step 2. (This is a deliberate exception to strict TDD-per-file: the adapter is a thin RPC-calling wrapper with no branching logic of its own, and the codebase's own convention tests it via the service layer that consumes it, exactly like `getCustomerDashboard` and `getCustomerSite` are today.)

- [ ] **Step 2: Add the adapter method**

In `edge-api/src/db/supabaseAdapter.js`, inside the `projectCustomers` store object, immediately after the closing `},` of `getCustomerSite` (before `getCustomerEvidence`, around line 2778), add:

```js
      getCustomerInstallationReport: async (userId, projectId) => {
        const normalizedProjectId = Number(projectId);
        const access = await first("project_customer_access", {
          select: "id,project_id,user_id,status,can_view_evidence",
          project_id: `eq.${normalizedProjectId}`,
          user_id: `eq.${Number(userId)}`,
          status: "eq.active",
        });
        if (!access) return null;
        const [project, reportResult] = await Promise.all([
          first("projects", {
            select: "id,project_code,name",
            id: `eq.${normalizedProjectId}`,
          }),
          request("rpc/read_project_customer_installation_report", {
            method: "POST",
            body: {
              p_project_id: normalizedProjectId,
              p_customer_user_id: Number(userId),
            },
          }),
        ]);
        if (!project) return null;
        const data = Array.isArray(reportResult.body) ? reportResult.body[0] || {} : reportResult.body || {};
        return {
          project,
          schools: Array.isArray(data.schools) ? data.schools : [],
        };
      },
```

- [ ] **Step 3: Commit**

```bash
git add edge-api/src/db/supabaseAdapter.js
git commit -m "feat(db): add getCustomerInstallationReport adapter method"
```

(This task has no independent test run because it's pure wiring with no branching logic beyond the existing `first`/`request` helpers, already covered by their own callers' tests; Task 4 verifies this method end-to-end.)

---

## Task 4: Service JSON endpoint — `GET /api/customer/projects/:id/installation-report`

**Files:**
- Modify: `edge-api/src/services/projectCustomerService.js`
- Modify: `edge-api/test/projectCustomerService.test.js`

**Interfaces:**
- Consumes: `storeFor(env).getCustomerInstallationReport(actorId, projectId)` (Task 3).
- Produces: `getMyInstallationReport(request, projectId, env)` — added to the module's returned object and exported alongside `mapCustomerSite` etc. Returns JSON `{ project: {id, project_code, name}, schools: [...] }` (DTO-mapped, camelCase, same shape the frontend and Task 5's xlsx export both consume). Also produces `mapInstallationReport(data)`, exported for direct testing and reused by Task 5.

- [ ] **Step 1: Write the failing test**

Add to `edge-api/test/projectCustomerService.test.js`. First update the import line at the top of the file to also import `mapInstallationReport`:

```js
import { createProjectCustomerService, mapCustomerDashboard, mapCustomerSite, mapInstallationReport } from '../src/services/projectCustomerService.js';
```

Then add these two tests (place them near the other `mapCustomerSite`/DTO tests, before the `describe`'s async endpoint tests):

```js
  it('maps the installation report DTO with per-type equipment and split evidence', () => {
    const mapped = mapInstallationReport({
      project: { id: 7, project_code: 'SCH-7', name: 'Schools' },
      schools: [{
        id: 20, schoolCode: 'A', schoolName: 'School A',
        city: { code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam' },
        educationOffice: 'شرق الدمام',
        execution: { stage: 'installed', installedAt: '2026-09-10T08:00:00Z' },
        equipment: [{ code: 'split', nameAr: 'إسبليت', nameEn: 'Split', baselineUnitCount: 4, deliveredUnitCount: 4, installedUnitCount: 4, acceptedUnitCount: 0, installedAt: '2026-09-10T08:00:00Z' }],
        serialNumberEvidence: [{ id: 1, fileName: 'serial.jpg' }],
        installationEvidence: [],
        oldUnitEvidence: [],
      }],
    });
    assert.equal(mapped.project.name, 'Schools');
    assert.equal(mapped.schools[0].equipment[0].installedAt, '2026-09-10T08:00:00Z');
    assert.equal(mapped.schools[0].equipment[0].code, 'split');
    assert.deepEqual(mapped.schools[0].serialNumberEvidence, [{ id: 1, fileName: 'serial.jpg' }]);
  });

  it('returns the customer installation report over the service endpoint', async () => {
    const service = setup({ store: { getCustomerInstallationReport: async () => ({
      project: { id: 7, project_code: 'SCH-7', name: 'Schools' },
      schools: [{ id: 20, schoolCode: 'A', schoolName: 'School A', city: {}, educationOffice: '', execution: null, equipment: [], serialNumberEvidence: [], installationEvidence: [], oldUnitEvidence: [] }],
    }) } });
    const response = await service.getMyInstallationReport(request('/api/customer/projects/7/installation-report'), '7', {});
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.project.projectCode ?? body.project.project_code, 'SCH-7');
    assert.equal(body.schools.length, 1);
  });

  it('reports project access not found when the customer has no active access', async () => {
    const service = setup({ store: { getCustomerInstallationReport: async () => null } });
    const response = await service.getMyInstallationReport(request('/api/customer/projects/7/installation-report'), '7', {});
    assert.equal(response.status, 404);
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd edge-api && node --test test/projectCustomerService.test.js`
Expected: FAIL — `mapInstallationReport` is not exported / `service.getMyInstallationReport` is not a function.

- [ ] **Step 3: Implement `mapInstallationReport` and `getMyInstallationReport`**

In `edge-api/src/services/projectCustomerService.js`, add the new service function right after `getMySchool` (before `getMyEvidence`):

```js
  async function getMyInstallationReport(request, projectId, env) {
    const actor = await requireRoles(request, env, ['customer']);
    if (!actor) return json({ message: 'Customer project access required' }, 403, request, env);
    const id = validProjectId(projectId);
    if (!id) return json({ message: 'Valid project id is required' }, 400, request, env);
    const data = await storeFor(env).getCustomerInstallationReport(actorId(actor), id);
    if (!data) return json({ message: 'Project access not found' }, 404, request, env);
    return json(mapInstallationReport(data), 200, request, env);
  }
```

Add `getMyInstallationReport` to the function's returned object:

```js
  return { getMyActivity, getMyEvidence, getMyInstallationReport, getMyProject, getMySchool, listMyProjects, listProjectAccess, setProjectAccess };
```

Add the `mapInstallationReport` DTO function near `mapCustomerSite` (after it):

```js
function mapInstallationReport(data = {}) {
  return {
    project: pick(data.project, ['id', 'project_code', 'name']),
    schools: (data.schools || []).map((school) => ({
      id: school.id,
      schoolCode: String(school.schoolCode || '').trim().slice(0, 120),
      schoolName: String(school.schoolName || '').trim().slice(0, 240),
      city: safeCity(school.city),
      educationOffice: String(school.educationOffice || '').trim().slice(0, 200),
      execution: school.execution ? pick(school.execution, ['stage', 'assignedAt', 'deliveredAt', 'installedAt', 'inspectedAt', 'closedAt']) : null,
      equipment: (school.equipment || []).map((line) => pick(line, [
        'code', 'nameAr', 'nameEn', 'baselineUnitCount', 'deliveredUnitCount', 'installedUnitCount', 'acceptedUnitCount', 'installedAt',
      ])),
      serialNumberEvidence: (school.serialNumberEvidence || []).map((item) => pick(item, ['id', 'fileName'])),
      installationEvidence: (school.installationEvidence || []).map((item) => pick(item, ['id', 'fileName'])),
      oldUnitEvidence: (school.oldUnitEvidence || []).map((item) => pick(item, ['id', 'fileName'])),
    })),
  };
}
```

Finally, update the module's export statement at the bottom of the file:

```js
export { mapCustomerActivity, mapCustomerDashboard, mapCustomerSite, mapInstallationReport };
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd edge-api && node --test test/projectCustomerService.test.js`
Expected: PASS, all tests in the file green.

- [ ] **Step 5: Run the full backend suite**

Run: `cd edge-api && node --test`
Expected: same as before plus the 3 new tests; only the pre-existing container-gated integration test may fail.

- [ ] **Step 6: Commit**

```bash
git add edge-api/src/services/projectCustomerService.js edge-api/test/projectCustomerService.test.js
git commit -m "feat(customer): add installation report JSON endpoint"
```

---

## Task 5: Excel export endpoint — `GET /api/customer/projects/:id/installation-report.xlsx`

**Files:**
- Modify: `edge-api/package.json` (add `xlsx` dependency)
- Modify: `edge-api/src/services/projectCustomerService.js`
- Modify: `edge-api/test/projectCustomerService.test.js`

**Interfaces:**
- Consumes: `mapInstallationReport` and `storeFor(env).getCustomerInstallationReport` (Tasks 3–4).
- Produces: `exportMyInstallationReport(request, projectId, env)` returning a raw `Response` with an `.xlsx` body — added to the module's returned object. Also produces `buildInstallationReportWorkbook(report, projectId)`, exported for direct unit testing (constructs the `XLSX` workbook object without the HTTP wrapper).

- [ ] **Step 1: Install the `xlsx` dependency**

Run: `cd edge-api && /home/bob/node-v24.18.1-linux-x64/bin/npm install xlsx@0.18.5`
Expected: `edge-api/package.json` gains `"xlsx": "^0.18.5"` (or the exact installed range) under `"dependencies"`, and `edge-api/package-lock.json` updates. Verify with `grep '"xlsx"' edge-api/package.json`.

- [ ] **Step 2: Write the failing test for the workbook builder**

Add to `edge-api/test/projectCustomerService.test.js`. First add this import at the top of the file:

```js
import * as XLSX from 'xlsx';
```

And update the main import line to also pull in `buildInstallationReportWorkbook`:

```js
import { buildInstallationReportWorkbook, createProjectCustomerService, mapCustomerDashboard, mapCustomerSite, mapInstallationReport } from '../src/services/projectCustomerService.js';
```

Then add:

```js
  it('builds one workbook sheet per equipment type with a live total formula and evidence links', () => {
    const report = mapInstallationReport({
      project: { id: 7, project_code: 'SCH-7', name: 'Schools Project' },
      schools: [
        {
          id: 20, schoolCode: 'A', schoolName: 'School A', city: {}, educationOffice: 'North',
          execution: null,
          equipment: [{ code: 'split', nameAr: 'إسبليت', nameEn: 'Split', baselineUnitCount: 4, deliveredUnitCount: 4, installedUnitCount: 4, acceptedUnitCount: 0, installedAt: '2026-09-10T08:00:00Z' }],
          serialNumberEvidence: [{ id: 1, fileName: 'serial.jpg' }],
          installationEvidence: [{ id: 2, fileName: 'a.jpg' }, { id: 3, fileName: 'b.jpg' }],
          oldUnitEvidence: [],
        },
        {
          id: 21, schoolCode: 'B', schoolName: 'School B', city: {}, educationOffice: 'South',
          execution: null,
          equipment: [{ code: 'window', nameAr: 'شباك', nameEn: 'Window', baselineUnitCount: 2, deliveredUnitCount: 2, installedUnitCount: 2, acceptedUnitCount: 0, installedAt: '2026-09-11T08:00:00Z' }],
          serialNumberEvidence: [],
          installationEvidence: [],
          oldUnitEvidence: [],
        },
      ],
    });
    const workbook = buildInstallationReportWorkbook(report, 7, 'https://api.example.test');
    assert.deepEqual(workbook.SheetNames, ['إسبليت', 'شباك']);

    const splitSheet = workbook.Sheets['إسبليت'];
    assert.equal(splitSheet['B2'].v, 'الرقم الوزاري');
    assert.equal(splitSheet['B4'].v, 'A');
    assert.equal(splitSheet['E3'].f, 'SUM(E4:E4)');
    assert.equal(splitSheet['G4'].l.Target, 'https://api.example.test/api/customer/projects/7/evidence?evidenceId=1');
    assert.equal(splitSheet['H4'].v, 'Installation Photos (2)');
    assert.equal(splitSheet['H4'].l.Target, 'https://api.example.test/api/customer/projects/7/evidence?evidenceId=2');

    const windowSheet = workbook.Sheets['شباك'];
    assert.equal(windowSheet['B4'].v, 'B');
  });

  it('produces a valid single-sheet workbook when the project has no schools yet', () => {
    const report = mapInstallationReport({ project: { id: 7, project_code: 'SCH-7', name: 'Empty Project' }, schools: [] });
    const workbook = buildInstallationReportWorkbook(report, 7, 'https://api.example.test');
    assert.equal(workbook.SheetNames.length, 1);
  });

  it('exports the installation report as a downloadable xlsx over the service endpoint', async () => {
    const service = setup({ store: { getCustomerInstallationReport: async () => ({
      project: { id: 7, project_code: 'SCH-7', name: 'Schools' },
      schools: [{ id: 20, schoolCode: 'A', schoolName: 'School A', city: {}, educationOffice: '', execution: null, equipment: [{ code: 'split', nameAr: 'إسبليت', nameEn: 'Split', baselineUnitCount: 1, deliveredUnitCount: 1, installedUnitCount: 1, acceptedUnitCount: 0, installedAt: null }], serialNumberEvidence: [], installationEvidence: [], oldUnitEvidence: [] }],
    }) } });
    const response = await service.exportMyInstallationReport(request('/api/customer/projects/7/installation-report.xlsx'), '7', {});
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /spreadsheetml/);
    assert.match(response.headers.get('content-disposition'), /attachment; filename="installation-report-SCH-7\.xlsx"/);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.ok(bytes.byteLength > 0);
    const workbook = XLSX.read(bytes, { type: 'array' });
    assert.deepEqual(workbook.SheetNames, ['إسبليت']);
  });
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `cd edge-api && node --test test/projectCustomerService.test.js`
Expected: FAIL — `buildInstallationReportWorkbook` is not exported / `service.exportMyInstallationReport` is not a function.

- [ ] **Step 4: Implement the workbook builder and export endpoint**

In `edge-api/src/services/projectCustomerService.js`, add the import at the top of the file (with the existing `import { createR2BindingClient } ...` line):

```js
import * as XLSX from 'xlsx';
```

Add the new service function right after `getMyInstallationReport`:

```js
  async function exportMyInstallationReport(request, projectId, env) {
    const actor = await requireRoles(request, env, ['customer']);
    if (!actor) return json({ message: 'Customer project access required' }, 403, request, env);
    const id = validProjectId(projectId);
    if (!id) return json({ message: 'Valid project id is required' }, 400, request, env);
    const data = await storeFor(env).getCustomerInstallationReport(actorId(actor), id);
    if (!data) return json({ message: 'Project access not found' }, 404, request, env);
    const mapped = mapInstallationReport(data);
    const origin = new URL(request.url).origin;
    const workbook = buildInstallationReportWorkbook(mapped, id, origin);
    const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
    const filenameCode = String(mapped.project.project_code || id).replace(/[^A-Za-z0-9_-]+/g, '-') || String(id);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="installation-report-${filenameCode}.xlsx"`,
        'Cache-Control': 'private, no-store',
      },
    });
  }
```

Add `getMyInstallationReport` and `exportMyInstallationReport` to the returned object (updating the line from Task 4):

```js
  return { exportMyInstallationReport, getMyActivity, getMyEvidence, getMyInstallationReport, getMyProject, getMySchool, listMyProjects, listProjectAccess, setProjectAccess };
```

Add the workbook-building module-level functions after `mapInstallationReport`:

```js
function evidenceLinkCell(items, origin, projectId, label) {
  if (!items.length) return { t: 's', v: '' };
  const url = `${origin}/api/customer/projects/${projectId}/evidence?evidenceId=${items[0].id}`;
  return { t: 's', v: `${label} (${items.length})`, l: { Target: url } };
}

function buildInstallationReportWorkbook(report, projectId, origin) {
  const workbook = XLSX.utils.book_new();
  const types = new Map();
  for (const school of report.schools) {
    for (const line of school.equipment) {
      if (!types.has(line.code)) types.set(line.code, line);
    }
  }
  if (types.size === 0) types.set('none', { code: 'none', nameAr: 'بدون نوع', nameEn: 'No type' });

  for (const type of types.values()) {
    const rowsForType = report.schools
      .map((school) => ({ school, line: school.equipment.find((item) => item.code === type.code) }))
      .filter((entry) => entry.line);
    const header = ['م', 'الرقم الوزاري', 'اسم المبنى', 'القطاع', 'تم تركيبها', 'تاريخ التركيب', 'صور السريال نمبر', 'صور التركيب', 'صور الوحدات القديمة'];
    const dataRows = rowsForType.map((entry, index) => [
      index + 1,
      entry.school.schoolCode,
      entry.school.schoolName,
      entry.school.educationOffice,
      entry.line.installedUnitCount,
      entry.line.installedAt ? String(entry.line.installedAt).slice(0, 10) : '',
    ]);
    const worksheet = XLSX.utils.aoa_to_sheet([
      [`حالة تركيب مكيفات ${type.nameAr || type.code} — ${report.project.name}`],
      header,
      ['', '', '', '', 0, ''],
      ...dataRows,
    ]);
    worksheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: header.length - 1 } }];
    const lastDataRow = 3 + dataRows.length;
    worksheet['E3'] = { t: 'n', f: `SUM(E4:E${Math.max(lastDataRow, 4)})` };
    rowsForType.forEach((entry, index) => {
      const rowNumber = 4 + index;
      worksheet[`G${rowNumber}`] = evidenceLinkCell(entry.school.serialNumberEvidence, origin, projectId, 'Serial Number Photos');
      worksheet[`H${rowNumber}`] = evidenceLinkCell(entry.school.installationEvidence, origin, projectId, 'Installation Photos');
      worksheet[`I${rowNumber}`] = evidenceLinkCell(entry.school.oldUnitEvidence, origin, projectId, 'Old Unit Photos');
    });
    worksheet['!cols'] = [{ wch: 6 }, { wch: 16 }, { wch: 40 }, { wch: 18 }, { wch: 14 }, { wch: 16 }, { wch: 24 }, { wch: 24 }, { wch: 24 }];
    XLSX.utils.book_append_sheet(workbook, worksheet, (type.nameAr || type.code || 'Sheet').slice(0, 31));
  }
  return workbook;
}
```

Finally, update the file's export statement:

```js
export { buildInstallationReportWorkbook, mapCustomerActivity, mapCustomerDashboard, mapCustomerSite, mapInstallationReport };
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd edge-api && node --test test/projectCustomerService.test.js`
Expected: PASS, all tests in the file green. If a cell-reference assertion fails (e.g. `G4`/`H4`), check that `dataRows` in the test fixture starts at row 4 (1-indexed: row 1 title, row 2 header, row 3 totals, row 4 first data row) — the test and implementation must agree on this indexing.

- [ ] **Step 6: Run the full backend suite**

Run: `cd edge-api && node --test`
Expected: same as before plus the 4 new tests; only the pre-existing container-gated integration test may fail.

- [ ] **Step 7: Commit**

```bash
git add edge-api/package.json edge-api/package-lock.json edge-api/src/services/projectCustomerService.js edge-api/test/projectCustomerService.test.js
git commit -m "feat(customer): add installation report xlsx export endpoint"
```

---

## Task 6: Route wiring for both new endpoints

**Files:**
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `edge-api/test/routeMatcher.test.js`

**Interfaces:**
- Consumes: `getMyInstallationReport`, `exportMyInstallationReport` (Tasks 4–5).
- Produces: two live routes — `GET /api/customer/projects/:id/installation-report` (route id `customerInstallationReport`) and `GET /api/customer/projects/:id/installation-report.xlsx` (route id `customerInstallationReportExport`).

- [ ] **Step 1: Write the failing route-matcher test**

In `edge-api/test/routeMatcher.test.js`, find the line matching `customerProjectSchool` (search for `"customerProjectSchool"`). Add these two lines immediately after it:

```js
    ["GET", "/api/customer/projects/42/installation-report", "customerInstallationReport", { id: "42" }],
    ["GET", "/api/customer/projects/42/installation-report.xlsx", "customerInstallationReportExport", { id: "42" }],
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd edge-api && node --test test/routeMatcher.test.js`
Expected: FAIL — neither route id matches yet.

- [ ] **Step 3: Register the routes in `routeMatcher.js`**

In `edge-api/src/routeMatcher.js`, find the line for `customerProjectSchool` (pattern matching `/schools/`). Add these two entries immediately after it:

```js
  { id: "customerInstallationReport", method: "GET", pattern: /^\/api\/customer\/projects\/([^/]+)\/installation-report$/ },
  { id: "customerInstallationReportExport", method: "GET", pattern: /^\/api\/customer\/projects\/([^/]+)\/installation-report\.xlsx$/ },
```

- [ ] **Step 4: Wire the handlers in `applicationService.js`**

In `edge-api/src/services/applicationService.js`, find the destructuring block for `createProjectCustomerService` (search for `getMySchool: getCustomerProjectSchool,`). Change:

```js
const {
  listProjectAccess: listProjectCustomerAccess,
  setProjectAccess: setProjectCustomerAccess,
  listMyProjects: listCustomerProjects,
  getMyActivity: getCustomerProjectActivity,
  getMyProject: getCustomerProject,
  getMySchool: getCustomerProjectSchool,
  getMyEvidence: getCustomerProjectEvidence,
} = createProjectCustomerService({
```

to:

```js
const {
  listProjectAccess: listProjectCustomerAccess,
  setProjectAccess: setProjectCustomerAccess,
  listMyProjects: listCustomerProjects,
  getMyActivity: getCustomerProjectActivity,
  getMyProject: getCustomerProject,
  getMySchool: getCustomerProjectSchool,
  getMyEvidence: getCustomerProjectEvidence,
  getMyInstallationReport: getCustomerInstallationReport,
  exportMyInstallationReport: exportCustomerInstallationReport,
} = createProjectCustomerService({
```

Then find the module's larger export/return object that already lists `getCustomerProjectSchool,` (around line 403, the block `routeHandlers.js` imports from) and add the two new names next to it:

```js
    getCustomerProjectSchool,
    getCustomerProjectEvidence,
```

becomes:

```js
    getCustomerProjectSchool,
    getCustomerProjectEvidence,
    getCustomerInstallationReport,
    exportCustomerInstallationReport,
```

- [ ] **Step 5: Wire the dispatch entries in `routeHandlers.js`**

In `edge-api/src/routeHandlers.js`, find the import destructuring block (search for `getCustomerProjectEvidence,` around line 72) and add the two new names immediately after it:

```js
    getCustomerProjectSchool,
    getCustomerProjectEvidence,
```

becomes:

```js
    getCustomerProjectSchool,
    getCustomerProjectEvidence,
    getCustomerInstallationReport,
    exportCustomerInstallationReport,
```

Then find the dispatch map entries (search for `customerProjectEvidence: ({ request, id, url, env })`) and add two new entries immediately after:

```js
    customerProjectSchool: ({ request, id, siteId, env }) => getCustomerProjectSchool(request, id, siteId, env),
    customerProjectEvidence: ({ request, id, url, env }) => getCustomerProjectEvidence(request, id, url, env),
```

becomes:

```js
    customerProjectSchool: ({ request, id, siteId, env }) => getCustomerProjectSchool(request, id, siteId, env),
    customerProjectEvidence: ({ request, id, url, env }) => getCustomerProjectEvidence(request, id, url, env),
    customerInstallationReport: ({ request, id, env }) => getCustomerInstallationReport(request, id, env),
    customerInstallationReportExport: ({ request, id, env }) => exportCustomerInstallationReport(request, id, env),
```

- [ ] **Step 6: Run the route-matcher test to verify it passes**

Run: `cd edge-api && node --test test/routeMatcher.test.js`
Expected: PASS.

- [ ] **Step 7: Run the full backend suite**

Run: `cd edge-api && node --test`
Expected: same as before plus the 2 new route-matcher assertions; only the pre-existing container-gated integration test may fail.

- [ ] **Step 8: Commit**

```bash
git add edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/src/services/applicationService.js edge-api/test/routeMatcher.test.js
git commit -m "feat(customer): wire installation report routes"
```

---

## Task 7: Frontend API layer

**Files:**
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/services/api.js`
- Modify: `frontend/src/repositories/coreRepository.js`
- Modify: `frontend/src/services/projectsApi.test.js`
- Modify: `frontend/src/repositories/coreRepository.test.js`

**Interfaces:**
- Produces: `coreRepository.projects.getCustomerInstallationReport(projectId)` → JSON payload `{project, schools}`; `coreRepository.projects.exportCustomerInstallationReport(projectId)` → a `Blob` (axios `responseType: 'blob'`), matching the existing `exportProgress`/`ProjectReportsPanel.jsx` download pattern exactly. Consumed by Task 8.

- [ ] **Step 1: Write the failing test for the API client methods**

In `frontend/src/services/projectsApi.test.js`, find the test `'patches evidence visibility by project and evidence id'` (search for `setEvidenceVisibility`). Add these two tests immediately after it:

```js
  test('fetches the customer installation report as JSON', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: { project: {}, schools: [] } }) };
    const api = createRemoteProjectsApi(client);
    await api.getCustomerInstallationReport(7);
    expect(client.get).toHaveBeenCalledWith('/customer/projects/7/installation-report');
  });

  test('exports the customer installation report as a blob', async () => {
    const client = { get: jest.fn().mockResolvedValue({ data: new Blob(['xlsx']) }) };
    const api = createRemoteProjectsApi(client);
    await api.exportCustomerInstallationReport(7);
    expect(client.get).toHaveBeenCalledWith('/customer/projects/7/installation-report.xlsx', { responseType: 'blob' });
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 --testPathPattern="projectsApi.test"`
Expected: FAIL — `api.getCustomerInstallationReport` / `api.exportCustomerInstallationReport` are not functions.

- [ ] **Step 3: Add the methods to `projectsApi.js`**

In `frontend/src/services/projectsApi.js`, find the `getCustomerProjectSchool` and `setEvidenceVisibility` methods near the bottom of the returned object. Add two new methods right after `setEvidenceVisibility`:

```js
    getCustomerInstallationReport: (projectId) => apiClient.get(`/customer/projects/${encodeURIComponent(String(projectId))}/installation-report`),
    exportCustomerInstallationReport: (projectId) => apiClient.get(`/customer/projects/${encodeURIComponent(String(projectId))}/installation-report.xlsx`, { responseType: 'blob' }),
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 --testPathPattern="projectsApi.test"`
Expected: PASS.

- [ ] **Step 5: Write the failing test for `coreRepository`**

In `frontend/src/repositories/coreRepository.test.js`, add `getCustomerInstallationReport` and `exportCustomerInstallationReport` to the `projectsService` mock object at the top of the file (next to `setEvidenceVisibility: jest.fn(),`):

```js
    setEvidenceVisibility: jest.fn(),
    getCustomerInstallationReport: jest.fn(),
    exportCustomerInstallationReport: jest.fn(),
```

Then add these tests (near the existing `setEvidenceVisibility`/`addExecutionSiteEvidence` tests):

```js
  test('unwraps the payload from getCustomerInstallationReport', async () => {
    projectsService.getCustomerInstallationReport.mockResolvedValue({ data: { project: { id: 7 }, schools: [] } });
    const result = await coreRepository.projects.getCustomerInstallationReport(7);
    expect(result).toEqual({ project: { id: 7 }, schools: [] });
    expect(projectsService.getCustomerInstallationReport).toHaveBeenCalledWith(7);
  });

  test('returns the raw blob from exportCustomerInstallationReport without unwrapping', async () => {
    const blob = new Blob(['xlsx']);
    projectsService.exportCustomerInstallationReport.mockResolvedValue({ data: blob });
    const result = await coreRepository.projects.exportCustomerInstallationReport(7);
    expect(result).toBe(blob);
    expect(projectsService.exportCustomerInstallationReport).toHaveBeenCalledWith(7);
  });
```

- [ ] **Step 6: Run the test to verify it fails**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 --testPathPattern="coreRepository.test"`
Expected: FAIL — `coreRepository.projects.getCustomerInstallationReport` / `.exportCustomerInstallationReport` are not functions.

- [ ] **Step 7: Add the methods to `coreRepository.js` and `api.js`**

In `frontend/src/services/api.js`, find the line `setEvidenceVisibility: (projectId, evidenceId, visibility) => remoteProjectsService.setEvidenceVisibility(projectId, evidenceId, visibility),` and add immediately after it:

```js
  getCustomerInstallationReport: (projectId) => remoteProjectsService.getCustomerInstallationReport(projectId),
  exportCustomerInstallationReport: (projectId) => remoteProjectsService.exportCustomerInstallationReport(projectId),
```

In `frontend/src/repositories/coreRepository.js`, find the `setEvidenceVisibility` method (search for `async setEvidenceVisibility`) and add immediately after its closing `},`:

```js
    async getCustomerInstallationReport(projectId) {
      return getPayloadData(await projectsService.getCustomerInstallationReport(projectId));
    },

    async exportCustomerInstallationReport(projectId) {
      const response = await projectsService.exportCustomerInstallationReport(projectId);
      return response.data;
    },
```

- [ ] **Step 8: Run the test to verify it passes**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 --testPathPattern="coreRepository.test"`
Expected: PASS.

- [ ] **Step 9: Run the full frontend suite**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2`
Expected: all suites pass, including the 4 new tests from this task.

- [ ] **Step 10: Commit**

```bash
git add frontend/src/services/projectsApi.js frontend/src/services/api.js frontend/src/repositories/coreRepository.js frontend/src/services/projectsApi.test.js frontend/src/repositories/coreRepository.test.js
git commit -m "feat(customer): add installation report API client methods"
```

---

## Task 8: Dashboard — coverage stats, per-type summary, and export button

**Files:**
- Modify: `frontend/src/pages/CustomerPortal.jsx`
- Modify: `frontend/src/styles/customer-portal.css`
- Modify: `frontend/src/pages/CustomerPortal.test.jsx`

**Interfaces:**
- Consumes: `coreRepository.projects.getCustomerInstallationReport(projectId)` and `coreRepository.projects.exportCustomerInstallationReport(projectId)` (Task 7).

- [ ] **Step 1: Write the failing test for the coverage stats and export button**

In `frontend/src/pages/CustomerPortal.test.jsx`, add `getCustomerInstallationReport` and `exportCustomerInstallationReport` to the `coreRepository` mock at the top of the file (inside the `jest.mock('../repositories/coreRepository', ...)` factory's `projects` object):

```js
jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { projects: { listCustomerProjects: jest.fn(), getCustomerProject: jest.fn(), getCustomerProjectActivity: jest.fn(), getCustomerProjectSchool: jest.fn(), getProgress: jest.fn(), getCustomerInstallationReport: jest.fn(), exportCustomerInstallationReport: jest.fn() } } }));
```

In the `beforeEach` block, add a default resolved value so tests that don't care about the report don't break:

```js
  coreRepository.projects.getCustomerInstallationReport.mockResolvedValue({ project: { id: 7, name: 'Schools' }, schools: [] });
```

Then add a new test (place it after the existing "shows a photo-count badge" test):

```js
it('shows installation coverage stats, per-type totals, and an export button', async () => {
  coreRepository.projects.listCustomerProjects.mockResolvedValue([{ id: 7, name: 'School AC 2026', project_code: 'SCH-26', status: 'active' }]);
  coreRepository.projects.getCustomerProject.mockResolvedValue({
    project: { id: 7, name: 'School AC 2026', project_code: 'SCH-26' },
    summary: { unassigned: 0, assigned: 0, delivered: 0, installed: 0, correction_required: 0, inspected: 0, closed: 1, completionPercentage: 100 },
    sites: [{ id: 1, school_code: 'SC-1', school_name: 'School 101', evidenceCount: 0, execution: { stage: 'closed' } }],
    page: { limit: 20, offset: 0, total: 1 },
  });
  coreRepository.projects.getProgress.mockResolvedValue({ schools: { baseline: 1, closed: 1 }, equipment: { baseline: 4, accepted: 4 } });
  coreRepository.projects.getCustomerInstallationReport.mockResolvedValue({
    project: { id: 7, name: 'School AC 2026' },
    schools: [{
      id: 1, schoolCode: 'SC-1', schoolName: 'School 101',
      equipment: [{ code: 'split', nameAr: 'إسبليت', nameEn: 'Split', installedUnitCount: 4 }],
      serialNumberEvidence: [{ id: 5, fileName: 'serial.jpg' }],
      installationEvidence: [],
      oldUnitEvidence: [],
    }],
  });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerPortal />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => {
    [...container.querySelectorAll('button')].find((item) => item.textContent.includes('School AC 2026')).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(container.textContent).toContain('Split: 4 installed');
  const exportButton = [...container.querySelectorAll('button')].find((item) => item.textContent.includes('Export report'));
  expect(exportButton).toBeTruthy();
  await act(async () => { exportButton.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(coreRepository.projects.exportCustomerInstallationReport).toHaveBeenCalledWith(7);
  await act(async () => root.unmount()); container.remove();
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 --testPathPattern="CustomerPortal"`
Expected: FAIL — the report is never fetched and no "Export report" button exists yet.

- [ ] **Step 3: Fetch the installation report alongside the existing dashboard load**

In `frontend/src/pages/CustomerPortal.jsx`, add a new state variable near the other `useState` calls (after `const [siteError, setSiteError] = useState('');`):

```js
  const [installationReport, setInstallationReport] = useState({ project: null, schools: [] });
```

In `loadProjectPage`, extend the `Promise.all` to also fetch the report. Find:

```js
  const loadProjectPage = async (projectId, nextSearch, nextStage, nextPage, includeProgress = false) => {
    const sequence = ++requestSequence.current;
    requestedProject.current = projectId;
    setLoading(true); setError('');
    try {
      const params = { limit: CUSTOMER_PAGE_SIZE, offset: (nextPage - 1) * CUSTOMER_PAGE_SIZE, ...(nextSearch ? { q: nextSearch } : {}), ...(nextStage !== 'all' ? { stage: nextStage } : {}) };
      const requests = [coreRepository.projects.getCustomerProject(projectId, params)];
      if (includeProgress) requests.push(coreRepository.projects.getProgress(projectId));
      const [detail, progressReport] = await Promise.all(requests);
      if (sequence !== requestSequence.current) return;
      setSelected((current) => ({ ...detail, progressReport: includeProgress ? customerSafeProjectSummary(progressReport) : current?.progressReport }));
    }
    catch (nextError) { if (sequence === requestSequence.current) setError(ui.failed); }
    finally { if (sequence === requestSequence.current) setLoading(false); }
  };
```

Replace it with (adding the report fetch only on the initial open, mirroring how `includeProgress` already gates the progress fetch):

```js
  const loadProjectPage = async (projectId, nextSearch, nextStage, nextPage, includeProgress = false) => {
    const sequence = ++requestSequence.current;
    requestedProject.current = projectId;
    setLoading(true); setError('');
    try {
      const params = { limit: CUSTOMER_PAGE_SIZE, offset: (nextPage - 1) * CUSTOMER_PAGE_SIZE, ...(nextSearch ? { q: nextSearch } : {}), ...(nextStage !== 'all' ? { stage: nextStage } : {}) };
      const requests = [coreRepository.projects.getCustomerProject(projectId, params)];
      if (includeProgress) requests.push(coreRepository.projects.getProgress(projectId));
      if (includeProgress) requests.push(coreRepository.projects.getCustomerInstallationReport(projectId));
      const [detail, progressReport, report] = await Promise.all(requests);
      if (sequence !== requestSequence.current) return;
      setSelected((current) => ({ ...detail, progressReport: includeProgress ? customerSafeProjectSummary(progressReport) : current?.progressReport }));
      if (includeProgress) setInstallationReport(report || { project: null, schools: [] });
    }
    catch (nextError) { if (sequence === requestSequence.current) setError(ui.failed); }
    finally { if (sequence === requestSequence.current) setLoading(false); }
  };
```

- [ ] **Step 4: Add coverage stats, per-type totals, and the export button to the dashboard**

Add an `exportReport` handler and copy keys. First, add these keys to both `copy.ar` and `copy.en` objects (append near `installedDate` added in Task 1):

In `copy.ar`: `exportReport: 'تصدير التقرير', exportFailed: 'تعذر تصدير التقرير.', coverage: 'تغطية الأدلة', serialCoverage: 'مدارس بها صور سريال نمبر', installCoverage: 'مدارس بها صور تركيب', installedByType: 'إجمالي التركيب حسب النوع',`
In `copy.en`: `exportReport: 'Export report', exportFailed: 'Could not export the report.', coverage: 'Evidence coverage', serialCoverage: 'Schools with serial-number photos', installCoverage: 'Schools with installation photos', installedByType: 'Total installed by type',`

Add a state variable and handler near the other handlers (after `openSite`):

```js
  const [exportingReport, setExportingReport] = useState(false);
  const [exportError, setExportError] = useState('');
  const exportReport = async () => {
    setExportingReport(true); setExportError('');
    try {
      const blob = await coreRepository.projects.exportCustomerInstallationReport(selected.project.id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `installation-report-${selected.project.project_code || selected.project.id}.xlsx`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (nextError) { setExportError(ui.exportFailed); }
    finally { setExportingReport(false); }
  };
```

Add derived coverage stats right before the `return (` of the project-detail view (after the existing `const currentActivityPage = ...` line):

```js
  const reportSchools = installationReport.schools || [];
  const totalReportSchools = reportSchools.length;
  const withSerial = reportSchools.filter((school) => (school.serialNumberEvidence || []).length > 0).length;
  const withInstall = reportSchools.filter((school) => (school.installationEvidence || []).length > 0).length;
  const installedByType = new Map();
  for (const school of reportSchools) {
    for (const line of school.equipment || []) {
      const key = lang === 'ar' ? (line.nameAr || line.code) : (line.nameEn || line.code);
      installedByType.set(key, (installedByType.get(key) || 0) + Number(line.installedUnitCount || 0));
    }
  }
```

Finally, add a new section inside the `customer-analytics` block. Find:

```jsx
      <section className="customer-analytics" aria-label={lang === 'ar' ? 'تحليلات الإنجاز' : 'Completion analytics'}>
        <h2>{lang === 'ar' ? 'الإنجاز مقابل الخطة المعتمدة' : 'Delivery against the approved plan'}</h2>
        {[
          { label: lang === 'ar' ? 'المدارس المغلقة' : 'Closed schools', baseline: selected.progressReport.schools.baseline, completed: selected.progressReport.schools.closed, percentage: selected.progressReport.schoolPercentage },
          { label: lang === 'ar' ? 'الأجهزة المقبولة' : 'Accepted devices', baseline: selected.progressReport.equipment.baseline, completed: selected.progressReport.equipment.accepted, percentage: selected.progressReport.equipmentPercentage },
        ].map((metric) => <article key={metric.label}><h3>{metric.label}</h3>{metric.baseline > 0 ? <><progress max="100" value={metric.percentage} aria-label={metric.label} /><p>{number(metric.completed, lang)} / {number(metric.baseline, lang)} · {lang === 'ar' ? 'المتبقي' : 'Remaining'}: {number(Math.max(0, metric.baseline - metric.completed), lang)}</p>{metric.completed > metric.baseline ? <p role="status">{lang === 'ar' ? 'التنفيذ يتجاوز خط الأساس؛ يلزم مراجعة الخطة مع إدارة المشروع.' : 'Execution exceeds the baseline; review the plan with the project manager.'}</p> : null}</> : <p>{lang === 'ar' ? 'لا يتوفر خط أساس لحساب النسبة.' : 'No baseline is available to calculate progress.'}</p>}</article>)}
      </section>
```

Add immediately after this section's closing `</section>` a new section:

```jsx
      <section className="customer-analytics customer-installation-coverage" aria-label={ui.coverage}>
        <h2>{ui.coverage}</h2>
        <article><h3>{ui.serialCoverage}</h3><progress max="100" value={totalReportSchools ? Math.round((withSerial / totalReportSchools) * 100) : 0} aria-label={ui.serialCoverage} /><p>{number(withSerial, lang)} / {number(totalReportSchools, lang)}</p></article>
        <article><h3>{ui.installCoverage}</h3><progress max="100" value={totalReportSchools ? Math.round((withInstall / totalReportSchools) * 100) : 0} aria-label={ui.installCoverage} /><p>{number(withInstall, lang)} / {number(totalReportSchools, lang)}</p></article>
        <article><h3>{ui.installedByType}</h3>{[...installedByType.entries()].map(([typeName, count]) => <p key={typeName}>{typeName}: {number(count, lang)} installed</p>)}</article>
        <div className="customer-installation-export">
          {exportError ? <p role="alert">{exportError}</p> : null}
          <button disabled={exportingReport} type="button" onClick={exportReport}>{ui.exportReport}</button>
        </div>
      </section>
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2 --testPathPattern="CustomerPortal"`
Expected: PASS. If the "Split: 4 installed" text assertion doesn't match, check that `lang="en"` (this test file's mocked `useLang`) resolves `line.nameEn` — the fixture used `nameEn: 'Split'`.

- [ ] **Step 6: Add minimal CSS for the new section**

In `frontend/src/styles/customer-portal.css`, add at the end of the file:

```css
.customer-installation-coverage { margin-top: 16px; }
.customer-installation-export { grid-column: 1 / -1; display: flex; align-items: center; gap: 12px; }
```

- [ ] **Step 7: Run the full frontend suite**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false --maxWorkers=2`
Expected: all suites pass.

- [ ] **Step 8: Run the full backend suite one more time for a final sanity check**

Run: `cd edge-api && node --test`
Expected: only the pre-existing container-gated integration test fails.

- [ ] **Step 9: Commit**

```bash
git add frontend/src/pages/CustomerPortal.jsx frontend/src/styles/customer-portal.css frontend/src/pages/CustomerPortal.test.jsx
git commit -m "feat(customer): add installation coverage dashboard and export button"
```

---

## Post-plan: live migration application

After all 8 tasks are merged, the controller (not an implementer subagent — no DB credentials available to them) must apply `supabase/migrations/20260915090000_project_customer_installation_report.sql` to the live Supabase project (`ebpdlfweiojtqwrragzc`) via the Supabase MCP `apply_migration` tool before deploying, exactly as done for every prior migration in this project's history.
