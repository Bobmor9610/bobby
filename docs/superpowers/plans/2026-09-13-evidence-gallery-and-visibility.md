# Evidence Gallery and Visibility Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let staff correct an evidence file's client-visibility after upload (with audit trail), and replace raw evidence download links with an in-page image gallery for both staff and customers, plus a lighter upload experience (thumbnail preview + progress).

**Architecture:** One new Postgres RPC (`set_project_execution_evidence_visibility`) backs a new `PATCH /api/projects/:id/execution/evidence/:evidenceId/visibility` route; one new Postgres RPC replacement (`read_project_customer_sites`, additive column only) supplies a per-school evidence count to the customer sites list. Two new presentational React components (`EvidenceGallery`, `EvidenceUploadPreview`) are wired into the three existing places that currently render evidence links or file inputs, with no new state-management pattern introduced.

**Tech Stack:** Cloudflare Workers (edge-api), Supabase Postgres + PostgREST, React 18, axios, `node:test`.

**Spec:** `docs/superpowers/specs/2026-09-13-evidence-gallery-and-visibility-design.md`

## Global Constraints

- Evidence content types stay exactly `image/jpeg`, `image/png`, `image/webp`, `application/pdf` — no new types.
- File size cap stays 10MiB per file, 5 files per upload, 25MiB per request — unchanged.
- No server-side thumbnailing and no moderation queue (explicitly rejected in the spec) — every visibility change is an immediate write by an `admin`/`operations_manager`, correctable later, never a pending/approval state.
- Every RPC that mutates data writes an `audit_logs` row in the same transaction, matching the existing pattern (see `set_project_customer_access` in `supabase/migrations/20260820074432_project_customer_access.sql`).
- Route additions must be exercised through the real `matchRoute` → `dispatchRoute` path in a test, not only via a handler called directly with hand-supplied params (this is the exact class of bug the previous phase's code review caught — the dispatcher previously only forwarded `route.params.id`, silently dropping any second param name).

---

### Task 1: Migration — evidence visibility RPC with audit log

**Files:**
- Create: `supabase/migrations/20260913090000_project_execution_evidence_visibility.sql`
- Test: `edge-api/test/projectExecutionEvidenceVisibilityMigration.test.js`

**Interfaces:**
- Produces: SQL function `public.set_project_execution_evidence_visibility(p_project_id bigint, p_evidence_id bigint, p_visibility text, p_actor_user_id bigint, p_actor_role text, p_actor jsonb default '{}'::jsonb) returns jsonb` — returns `{"id": <bigint>, "visibility": "internal"|"client"}`, raises `INVALID_EVIDENCE_VISIBILITY_REQUEST` or `EVIDENCE_NOT_FOUND` on failure.

- [ ] **Step 1: Write the failing migration test**

```javascript
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260913090000_project_execution_evidence_visibility.sql', import.meta.url);

describe('project execution evidence visibility migration', () => {
  it('grants service_role a narrow update on the visibility column only', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /grant update \(visibility\) on table public\.project_execution_evidence to service_role/);
  });

  it('changes visibility through an atomic RPC with an audit trail', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /function public\.set_project_execution_evidence_visibility/);
    assert.match(sql, /normalized_visibility not in \('internal', 'client'\)/);
    assert.match(sql, /raise exception 'evidence_not_found'/);
    assert.match(sql, /insert into public\.audit_logs/);
    assert.match(sql, /'project_execution_evidence_visibility_changed'/);
    assert.match(sql, /revoke all on function public\.set_project_execution_evidence_visibility[\s\S]*from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.set_project_execution_evidence_visibility[\s\S]*to service_role/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd edge-api && node --test test/projectExecutionEvidenceVisibilityMigration.test.js`
Expected: FAIL — file does not exist yet (`ENOENT`).

- [ ] **Step 3: Write the migration**

```sql
-- Lets staff correct an evidence file's client-visibility after upload,
-- instead of it being fixed forever at the moment it was set during a site
-- action. No moderation queue: this is an immediate, auditable write by a
-- manager/admin, matching the "decide now, correct later" product call.

grant update (visibility) on table public.project_execution_evidence to service_role;

create or replace function public.set_project_execution_evidence_visibility(
  p_project_id bigint,
  p_evidence_id bigint,
  p_visibility text,
  p_actor_user_id bigint,
  p_actor_role text,
  p_actor jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  normalized_visibility text := btrim(coalesce(p_visibility, ''));
  previous_evidence public.project_execution_evidence%rowtype;
  current_evidence public.project_execution_evidence%rowtype;
begin
  if coalesce(p_project_id, 0) <= 0 or coalesce(p_evidence_id, 0) <= 0
    or normalized_visibility not in ('internal', 'client')
    or coalesce(p_actor_user_id, 0) <= 0
    or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager') then
    raise exception 'INVALID_EVIDENCE_VISIBILITY_REQUEST';
  end if;

  select * into previous_evidence
  from public.project_execution_evidence
  where id = p_evidence_id and project_id = p_project_id
  for update;
  if not found then
    raise exception 'EVIDENCE_NOT_FOUND';
  end if;

  update public.project_execution_evidence
  set visibility = normalized_visibility
  where id = p_evidence_id and project_id = p_project_id
  returning * into current_evidence;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action,
    before_json, after_json, metadata_json, ip_address, user_agent
  ) values (
    'project_execution_evidence_visibility_changed', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(coalesce(p_actor_role, ''))),
    'project_execution_evidence', current_evidence.id::text, current_evidence.file_name,
    'visibility_changed',
    jsonb_build_object('visibility', previous_evidence.visibility),
    jsonb_build_object('visibility', current_evidence.visibility),
    jsonb_build_object('projectId', p_project_id, 'eventId', current_evidence.event_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object(
    'id', current_evidence.id,
    'visibility', current_evidence.visibility
  );
end;
$$;

revoke all on function public.set_project_execution_evidence_visibility(bigint, bigint, text, bigint, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.set_project_execution_evidence_visibility(bigint, bigint, text, bigint, text, jsonb)
  to service_role;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd edge-api && node --test test/projectExecutionEvidenceVisibilityMigration.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Apply the migration to the live Supabase project**

This is a new environment (no local Postgres in this repo's dev flow) — apply via the Supabase MCP `execute_sql` action against the project, pasting the migration file's SQL verbatim, or via `supabase db push` if the CLI is configured for this project. Confirm with:
```sql
select proname from pg_proc where proname = 'set_project_execution_evidence_visibility';
```
Expected: one row.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20260913090000_project_execution_evidence_visibility.sql edge-api/test/projectExecutionEvidenceVisibilityMigration.test.js
git commit -m "feat(db): add evidence visibility RPC with audit trail"
```

---

### Task 2: Backend — adapter store method + service handler + route wiring

**Files:**
- Modify: `edge-api/src/db/supabaseAdapter.js` (inside the `projectExecution:` store object, near `getEvidenceById`, ~line 2553)
- Modify: `edge-api/src/services/projectExecutionService.js` (new function + return statement)
- Modify: `edge-api/src/services/applicationService.js` (destructure + export, ~lines 771-772 and ~390-391)
- Modify: `edge-api/src/routeHandlers.js` (import destructure ~line 59, dispatch map ~line 267)
- Modify: `edge-api/src/routeMatcher.js` (~line 60, right after `projectExecutionEvidence`)
- Test: `edge-api/test/projectExecutionService.test.js`
- Test: `edge-api/test/routeMatcher.test.js`
- Test: `edge-api/test/routeDispatcher.test.js` (confirm the existing multi-param forwarding test from the previous phase already covers this generically — no new test needed there, just verify)

**Interfaces:**
- Consumes: `access = await authorize(request, env, projectId, MANAGER_ROLES)` (existing helper in `projectExecutionService.js`, returns `{ actor, projectId, store }` or `{ response }`); `actorId(actor)` (existing module-level helper); `json(data, status, request, env)` (existing dep).
- Produces: `store.setEvidenceVisibility(payload)` on the `projectExecution` adapter store, called with `{ p_project_id, p_evidence_id, p_visibility, p_actor_user_id, p_actor_role, p_actor }`, returning `{ id, visibility }` or throwing an `Error` whose `.message` contains `EVIDENCE_NOT_FOUND` or `INVALID_EVIDENCE_VISIBILITY_REQUEST`. Service function `setEvidenceVisibility(request, projectId, evidenceId, env)` returned from `createProjectExecutionService(...)`, exported end-to-end as route id `projectExecutionEvidenceVisibility` on `PATCH /api/projects/:id/execution/evidence/:evidenceId/visibility` with `paramNames: ["id", "evidenceId"]`.

- [ ] **Step 1: Write the failing service-layer test**

Add to `edge-api/test/projectExecutionService.test.js`, near the existing `getEvidence` tests (after the block that starts around line 626):

```javascript
it("lets a manager correct an evidence file's visibility and writes an audit-shaped call", async () => {
  const { calls, service } = createHarness({
    overrides: {
      setEvidenceVisibility: async (input) => {
        calls.push({ type: "setEvidenceVisibility", input });
        return { id: input.p_evidence_id, visibility: input.p_visibility };
      },
    },
  });
  const response = await service.setEvidenceVisibility(
    new Request("https://example.test/api/projects/7/execution/evidence/88/visibility", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ visibility: "client" }),
    }),
    "7",
    "88",
    {},
  );
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, { id: 88, visibility: "client" });
  const call = calls.find((entry) => entry.type === "setEvidenceVisibility");
  assert.equal(call.input.p_project_id, 7);
  assert.equal(call.input.p_evidence_id, 88);
  assert.equal(call.input.p_visibility, "client");
  assert.equal(call.input.p_actor_role, "admin");
});

it("rejects an invalid visibility value before calling the store", async () => {
  const { calls, service } = createHarness();
  const response = await service.setEvidenceVisibility(
    new Request("https://example.test/api/projects/7/execution/evidence/88/visibility", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ visibility: "public" }),
    }),
    "7",
    "88",
    {},
  );
  assert.equal(response.status, 400);
  assert.equal(calls.some((entry) => entry.type === "setEvidenceVisibility"), false);
});

it("maps a not-found evidence row to 404", async () => {
  const { service } = createHarness({
    overrides: {
      setEvidenceVisibility: async () => { throw new Error("EVIDENCE_NOT_FOUND"); },
    },
  });
  const response = await service.setEvidenceVisibility(
    new Request("https://example.test/api/projects/7/execution/evidence/999/visibility", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ visibility: "client" }),
    }),
    "7",
    "999",
    {},
  );
  assert.equal(response.status, 404);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd edge-api && node --test test/projectExecutionService.test.js`
Expected: FAIL — `service.setEvidenceVisibility is not a function`

- [ ] **Step 3: Add the adapter store method**

In `edge-api/src/db/supabaseAdapter.js`, inside the `projectExecution: { ... }` object, immediately after the `getEvidenceById` method (ends around line 2563 with `},`):

```javascript
      setEvidenceVisibility: async (payload) => {
        const { body } = await request("rpc/set_project_execution_evidence_visibility", { method: "POST", body: payload });
        return Array.isArray(body) ? body[0] || null : body;
      },
```

- [ ] **Step 4: Add the service handler**

In `edge-api/src/services/projectExecutionService.js`, add this function right after `getEvidence` (which ends at line 445 with the closing `}` before `async function authorize`):

```javascript
  async function setEvidenceVisibility(request, projectId, evidenceId, env) {
    const access = await authorize(request, env, projectId, MANAGER_ROLES);
    if (access.response) return access.response;
    const normalizedEvidenceId = Number(evidenceId);
    if (!Number.isInteger(normalizedEvidenceId) || normalizedEvidenceId <= 0) {
      return json({ message: "Valid evidenceId is required" }, 400, request, env);
    }
    let body;
    try {
      body = await readJson(request);
    } catch {
      body = {};
    }
    const visibility = String(body?.visibility || "").trim();
    if (!["internal", "client"].includes(visibility)) {
      return json({ message: "Visibility must be internal or client" }, 400, request, env);
    }
    try {
      const result = await access.store.setEvidenceVisibility({
        p_project_id: access.projectId,
        p_evidence_id: normalizedEvidenceId,
        p_visibility: visibility,
        p_actor_user_id: actorId(access.actor),
        p_actor_role: access.actor.role,
        p_actor: { name: access.actor.name || "", email: access.actor.email || "", role: access.actor.role || "" },
      });
      if (!result) return json({ message: "Evidence not found" }, 404, request, env);
      return json({ id: Number(result.id), visibility: result.visibility }, 200, request, env);
    } catch (error) {
      const message = String(error?.message || "");
      if (/EVIDENCE_NOT_FOUND/.test(message)) return json({ message: "Evidence not found" }, 404, request, env);
      if (/INVALID_EVIDENCE_VISIBILITY_REQUEST/.test(message)) return json({ message: "Evidence visibility request is invalid" }, 400, request, env);
      throw error;
    }
  }
```

Then add `setEvidenceVisibility,` to the `return { ... }` object at the end of `createProjectExecutionService` (alongside `getEvidence`).

- [ ] **Step 5: Run test to verify it passes**

Run: `cd edge-api && node --test test/projectExecutionService.test.js`
Expected: PASS (all tests, including the 3 new ones)

- [ ] **Step 6: Wire the route — write failing matcher test**

Add to `edge-api/test/routeMatcher.test.js`, right after the existing `projectExecutionEvidence` case:

```javascript
["PATCH", "/api/projects/7/execution/evidence/88/visibility", "projectExecutionEvidenceVisibility", { id: "7", evidenceId: "88" }],
```

Run: `cd edge-api && node --test test/routeMatcher.test.js`
Expected: FAIL — route resolves to `notFound`.

- [ ] **Step 7: Register the route and dispatch it**

In `edge-api/src/routeMatcher.js`, right after the `projectExecutionEvidence` line:

```javascript
  { id: "projectExecutionEvidenceVisibility", method: "PATCH", pattern: /^\/api\/projects\/([^/]+)\/execution\/evidence\/([^/]+)\/visibility$/, paramNames: ["id", "evidenceId"] },
```

In `edge-api/src/routeHandlers.js`, add `setProjectExecutionEvidenceVisibility,` to the destructured imports near `getProjectExecutionEvidence` (line 59), and add to the dispatch map right after `projectExecutionEvidence`:

```javascript
    projectExecutionEvidenceVisibility: ({ request, id, evidenceId, env }) => setProjectExecutionEvidenceVisibility(request, id, evidenceId, env),
```

In `edge-api/src/services/applicationService.js`, add `setEvidenceVisibility: setProjectExecutionEvidenceVisibility,` to the destructuring block that already produces `getEvidence: getProjectExecutionEvidence` (~line 772), and add `setProjectExecutionEvidenceVisibility,` to the big exported object near `getProjectExecutionEvidence` (~line 391).

- [ ] **Step 8: Run tests to verify they pass**

Run: `cd edge-api && node --test test/routeMatcher.test.js test/routeDispatcher.test.js test/projectExecutionService.test.js`
Expected: PASS. (`routeDispatcher.test.js` already has the generic "forwards every matched param name" test from the previous phase — confirm it still passes; it proves `evidenceId` reaches the handler the same way `siteId` does.)

- [ ] **Step 9: Commit**

```bash
git add edge-api/src/db/supabaseAdapter.js edge-api/src/services/projectExecutionService.js edge-api/src/services/applicationService.js edge-api/src/routeHandlers.js edge-api/src/routeMatcher.js edge-api/test/projectExecutionService.test.js edge-api/test/routeMatcher.test.js
git commit -m "feat(execution): add PATCH endpoint to change evidence visibility"
```

---

### Task 3: Migration — add per-school evidence count to the customer sites RPC

**Files:**
- Create: `supabase/migrations/20260913090500_project_customer_sites_evidence_count.sql`
- Test: `edge-api/test/projectCustomerSitesEvidenceCountMigration.test.js`

**Interfaces:**
- Produces: `public.read_project_customer_sites(...)` (same signature as before) now returns each row with an additional `evidenceCount` integer field (count of `visibility='client'` evidence rows across all execution events for that site).

- [ ] **Step 1: Write the failing migration test**

```javascript
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260913090500_project_customer_sites_evidence_count.sql', import.meta.url);

describe('project customer sites evidence count migration', () => {
  it('adds a client-visible evidence count per site without changing the function signature', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /create or replace function public\.read_project_customer_sites\(/);
    assert.match(sql, /evd\.visibility = 'client'/);
    assert.match(sql, /'evidencecount'/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd edge-api && node --test test/projectCustomerSitesEvidenceCountMigration.test.js`
Expected: FAIL — file does not exist.

- [ ] **Step 3: Write the migration**

```sql
-- Additive change only: each customer-facing site row now also carries the
-- count of its client-visible evidence, so the portal can show a photo-count
-- badge before the customer opens a school. Signature is unchanged; this is
-- a body-only replace of the function from
-- 20260910051500_project_geography_filtered_reads.sql.

create or replace function public.read_project_customer_sites(
  p_project_id bigint,
  p_customer_user_id bigint,
  p_query text default '',
  p_stage text default '',
  p_limit integer default 20,
  p_offset bigint default 0
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_query text := left(btrim(coalesce(p_query, '')), 120);
  v_stage text := btrim(coalesce(p_stage, ''));
  v_limit integer := least(50, greatest(1, coalesce(p_limit, 20)));
  v_offset bigint := greatest(0, coalesce(p_offset, 0));
  v_result jsonb;
begin
  if coalesce(p_project_id, 0) <= 0 or coalesce(p_customer_user_id, 0) <= 0
    or v_stage not in ('', 'unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed') then
    raise exception 'INVALID_PROJECT_CUSTOMER_READ_SCOPE' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.project_customer_access access
    where access.project_id = p_project_id
      and access.user_id = p_customer_user_id
      and access.status = 'active'
  ) then
    raise exception 'PROJECT_CUSTOMER_ACCESS_REQUIRED' using errcode = '42501';
  end if;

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
      execution.id as execution_id,
      execution.stage as execution_stage,
      execution.assigned_at,
      execution.delivered_at,
      execution.installed_at,
      execution.inspected_at,
      execution.closed_at,
      execution.updated_at,
      coalesce(evidence_counts.evidence_count, 0) as evidence_count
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
    left join lateral (
      select count(*)::int as evidence_count
      from public.project_execution_events evt
      join public.project_execution_evidence evd
        on evd.event_id = evt.id
       and evd.project_id = evt.project_id
       and evd.visibility = 'client'
      where evt.project_id = site.project_id
        and evt.project_site_id = site.id
    ) evidence_counts on true
    where site.project_id = p_project_id
      and site.site_type = 'school'
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and (
        v_query = ''
        or site.site_code ilike '%' || v_query || '%'
        or site.name ilike '%' || v_query || '%'
        or coalesce(site.education_office, '') ilike '%' || v_query || '%'
        or coalesce(project_city.city_code, '') ilike '%' || v_query || '%'
        or coalesce(operational_city.name_ar, '') ilike '%' || v_query || '%'
        or coalesce(operational_city.name_en, '') ilike '%' || v_query || '%'
      )
  ),
  filtered_sites as materialized (
    select *
    from base_sites
    where v_stage = ''
       or (v_stage = 'unassigned' and (execution_id is null or execution_stage = 'unassigned'))
       or (v_stage <> 'unassigned' and execution_stage = v_stage)
  ),
  stage_counts as (
    select jsonb_build_object(
      'unassigned', count(*) filter (where execution_id is null or execution_stage = 'unassigned'),
      'assigned', count(*) filter (where execution_stage = 'assigned'),
      'delivered', count(*) filter (where execution_stage = 'delivered'),
      'installed', count(*) filter (where execution_stage = 'installed'),
      'correction_required', count(*) filter (where execution_stage = 'correction_required'),
      'inspected', count(*) filter (where execution_stage = 'inspected'),
      'closed', count(*) filter (where execution_stage = 'closed')
    ) as value
    from base_sites
  ),
  paged_sites as (
    select *
    from filtered_sites
    order by school_name asc nulls last, id asc
    limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'rows', page_rows.value,
    'stageCounts', stage_counts.value,
    'page', jsonb_build_object('limit', v_limit, 'offset', v_offset, 'total', (select count(*) from filtered_sites))
  ) into v_result
  from stage_counts
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id,
      'school_code', paged.site_code,
      'school_name', paged.school_name,
      'project_area_id', paged.project_area_id,
      'city', jsonb_build_object('code', coalesce(paged.city_code, ''), 'nameAr', coalesce(paged.city_name_ar, ''), 'nameEn', coalesce(paged.city_name_en, '')),
      'education_office', paged.education_office,
      'evidenceCount', paged.evidence_count,
      'execution', case when paged.execution_id is null then null else jsonb_build_object(
        'stage', paged.execution_stage,
        'assigned_at', paged.assigned_at,
        'delivered_at', paged.delivered_at,
        'installed_at', paged.installed_at,
        'inspected_at', paged.inspected_at,
        'closed_at', paged.closed_at,
        'updated_at', paged.updated_at
      ) end
    ) order by paged.school_name asc nulls last, paged.id asc), '[]'::jsonb) as value
    from paged_sites paged
  ) page_rows;

  return v_result;
end;
$$;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd edge-api && node --test test/projectCustomerSitesEvidenceCountMigration.test.js`
Expected: PASS

- [ ] **Step 5: Apply the migration to the live Supabase project**

Same mechanism as Task 1 Step 5. Confirm with:
```sql
select public.read_project_customer_sites(<a real project id>, <a real customer user id>, '', '', 5, 0);
```
Expected: each row in `rows` includes an `evidenceCount` key.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20260913090500_project_customer_sites_evidence_count.sql edge-api/test/projectCustomerSitesEvidenceCountMigration.test.js
git commit -m "feat(db): surface per-school evidence count in customer sites read"
```

---

### Task 4: Backend — pass `evidenceCount` through to the customer DTO

**Files:**
- Modify: `edge-api/src/services/projectCustomerService.js` (`mapCustomerDashboard`'s site mapping)
- Test: `edge-api/test/projectCustomerService.test.js`

**Interfaces:**
- Consumes: raw site rows already returned by `storeFor(env).getCustomerDashboard(...)`, which (per Task 3) now include `evidenceCount` on each row coming back from `read_project_customer_sites` via the adapter's existing pass-through (the adapter maps `pageData.rows` fields into its own `sites` array — confirm this pass-through in Step 1 below, since the adapter's `sites.map` in `supabaseAdapter.js` may need `evidence_count`/`evidenceCount` added explicitly if it currently only copies a fixed field list).
- Produces: `mapCustomerDashboard(data).sites[].evidenceCount` (integer, non-negative), consumed by `CustomerPortal.jsx` in Task 8.

- [ ] **Step 1: Check whether the adapter already passes the new field through**

Run: `grep -n "school_code: row.school_code" /home/bob/rentit/edge-api/src/db/supabaseAdapter.js`

Look at the `sites` mapping right after that line (inside `getCustomerDashboard`, around line 2661 from the earlier merge). If it explicitly lists fields (`id`, `school_code`, `school_name`, `project_area_id`, `city`, `education_office`, `execution`) rather than spreading `row`, add `evidence_count: Number(row.evidenceCount || 0),` to that object literal. If it already spreads `...row`, no change needed here — just note that in the commit message.

- [ ] **Step 2: Write the failing DTO test**

Add to `edge-api/test/projectCustomerService.test.js` (find the existing test that asserts on `mapCustomerDashboard`'s site shape — extend its input fixture with `evidence_count: 3` and add an assertion):

```javascript
it('includes the per-school evidence count in the customer dashboard DTO', () => {
  const dashboard = mapCustomerDashboard({
    project: { id: 7, name: 'Schools' },
    summary: {},
    areas: [],
    sites: [{ id: 1, school_code: 'A', school_name: 'School A', evidence_count: 3, execution: null }],
    page: { limit: 20, offset: 0, total: 1 },
  });
  assert.equal(dashboard.sites[0].evidenceCount, 3);
});
```

(Add the necessary `import { mapCustomerDashboard } from '../src/services/projectCustomerService.js';` at the top of the test file if it isn't already imported directly — check first; the file may already import it for other DTO-shape tests.)

- [ ] **Step 3: Run test to verify it fails**

Run: `cd edge-api && node --test test/projectCustomerService.test.js`
Expected: FAIL — `dashboard.sites[0].evidenceCount` is `undefined`.

- [ ] **Step 4: Add the field to the DTO mapper**

In `edge-api/src/services/projectCustomerService.js`, in `mapCustomerDashboard`'s `sites: (data.sites || []).map((site) => ({...}))` block, add:

```javascript
      evidenceCount: Math.max(0, Number(site.evidence_count ?? site.evidenceCount ?? 0)),
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd edge-api && node --test test/projectCustomerService.test.js`
Expected: PASS

- [ ] **Step 6: Run the full backend suite**

Run: `cd edge-api && node --test test/*.test.js`
Expected: all pass, no regressions.

- [ ] **Step 7: Commit**

```bash
git add edge-api/src/db/supabaseAdapter.js edge-api/src/services/projectCustomerService.js edge-api/test/projectCustomerService.test.js
git commit -m "feat(customer): surface evidence count in the dashboard DTO"
```

---

### Task 5: Frontend API layer — visibility PATCH + upload progress plumbing

**Files:**
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/services/api.js`
- Modify: `frontend/src/repositories/coreRepository.js`
- Test: `frontend/src/services/projectsApi.test.js`
- Test: `frontend/src/repositories/coreRepository.test.js`

**Interfaces:**
- Produces: `projectsApi.setEvidenceVisibility(projectId, evidenceId, visibility)` → `PATCH /projects/:id/execution/evidence/:evidenceId/visibility` with body `{ visibility }`; `coreRepository.projects.setEvidenceVisibility(projectId, evidenceId, visibility)` returning `getPayloadData(...)` (i.e. `{ id, visibility }`). `executeAction`/`transitionExecutionSite` gain an optional third argument `{ onUploadProgress } = {}` forwarded into the axios request config as `onUploadProgress`.

- [ ] **Step 1: Write the failing API-layer tests**

Add to `frontend/src/services/projectsApi.test.js` (follow the existing pattern used for `getCustomerProjectActivity` in that file):

```javascript
it('patches evidence visibility by project and evidence id', async () => {
  await api.setEvidenceVisibility(7, 88, 'client');
  expect(mockClient.patch).toHaveBeenCalledWith('/projects/7/execution/evidence/88/visibility', { visibility: 'client' });
});

it('forwards an onUploadProgress callback into the execute-action request config', async () => {
  const onUploadProgress = jest.fn();
  await api.executeAction(7, { siteId: 1, expectedVersion: 1, action: 'record_installation', evidence: [] }, { onUploadProgress });
  const [, , config] = mockClient.post.mock.calls[mockClient.post.mock.calls.length - 1];
  expect(config.onUploadProgress).toBe(onUploadProgress);
});
```

(Check the top of `projectsApi.test.js` for how `mockClient` is constructed — it should already have `patch`/`post` as `jest.fn()`s returning a resolved promise, matching the existing `get`/`post` mocks used by neighboring tests. If `patch` isn't in the mock client yet, add `patch: jest.fn().mockResolvedValue({ data: {} }),` alongside the existing mocked methods.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="projectsApi" --watchAll=false`
Expected: FAIL — `api.setEvidenceVisibility is not a function`; second test fails because `executeAction` doesn't accept/forward a third argument yet.

- [ ] **Step 3: Add the API methods**

In `frontend/src/services/projectsApi.js`, add near `getCustomerProjectSchool`:

```javascript
    setEvidenceVisibility: (projectId, evidenceId, visibility) =>
      apiClient.patch(`${projectPath(projectId)}/execution/evidence/${encodeURIComponent(String(evidenceId))}/visibility`, { visibility }),
```

Modify `executeAction` and `transitionExecutionSite` to accept and forward upload progress:

```javascript
    executeAction: (projectId, payload = {}, { onUploadProgress } = {}) => {
      const body = new FormData();
      for (const field of ['siteId', 'expectedVersion', 'action', 'publicNote', 'internalNote', 'reason', 'visibility', 'targetStage', 'allowIncompleteClosure']) {
        if (payload[field] !== undefined && payload[field] !== null) body.append(field, String(payload[field]));
      }
      body.append('quantities', JSON.stringify(Array.isArray(payload.quantities) ? payload.quantities : []));
      for (const file of payload.evidence || []) body.append('evidence', file);
      return apiClient.post(`${projectPath(projectId)}/execution/actions`, body, {
        headers: {
          'Content-Type': undefined,
          'Idempotency-Key': payload.idempotencyKey,
        },
        onUploadProgress,
      });
    },
    transitionExecutionSite: (projectId, payload = {}, { onUploadProgress } = {}) => {
      const body = new FormData();
      for (const field of ['siteId', 'expectedVersion', 'nextStage', 'publicNote', 'internalNote', 'visibility', 'evidenceKind']) {
        if (payload[field] !== undefined && payload[field] !== null) body.append(field, String(payload[field]));
      }
      for (const file of payload.evidence || []) body.append('evidence', file);
      return apiClient.post(`${projectPath(projectId)}/execution/transition`, body, {
        headers: { 'Content-Type': undefined },
        onUploadProgress,
      });
    },
```

(These are edits to two existing functions — keep every other line in each function identical; only the signature and the `onUploadProgress` addition to the config object change.)

- [ ] **Step 4: Wire `api.js` and `coreRepository.js`**

In `frontend/src/services/api.js`, add near the existing `executeAction`/`getCustomerProjectSchool` lines:

```javascript
  setEvidenceVisibility: (projectId, evidenceId, visibility) => remoteProjectsService.setEvidenceVisibility(projectId, evidenceId, visibility),
```

And change the existing `executeAction` line to forward the options argument:

```javascript
  executeAction: (projectId, payload, options) => remoteProjectsService.executeAction(projectId, payload, options),
```

In `frontend/src/repositories/coreRepository.js`, add near `executeAction`:

```javascript
    async setEvidenceVisibility(projectId, evidenceId, visibility) {
      return getPayloadData(await projectsService.setEvidenceVisibility(projectId, evidenceId, visibility));
    },
```

And change `executeAction` to accept and forward options:

```javascript
    async executeAction(projectId, payload, options) {
      return getPayloadData(await projectsService.executeAction(projectId, payload, options));
    },
```

- [ ] **Step 5: Write the failing coreRepository test**

Add to `frontend/src/repositories/coreRepository.test.js` (follow the file's existing mock-`projectsService` pattern):

```javascript
it('unwraps the payload from setEvidenceVisibility', async () => {
  projectsService.setEvidenceVisibility.mockResolvedValue({ data: { id: 88, visibility: 'client' } });
  const result = await coreRepository.projects.setEvidenceVisibility(7, 88, 'client');
  expect(result).toEqual({ id: 88, visibility: 'client' });
  expect(projectsService.setEvidenceVisibility).toHaveBeenCalledWith(7, 88, 'client');
});
```

(Add `setEvidenceVisibility: jest.fn()` to the mocked `projectsService` object at the top of the test file, alongside the other mocked methods.)

- [ ] **Step 6: Run all four tests to verify they pass**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="projectsApi|coreRepository" --watchAll=false`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add frontend/src/services/projectsApi.js frontend/src/services/api.js frontend/src/repositories/coreRepository.js frontend/src/services/projectsApi.test.js frontend/src/repositories/coreRepository.test.js
git commit -m "feat(api): add evidence visibility patch and upload progress plumbing"
```

---

### Task 6: `EvidenceGallery` component

**Files:**
- Create: `frontend/src/components/EvidenceGallery.jsx`
- Create: `frontend/src/components/EvidenceGallery.css`
- Test: `frontend/src/components/EvidenceGallery.test.jsx`

**Interfaces:**
- Consumes: nothing from earlier tasks except that its `onChangeVisibility` prop, when provided, is expected to be called as `onChangeVisibility(evidenceId: number, nextVisibility: 'internal' | 'client')` — the caller (Task 9) is responsible for actually invoking `coreRepository.projects.setEvidenceVisibility`.
- Produces: `export default function EvidenceGallery({ items, lang = 'en', onChangeVisibility })`. `items` shape: `Array<{ id: number, fileName: string, contentType: string, url: string, visibility?: 'internal' | 'client' }>`.

- [ ] **Step 1: Write the failing component test**

```jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import EvidenceGallery from './EvidenceGallery';

global.IS_REACT_ACT_ENVIRONMENT = true;

const items = [
  { id: 1, fileName: 'before.jpg', contentType: 'image/jpeg', url: '/evidence/1' },
  { id: 2, fileName: 'after.png', contentType: 'image/png', url: '/evidence/2' },
  { id: 3, fileName: 'report.pdf', contentType: 'application/pdf', url: '/evidence/3' },
];

function render(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  return { container, root };
}

it('renders images as clickable thumbnails and PDFs as a separate document card', async () => {
  const { container, root } = render();
  await act(async () => { root.render(<EvidenceGallery items={items} lang="en" />); });
  expect(container.querySelectorAll('.evidence-gallery-grid img')).toHaveLength(2);
  expect(container.textContent).toContain('report.pdf');
  expect(container.querySelector('a[href="/evidence/3"]')).toBeTruthy();
  await act(async () => root.unmount());
  container.remove();
});

it('opens a lightbox on thumbnail click and navigates between images', async () => {
  const { container, root } = render();
  await act(async () => { root.render(<EvidenceGallery items={items} lang="en" />); });
  const [firstThumb] = container.querySelectorAll('.evidence-gallery-grid button');
  await act(async () => { firstThumb.click(); });
  expect(container.querySelector('.evidence-gallery-lightbox')).toBeTruthy();
  expect(container.querySelector('.evidence-gallery-lightbox img').src).toContain('/evidence/1');
  const nextButton = container.querySelector('.evidence-gallery-lightbox [aria-label="Next"]');
  await act(async () => { nextButton.click(); });
  expect(container.querySelector('.evidence-gallery-lightbox img').src).toContain('/evidence/2');
  const closeButton = container.querySelector('.evidence-gallery-lightbox [aria-label="Close"]');
  await act(async () => { closeButton.click(); });
  expect(container.querySelector('.evidence-gallery-lightbox')).toBeFalsy();
  await act(async () => root.unmount());
  container.remove();
});

it('shows a visibility toggle only when onChangeVisibility is provided', async () => {
  const onChangeVisibility = jest.fn();
  const { container, root } = render();
  await act(async () => {
    root.render(<EvidenceGallery items={[{ ...items[0], visibility: 'internal' }]} lang="en" onChangeVisibility={onChangeVisibility} />);
  });
  const toggle = container.querySelector('[data-testid="evidence-visibility-toggle-1"]');
  expect(toggle).toBeTruthy();
  await act(async () => { toggle.click(); });
  expect(onChangeVisibility).toHaveBeenCalledWith(1, 'client');
  await act(async () => root.unmount());
  container.remove();

  const { container: containerWithout, root: rootWithout } = render();
  await act(async () => { rootWithout.render(<EvidenceGallery items={items} lang="en" />); });
  expect(containerWithout.querySelector('[data-testid^="evidence-visibility-toggle-"]')).toBeFalsy();
  await act(async () => rootWithout.unmount());
  containerWithout.remove();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="EvidenceGallery" --watchAll=false`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the component**

```jsx
import React, { useState } from 'react';
import { FiChevronLeft, FiChevronRight, FiEye, FiEyeOff, FiFileText, FiX } from 'react-icons/fi';
import './EvidenceGallery.css';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const copy = {
  en: { close: 'Close', next: 'Next', previous: 'Previous', internal: 'Internal', client: 'Visible to customer', broken: 'Could not load image' },
  ar: { close: 'إغلاق', next: 'التالي', previous: 'السابق', internal: 'داخلي', client: 'مرئي للعميل', broken: 'تعذر تحميل الصورة' },
};

export default function EvidenceGallery({ items = [], lang = 'en', onChangeVisibility }) {
  const ui = copy[lang] || copy.en;
  const [lightboxIndex, setLightboxIndex] = useState(-1);
  const [brokenIds, setBrokenIds] = useState(() => new Set());

  const images = items.filter((item) => IMAGE_TYPES.has(item.contentType));
  const documents = items.filter((item) => !IMAGE_TYPES.has(item.contentType));

  const openAt = (index) => setLightboxIndex(index);
  const close = () => setLightboxIndex(-1);
  const step = (delta) => setLightboxIndex((current) => (current + delta + images.length) % images.length);

  const onKeyDown = (event) => {
    if (event.key === 'Escape') close();
    if (event.key === 'ArrowRight') step(lang === 'ar' ? -1 : 1);
    if (event.key === 'ArrowLeft') step(lang === 'ar' ? 1 : -1);
  };

  return (
    <div className="evidence-gallery">
      {images.length ? (
        <div className="evidence-gallery-grid">
          {images.map((item, index) => (
            <div className="evidence-gallery-tile" key={item.id}>
              <button type="button" onClick={() => openAt(index)} aria-label={item.fileName}>
                {brokenIds.has(item.id) ? (
                  <span className="evidence-gallery-broken">{ui.broken}</span>
                ) : (
                  <img src={item.url} alt={item.fileName} loading="lazy" onError={() => setBrokenIds((current) => new Set(current).add(item.id))} />
                )}
              </button>
              {onChangeVisibility ? (
                <button
                  type="button"
                  className="evidence-gallery-visibility-toggle"
                  data-testid={`evidence-visibility-toggle-${item.id}`}
                  onClick={() => onChangeVisibility(item.id, item.visibility === 'client' ? 'internal' : 'client')}
                >
                  {item.visibility === 'client' ? <FiEye /> : <FiEyeOff />} {item.visibility === 'client' ? ui.client : ui.internal}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {documents.length ? (
        <div className="evidence-gallery-documents">
          {documents.map((item) => (
            <a className="evidence-gallery-document" href={item.url} key={item.id} rel="noreferrer" target="_blank">
              <FiFileText /> {item.fileName}
            </a>
          ))}
        </div>
      ) : null}
      {lightboxIndex >= 0 ? (
        <div className="evidence-gallery-lightbox" role="dialog" aria-modal="true" tabIndex={-1} onKeyDown={onKeyDown} ref={(node) => node?.focus()}>
          <button type="button" aria-label={ui.close} className="evidence-gallery-lightbox-close" onClick={close}><FiX /></button>
          {images.length > 1 ? <button type="button" aria-label={ui.previous} onClick={() => step(-1)}><FiChevronLeft /></button> : null}
          <img src={images[lightboxIndex].url} alt={images[lightboxIndex].fileName} />
          {images.length > 1 ? <button type="button" aria-label={ui.next} onClick={() => step(1)}><FiChevronRight /></button> : null}
        </div>
      ) : null}
    </div>
  );
}
```

```css
.evidence-gallery-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 10px; }
.evidence-gallery-tile { position: relative; }
.evidence-gallery-tile > button:first-child { display: block; width: 100%; aspect-ratio: 1; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; padding: 0; background: var(--bg); }
.evidence-gallery-tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
.evidence-gallery-broken { display: flex; align-items: center; justify-content: center; height: 100%; font-size: .75rem; color: var(--muted); padding: 6px; text-align: center; }
.evidence-gallery-visibility-toggle { position: absolute; bottom: 6px; inset-inline-start: 6px; inset-inline-end: 6px; display: inline-flex; align-items: center; gap: 4px; font-size: .72rem; padding: 4px 8px; border-radius: 999px; border: none; background: rgba(0, 0, 0, .55); color: #fff; }
.evidence-gallery-documents { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px; }
.evidence-gallery-document { display: inline-flex; align-items: center; gap: 6px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 10px; color: var(--ink); }
.evidence-gallery-lightbox { position: fixed; inset: 0; background: rgba(0, 0, 0, .85); display: flex; align-items: center; justify-content: center; gap: 16px; z-index: 1000; }
.evidence-gallery-lightbox img { max-width: min(90vw, 900px); max-height: 85vh; object-fit: contain; }
.evidence-gallery-lightbox button { background: rgba(255, 255, 255, .12); border: none; color: #fff; border-radius: 999px; width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; }
.evidence-gallery-lightbox-close { position: absolute; top: 16px; inset-inline-end: 16px; }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="EvidenceGallery" --watchAll=false`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/EvidenceGallery.jsx frontend/src/components/EvidenceGallery.css frontend/src/components/EvidenceGallery.test.jsx
git commit -m "feat(components): add EvidenceGallery with lightbox and visibility toggle"
```

---

### Task 7: `EvidenceUploadPreview` component

**Files:**
- Create: `frontend/src/components/EvidenceUploadPreview.jsx`
- Create: `frontend/src/components/EvidenceUploadPreview.css`
- Test: `frontend/src/components/EvidenceUploadPreview.test.jsx`

**Interfaces:**
- Produces: `export default function EvidenceUploadPreview({ files, lang = 'en', onRemove, uploadProgress })`. `files: File[]`; `onRemove(index: number)` removes one pending file; `uploadProgress: number | null` (0-100, or `null`/`undefined` when not currently uploading) renders a progress bar when present.

- [ ] **Step 1: Write the failing component test**

```jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import EvidenceUploadPreview from './EvidenceUploadPreview';

global.IS_REACT_ACT_ENVIRONMENT = true;

function makeFile(name, type) {
  return new File(['x'], name, { type });
}

it('renders one preview tile per pending file and calls onRemove with its index', async () => {
  const onRemove = jest.fn();
  const files = [makeFile('a.jpg', 'image/jpeg'), makeFile('b.pdf', 'application/pdf')];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<EvidenceUploadPreview files={files} lang="en" onRemove={onRemove} />); });
  expect(container.querySelectorAll('.evidence-upload-preview-tile')).toHaveLength(2);
  expect(container.textContent).toContain('b.pdf');
  const [, removeSecond] = container.querySelectorAll('.evidence-upload-preview-remove');
  await act(async () => { removeSecond.click(); });
  expect(onRemove).toHaveBeenCalledWith(1);
  await act(async () => root.unmount());
  container.remove();
});

it('shows a progress bar only while uploadProgress is a number', async () => {
  const files = [makeFile('a.jpg', 'image/jpeg')];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<EvidenceUploadPreview files={files} lang="en" onRemove={() => {}} uploadProgress={null} />); });
  expect(container.querySelector('progress')).toBeFalsy();
  await act(async () => { root.render(<EvidenceUploadPreview files={files} lang="en" onRemove={() => {}} uploadProgress={42} />); });
  expect(container.querySelector('progress').value).toBe(42);
  await act(async () => root.unmount());
  container.remove();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="EvidenceUploadPreview" --watchAll=false`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the component**

```jsx
import React, { useEffect, useState } from 'react';
import { FiFileText, FiX } from 'react-icons/fi';
import './EvidenceUploadPreview.css';

const copy = {
  en: { remove: 'Remove', uploading: 'Uploading...' },
  ar: { remove: 'إزالة', uploading: 'جارٍ الرفع...' },
};

function useObjectUrl(file) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!file || !file.type?.startsWith('image/')) { setUrl(''); return undefined; }
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return url;
}

function PreviewTile({ file, index, lang, onRemove }) {
  const ui = copy[lang] || copy.en;
  const url = useObjectUrl(file);
  return (
    <div className="evidence-upload-preview-tile">
      {url ? <img src={url} alt={file.name} /> : <span className="evidence-upload-preview-doc"><FiFileText /> {file.name}</span>}
      <button type="button" className="evidence-upload-preview-remove" aria-label={`${ui.remove}: ${file.name}`} onClick={() => onRemove(index)}><FiX /></button>
    </div>
  );
}

export default function EvidenceUploadPreview({ files = [], lang = 'en', onRemove, uploadProgress }) {
  const ui = copy[lang] || copy.en;
  if (!files.length) return null;
  return (
    <div className="evidence-upload-preview">
      <div className="evidence-upload-preview-grid">
        {files.map((file, index) => (
          <PreviewTile file={file} index={index} key={`${file.name}-${index}`} lang={lang} onRemove={onRemove} />
        ))}
      </div>
      {typeof uploadProgress === 'number' ? (
        <div className="evidence-upload-preview-progress">
          <progress max="100" value={uploadProgress} />
          <span>{ui.uploading} {uploadProgress}%</span>
        </div>
      ) : null}
    </div>
  );
}
```

```css
.evidence-upload-preview-grid { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.evidence-upload-preview-tile { position: relative; width: 72px; height: 72px; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--bg); }
.evidence-upload-preview-tile img { width: 100%; height: 100%; object-fit: cover; }
.evidence-upload-preview-doc { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; font-size: .65rem; padding: 4px; text-align: center; word-break: break-word; }
.evidence-upload-preview-remove { position: absolute; top: 2px; inset-inline-end: 2px; width: 20px; height: 20px; border-radius: 999px; border: none; background: rgba(0, 0, 0, .6); color: #fff; display: inline-flex; align-items: center; justify-content: center; padding: 0; }
.evidence-upload-preview-progress { margin-top: 8px; display: flex; align-items: center; gap: 8px; }
.evidence-upload-preview-progress progress { flex: 1; height: 10px; }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="EvidenceUploadPreview" --watchAll=false`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/EvidenceUploadPreview.jsx frontend/src/components/EvidenceUploadPreview.css frontend/src/components/EvidenceUploadPreview.test.jsx
git commit -m "feat(components): add EvidenceUploadPreview with thumbnails and progress"
```

---

### Task 8: Wire `EvidenceGallery` into the customer portal + photo-count badge

**Files:**
- Modify: `frontend/src/pages/CustomerPortal.jsx`
- Test: `frontend/src/pages/CustomerPortal.test.jsx`

**Interfaces:**
- Consumes: `EvidenceGallery` from Task 6 (`import EvidenceGallery from '../components/EvidenceGallery';`); `site.evidenceCount` from the sites list (Task 3+4); `siteDetail.evidence` array already fetched by `getCustomerProjectSchool` (existing, unchanged shape: `{ id, fileName, contentType, eventId, createdAt }` — no `url` field yet, must be derived at the call site).

- [ ] **Step 1: Write the failing tests**

Add to `frontend/src/pages/CustomerPortal.test.jsx`, extending the existing `getCustomerProjectSchool` fixture in the "opens a school detail view..." test (find the mock's `evidence: [{ id: 4, fileName: 'install.jpg', eventId: 90 }]` and add a `contentType`):

```javascript
// change the existing evidence fixture entry to:
evidence: [{ id: 4, fileName: 'install.jpg', contentType: 'image/jpeg', eventId: 90 }],
```

Add a new assertion in that same test, right after the existing `expect(container.textContent).toContain('install.jpg');` line:

```javascript
expect(container.querySelector('.evidence-gallery-grid img')).toBeTruthy();
```

Add a new test for the photo-count badge:

```javascript
it('shows a photo-count badge on a school card when the site has client-visible evidence', async () => {
  coreRepository.projects.listCustomerProjects.mockResolvedValue([{ id: 7, name: 'School AC 2026', project_code: 'SCH-26', status: 'active' }]);
  coreRepository.projects.getCustomerProject.mockResolvedValue({
    project: { id: 7, name: 'School AC 2026' },
    summary: { total: 1, closed: 0, completionPercentage: 0 },
    sites: [{ id: 1, school_code: 'SC-1', school_name: 'School 101', evidenceCount: 3, execution: { stage: 'installed' } }],
    page: { limit: 20, offset: 0, total: 1 },
  });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<CustomerPortal />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => {
    [...container.querySelectorAll('button')].find((item) => item.textContent.includes('School AC 2026')).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const schoolCard = [...container.querySelectorAll('.customer-school-card')].find((item) => item.textContent.includes('School 101'));
  expect(schoolCard.textContent).toContain('3');
  await act(async () => root.unmount()); container.remove();
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="CustomerPortal" --watchAll=false`
Expected: FAIL — gallery grid doesn't exist yet; badge assertion finds no count text.

- [ ] **Step 3: Wire the gallery into the school detail view**

In `frontend/src/pages/CustomerPortal.jsx`, add the import:

```javascript
import EvidenceGallery from '../components/EvidenceGallery';
```

Find the existing evidence section inside the `selectedSite` detail block (the `<section className="customer-portal-card"><h2>{ui.evidence}</h2>...` block containing the `.map((item) => <a ...>)` link list) and replace its inner rendering with:

```jsx
{evidence.length ? (
  <section className="customer-portal-card"><h2>{ui.evidence}</h2>
    <EvidenceGallery
      lang={lang}
      items={evidence.map((item) => ({
        id: item.id,
        fileName: item.fileName,
        contentType: item.contentType,
        url: `/api/customer/projects/${selected.project.id}/evidence?evidenceId=${item.id}`,
      }))}
    />
  </section>
) : null}
```

(Keep the surrounding `evidence.length ? ... : null` guard exactly as it already exists — only the inner markup changes from the link-list to `EvidenceGallery`.)

- [ ] **Step 4: Add the photo-count badge to school cards**

In the school list rendering (`.customer-school-card` button, inside the `visibleSites.map((site) => ...)` block), add a badge span right after the existing stage badge:

```jsx
{Number(site.evidenceCount) > 0 ? <span className="customer-photo-count-badge">📷 {number(site.evidenceCount, lang)}</span> : null}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="CustomerPortal" --watchAll=false`
Expected: PASS

- [ ] **Step 6: Add a small style for the badge**

In `frontend/src/styles/customer-portal.css`, add:

```css
.customer-photo-count-badge { font-size: .78rem; color: var(--muted); display: inline-flex; align-items: center; gap: 4px; }
```

- [ ] **Step 7: Run the full frontend suite**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false`
Expected: all pass, no regressions.

- [ ] **Step 8: Commit**

```bash
git add frontend/src/pages/CustomerPortal.jsx frontend/src/pages/CustomerPortal.test.jsx frontend/src/styles/customer-portal.css
git commit -m "feat(customer): render evidence as an in-page gallery with a photo-count badge"
```

---

### Task 9: Wire `EvidenceGallery` + visibility toggle into the staff school page

**Files:**
- Modify: `frontend/src/pages/ProjectSchoolPage.jsx`
- Test: `frontend/src/pages/ProjectSchoolPage.test.jsx`

**Interfaces:**
- Consumes: `EvidenceGallery` (Task 6); `coreRepository.projects.setEvidenceVisibility(projectId, evidenceId, visibility)` (Task 5).
- Produces: a `handleVisibilityChange(evidenceId, nextVisibility)` closure passed as `onChangeVisibility` to `EvidenceGallery`, which calls the repository method and then reloads via the page's existing `load()` function so the UI reflects the server's actual state. On failure it sets a page-level error string instead of throwing, so the toggle's last-known-good state stays visible and the action can be retried (the spec's "no silent failures, leave item in last-known-good state, allow retry" requirement).

- [ ] **Step 1: Write the failing tests**

Add to `frontend/src/pages/ProjectSchoolPage.test.jsx` (check the existing mock of `coreRepository.projects` at the top of the file and add `setEvidenceVisibility: jest.fn()` alongside `getExecution`):

```javascript
it('changes an evidence file visibility and reloads the execution record', async () => {
  coreRepository.projects.setEvidenceVisibility.mockResolvedValue({ id: 501, visibility: 'client' });
  // ... render the page with a fixture event that has project_execution_evidence: [{ id: 501, file_name: 'x.jpg', content_type: 'image/jpeg', visibility: 'internal' }]
  // (reuse this file's existing render/fixture setup for `data`/`events` — follow the pattern already used by the neighboring history-section test in this file)
  const toggle = container.querySelector('[data-testid="evidence-visibility-toggle-501"]');
  await act(async () => { toggle.click(); });
  expect(coreRepository.projects.setEvidenceVisibility).toHaveBeenCalledWith(projectIdUsedInFixture, 501, 'client');
  expect(coreRepository.projects.getExecution).toHaveBeenCalledTimes(2); // initial load + reload after the change
});

it('surfaces an inline error and leaves the toggle retryable when the visibility change fails', async () => {
  coreRepository.projects.setEvidenceVisibility.mockRejectedValueOnce(new Error('network down'));
  // ... render the page with the same fixture as above
  const toggle = container.querySelector('[data-testid="evidence-visibility-toggle-501"]');
  await act(async () => { toggle.click(); });
  expect(container.textContent).toContain(ui.failed); // reuse this page's existing generic failure copy key
  expect(coreRepository.projects.getExecution).toHaveBeenCalledTimes(1); // no reload happened after the failed call
  coreRepository.projects.setEvidenceVisibility.mockResolvedValue({ id: 501, visibility: 'client' });
  await act(async () => { toggle.click(); }); // retry succeeds
  expect(coreRepository.projects.getExecution).toHaveBeenCalledTimes(2);
});
```

Note for the implementer: this file already has an established fixture/render helper for `data.events[].project_execution_evidence` (used by the current link-list test) — extend that exact fixture with a `visibility: 'internal'` field on one evidence item rather than inventing a new fixture shape, and read the project id, expected call arguments, and the page's existing generic-failure copy key (check the top of the file for its `ui.failed`-equivalent) from that existing fixture/copy object rather than the placeholder names above.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="ProjectSchoolPage" --watchAll=false`
Expected: FAIL — no such toggle exists yet.

- [ ] **Step 3: Wire the gallery per event**

In `frontend/src/pages/ProjectSchoolPage.jsx`, add the import:

```javascript
import EvidenceGallery from '../components/EvidenceGallery';
```

Add state and a handler inside the component function (near where `error`/`load` are already defined):

```javascript
  const [visibilityError, setVisibilityError] = useState('');

  const handleVisibilityChange = async (evidenceId, nextVisibility) => {
    setVisibilityError('');
    try {
      await coreRepository.projects.setEvidenceVisibility(projectId, evidenceId, nextVisibility);
      await load();
    } catch {
      setVisibilityError(ui.failed);
    }
  };
```

Render `visibilityError` near the top of the page's markup, right after the existing `{error ? <p role="alert">{error}</p> : null}`-style block (reuse the same alert styling already used there):

```jsx
{visibilityError ? <p className="project-form-error" role="alert">{visibilityError}</p> : null}
```

Replace the existing per-event evidence rendering — the block that currently does
`{(event.project_execution_evidence || []).length ? (event.project_execution_evidence || []).map((item) => <a href={...}>{item.file_name}</a>) : <span>{ui.noEvidence}</span>}`
— with:

```jsx
{(event.project_execution_evidence || []).length ? (
  <EvidenceGallery
    lang={lang}
    items={(event.project_execution_evidence || []).map((item) => ({
      id: item.id,
      fileName: item.file_name,
      contentType: item.content_type,
      visibility: item.visibility,
      url: `/api/projects/${projectId}/execution/evidence?evidenceId=${item.id}`,
    }))}
    onChangeVisibility={handleVisibilityChange}
  />
) : <span>{ui.noEvidence}</span>}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="ProjectSchoolPage" --watchAll=false`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/ProjectSchoolPage.jsx frontend/src/pages/ProjectSchoolPage.test.jsx
git commit -m "feat(execution): let staff correct evidence visibility from the school page"
```

---

### Task 10: Upload preview + progress in `ProjectActionDialog`

**Files:**
- Modify: `frontend/src/pages/ProjectInspectionPanel.jsx`
- Test: `frontend/src/pages/ProjectInspectionPanel.test.jsx`

**Interfaces:**
- Consumes: `EvidenceUploadPreview` (Task 7); `coreRepository.projects.executeAction(projectId, payload, { onUploadProgress })` (Task 5, third argument now supported).

- [ ] **Step 1: Write the failing test**

Add to `frontend/src/pages/ProjectInspectionPanel.test.jsx` (find the existing test that submits `ProjectActionDialog` and asserts on `coreRepository.projects.executeAction`'s call):

```javascript
it('shows thumbnail previews for selected evidence files before submitting', async () => {
  // render ProjectActionDialog per this file's existing setup, then:
  const fileInput = container.querySelector('.project-execution-file input[type="file"]');
  const file = new File(['x'], 'proof.jpg', { type: 'image/jpeg' });
  Object.defineProperty(fileInput, 'files', { value: [file] });
  await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(container.querySelectorAll('.evidence-upload-preview-tile')).toHaveLength(1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="ProjectInspectionPanel" --watchAll=false`
Expected: FAIL — no preview tiles rendered.

- [ ] **Step 3: Add the preview**

In `frontend/src/pages/ProjectInspectionPanel.jsx`, add the import:

```javascript
import EvidenceUploadPreview from '../components/EvidenceUploadPreview';
```

Add state for progress next to the existing `evidence` state:

```javascript
  const [uploadProgress, setUploadProgress] = useState(null);
```

Add the preview and a per-file remove handler right after the existing evidence `<label className="project-execution-file">...</label>` line:

```jsx
<EvidenceUploadPreview
  files={evidence}
  lang={lang}
  uploadProgress={uploadProgress}
  onRemove={(index) => setEvidence((current) => current.filter((_, itemIndex) => itemIndex !== index))}
/>
```

Update `submit` to pass an `onUploadProgress` callback and reset progress on completion/failure:

```javascript
      await coreRepository.projects.executeAction(projectId, {
        siteId: Number(site.id), expectedVersion: Number(site.execution?.version), action,
        quantities: actionQuantities(site, action), reason: trimmedReason, internalNote, publicNote,
        targetStage: action === 'admin_override' ? targetStage : undefined,
        allowIncompleteClosure: action === 'admin_override' ? allowIncompleteClosure : undefined,
        visibility, evidence, idempotencyKey: newIdempotencyKey(),
      }, {
        onUploadProgress: (event) => {
          if (event.total) setUploadProgress(Math.round((event.loaded / event.total) * 100));
        },
      });
```

And in the `finally { setBusy(false); }` block, also reset: `finally { setBusy(false); setUploadProgress(null); }`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="ProjectInspectionPanel" --watchAll=false`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/ProjectInspectionPanel.jsx frontend/src/pages/ProjectInspectionPanel.test.jsx
git commit -m "feat(inspection): show evidence thumbnails and upload progress"
```

---

### Task 11: Upload preview + progress in the technician evidence input

**Files:**
- Modify: `frontend/src/pages/TechnicianProjectTasks.jsx`
- Test: `frontend/src/pages/TechnicianProjectTasks.test.jsx`

**Interfaces:**
- Consumes: `EvidenceUploadPreview` (Task 7); `coreRepository.projects.executeAction(projectId, payload, { onUploadProgress })` (Task 5).

- [ ] **Step 1: Write the failing test**

Mirror Task 10 Step 1 exactly, but target `frontend/src/pages/TechnicianProjectTasks.jsx`'s file input (the one selected via the `evidence` label found in that file, `accept="image/jpeg,image/png,image/webp,application/pdf"`).

```javascript
it('shows thumbnail previews for selected evidence files before submitting a field action', async () => {
  // render this page's field-action form per its existing test setup, then:
  const fileInput = container.querySelector('input[type="file"]');
  const file = new File(['x'], 'proof.jpg', { type: 'image/jpeg' });
  Object.defineProperty(fileInput, 'files', { value: [file] });
  await act(async () => { fileInput.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(container.querySelectorAll('.evidence-upload-preview-tile')).toHaveLength(1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="TechnicianProjectTasks" --watchAll=false`
Expected: FAIL

- [ ] **Step 3: Add the preview**

Same pattern as Task 10 Step 3: import `EvidenceUploadPreview`, add `uploadProgress` state, render `<EvidenceUploadPreview files={evidence} lang={lang} uploadProgress={uploadProgress} onRemove={...} />` right after the existing file input, and thread `onUploadProgress` through this file's `executeAction` call (find the call inside this file's submit handler — it already passes `quantities: actionQuantities(task, action), evidence, idempotencyKey: newIdempotencyKey()` per the earlier grep — add the same third-argument object used in Task 10).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --testPathPattern="TechnicianProjectTasks" --watchAll=false`
Expected: PASS

- [ ] **Step 5: Run the full frontend suite one more time**

Run: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false`
Expected: all suites pass.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/pages/TechnicianProjectTasks.jsx frontend/src/pages/TechnicianProjectTasks.test.jsx
git commit -m "feat(technician): show evidence thumbnails and upload progress on field actions"
```

---

## Final Verification

- [ ] Run the full backend suite: `cd edge-api && node --test test/*.test.js` — all pass.
- [ ] Run the full frontend suite: `cd frontend && CI=true node_modules/.bin/react-scripts test --watchAll=false` — all pass.
- [ ] Confirm both new migrations were applied to the live Supabase project (Task 1 Step 5, Task 3 Step 5).
- [ ] Manually smoke-test in a browser: upload evidence as a manager with the customer-visible checkbox on, confirm the thumbnail preview and progress appear; open the school page and toggle an evidence item's visibility off, confirm the customer portal (as that customer) no longer shows it and the photo-count badge decrements; open a school with images as a customer and confirm the in-page lightbox works (arrow keys, close, next/previous) instead of downloading a file.
