# Project School Registry and Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a project-scoped school registry with safe Excel preview, reconciliation, and atomic commit while preserving operational tracking across refreshed source files.

**Architecture:** The Worker parses and validates the workbook, then persists a normalized preview through a service-role-only RPC. A second RPC atomically upserts one `project_sites` row per school, replaces that school's equipment targets, marks absent schools as `missing_from_latest`, advances the source revision, and records the audit event. React uses only the Worker API and exposes preview, reconciliation, import history, and a paginated registry inside the existing project workspace.

**Tech Stack:** Cloudflare Worker ES modules, `read-excel-file`, Supabase Postgres/RLS/RPC, React 18, Jest, Node test runner, Playwright.

## Global Constraints

- Production Supabase ref `ebpdlfweiojtqwrragzc` must not be read or mutated.
- Staging Supabase ref is `dfxmvsydcjabmlkzmsru`; verify `supabase/.temp/project-ref` before every remote database command.
- Only `admin` and `operations_manager` may use these endpoints.
- React never receives a Supabase secret and never writes directly to Supabase.
- A source row represents one unique school and carries both `window_units` and `split_units`.
- Refresh imports never delete a school or overwrite future operational status/tracking fields.
- Preview maximums are 5 MiB and 5,000 non-empty data rows; `.xlsx` is the accepted format.
- Import preview expires after 24 hours and its token is an opaque import UUID.
- Exposed tables enable RLS, revoke `anon`/`authenticated`, and grant only the narrow service-role access required by the Worker.
- No service-order table or route is changed in this phase.

---

## File Map

- `supabase/migrations/20260818150000_project_school_registry.sql`: registry/import schema, constraints, indexes, RLS, and grants.
- `supabase/migrations/20260818151000_project_school_import_rpcs.sql`: atomic preview and commit functions.
- `edge-api/src/services/projectSiteImportParser.js`: workbook parsing, bilingual header normalization, row validation, reconciliation totals.
- `edge-api/src/services/projectSiteImportService.js`: auth, request limits, preview/commit/list endpoint behavior and response mapping.
- `edge-api/src/db/supabaseAdapter.js`: project import and school registry persistence methods.
- `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`, `edge-api/src/services/applicationService.js`: route/service composition.
- `frontend/src/services/projectsApi.js`, `frontend/src/services/api.js`, `frontend/src/repositories/coreRepository.js`: browser API contract.
- `frontend/src/pages/ProjectSchoolRegistry.jsx`: import workflow, reconciliation, history, and registry.
- `frontend/src/pages/ProjectSchoolRegistry.test.jsx`: RTL/LTR and interaction coverage.
- `frontend/src/pages/ProjectWorkspace.jsx`, `frontend/src/pages/ProjectWorkspace.css`: mount the registry section and shared project styling.
- `edge-api/test/projectSiteImportParser.test.js`, `edge-api/test/projectSiteImportService.test.js`: Worker unit/API tests.
- `edge-api/test/projectSchoolRegistryMigration.test.js`, `edge-api/test/projectSchoolImportRpcMigration.test.js`: migration contract tests.
- `edge-api/test/routeMatcher.test.js`, `edge-api/test/routeHandlers.test.js`: route wiring tests.
- `tests/staging-project-school-import.spec.js`: authenticated Staging flow and cleanup.
- `ARCHITECTURE.md`, `API.md`, `DATABASE.md`: canonical contract updates.

### Task 1: Create the school registry and import schema

**Files:**
- Create: `supabase/migrations/20260818150000_project_school_registry.sql`
- Create: `edge-api/test/projectSchoolRegistryMigration.test.js`

**Interfaces:**
- Consumes: existing `projects`, `project_areas`, `project_sites`, `users`.
- Produces: `project_site_imports`, `project_site_import_rows`, `project_site_import_issues`, `project_site_equipment_targets`, and source-revision columns on `projects`/`project_sites`.

- [ ] **Step 1: Write the failing migration contract test**

```js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260818150000_project_school_registry.sql", import.meta.url),
  "utf8"
);

describe("project school registry migration", () => {
  it("creates normalized imports and one equipment target per school and type", () => {
    for (const table of [
      "project_site_imports",
      "project_site_import_rows",
      "project_site_import_issues",
      "project_site_equipment_targets",
    ]) assert.match(sql, new RegExp(`create table public\\.${table}`));
    assert.match(sql, /unique \(project_site_id, equipment_type_code\)/i);
    assert.match(sql, /source_presence_status[\s\S]*missing_from_latest/i);
    assert.doesNotMatch(sql, /alter table\s+public\.service_orders/i);
  });

  it("keeps browser roles deny-by-default", () => {
    assert.match(sql, /enable row level security/gi);
    assert.match(sql, /revoke all[\s\S]*from anon, authenticated/i);
    assert.doesNotMatch(sql, /create policy/i);
  });
});
```

- [ ] **Step 2: Run the test and verify the missing migration failure**

Run: `node --test edge-api/test/projectSchoolRegistryMigration.test.js`

Expected: FAIL with `ENOENT` for `20260818150000_project_school_registry.sql`.

- [ ] **Step 3: Add the schema with explicit lifecycle constraints**

```sql
alter table public.projects
  add column source_revision integer not null default 0,
  add constraint projects_source_revision_valid check (source_revision >= 0);

alter table public.project_sites
  add column last_seen_import_id uuid,
  add column source_presence_status text not null default 'present',
  add column source_revision integer not null default 0,
  add constraint project_sites_source_presence_valid
    check (source_presence_status in ('present', 'missing_from_latest')),
  add constraint project_sites_source_revision_valid check (source_revision >= 0);

alter table public.project_sites
  add constraint project_sites_project_id_id_unique unique (project_id, id);

create table public.project_site_imports (
  id uuid primary key,
  project_id bigint not null references public.projects(id) on delete restrict,
  file_name text not null,
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null check (status in ('preview', 'committed', 'rejected', 'expired')),
  source_revision integer,
  row_count integer not null default 0 check (row_count between 0 and 5000),
  valid_row_count integer not null default 0 check (valid_row_count >= 0),
  error_count integer not null default 0 check (error_count >= 0),
  warning_count integer not null default 0 check (warning_count >= 0),
  added_count integer not null default 0 check (added_count >= 0),
  updated_count integer not null default 0 check (updated_count >= 0),
  unchanged_count integer not null default 0 check (unchanged_count >= 0),
  missing_count integer not null default 0 check (missing_count >= 0),
  unique_school_count integer not null default 0 check (unique_school_count >= 0),
  window_unit_count integer not null default 0 check (window_unit_count >= 0),
  split_unit_count integer not null default 0 check (split_unit_count >= 0),
  variance_reason text not null default '',
  previewed_by_user_id bigint references public.users(id) on delete set null,
  committed_by_user_id bigint references public.users(id) on delete set null,
  previewed_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  committed_at timestamptz,
  unique (project_id, content_sha256, status)
);

create table public.project_site_import_rows (
  import_id uuid not null references public.project_site_imports(id) on delete cascade,
  row_number integer not null check (row_number >= 2),
  school_code text not null,
  school_name text not null,
  project_area_id bigint not null,
  area_code text not null,
  window_units integer not null check (window_units >= 0),
  split_units integer not null check (split_units >= 0),
  address text not null default '',
  latitude numeric(9,6),
  longitude numeric(9,6),
  contact_name text not null default '',
  contact_phone text not null default '',
  notes text not null default '',
  row_fingerprint text not null,
  foreign key (project_area_id) references public.project_areas(id) on delete restrict,
  primary key (import_id, row_number),
  unique (import_id, school_code)
);

create table public.project_site_import_issues (
  id bigint generated by default as identity primary key,
  import_id uuid not null references public.project_site_imports(id) on delete cascade,
  row_number integer,
  severity text not null check (severity in ('error', 'warning')),
  code text not null,
  field_name text not null default '',
  message text not null,
  safe_value text not null default ''
);

create table public.project_site_equipment_targets (
  id bigint generated by default as identity primary key,
  project_id bigint not null,
  project_site_id bigint not null,
  equipment_type_code text not null check (equipment_type_code in ('window', 'split')),
  planned_unit_count integer not null check (planned_unit_count >= 0),
  source_import_id uuid not null references public.project_site_imports(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, project_site_id)
    references public.project_sites(project_id, id) on delete cascade,
  unique (project_site_id, equipment_type_code)
);
```

Add project-scoped indexes for import history, registry pagination, source presence, and issue lookup. Add the `last_seen_import_id` FK only after `project_site_imports` exists. Enable RLS, revoke browser roles, grant service-role table/sequence privileges, and attach `set_updated_at()` to equipment targets.

- [ ] **Step 4: Run the migration contract test**

Run: `node --test edge-api/test/projectSchoolRegistryMigration.test.js`

Expected: PASS.

- [ ] **Step 5: Commit the schema**

```bash
git add supabase/migrations/20260818150000_project_school_registry.sql edge-api/test/projectSchoolRegistryMigration.test.js
git commit -m "feat: add project school registry schema"
```

### Task 2: Add atomic preview and commit RPCs

**Files:**
- Create: `supabase/migrations/20260818151000_project_school_import_rpcs.sql`
- Create: `edge-api/test/projectSchoolImportRpcMigration.test.js`

**Interfaces:**
- Consumes: Task 1 tables and existing `audit_logs`.
- Produces: `create_project_site_import_preview(jsonb,jsonb,jsonb)` and `commit_project_site_import(bigint,uuid,bigint,text,integer,jsonb)`.

- [ ] **Step 1: Write failing RPC security and atomicity tests**

```js
it("stores previews and commits schools transactionally", () => {
  assert.match(sql, /create or replace function public\.create_project_site_import_preview/i);
  assert.match(sql, /create or replace function public\.commit_project_site_import/i);
  assert.match(sql, /insert into public\.project_sites/i);
  assert.match(sql, /on conflict \(project_id, lower\(btrim\(site_code\)\)\)/i);
  assert.match(sql, /source_presence_status = 'missing_from_latest'/i);
  assert.match(sql, /insert into public\.audit_logs/i);
  assert.doesNotMatch(sql, /exception[\s\S]*when[\s\S]*then/i);
});

it("exposes both functions only to service_role", () => {
  assert.match(sql, /security invoker/gi);
  assert.match(sql, /set search_path = ''/gi);
  assert.match(sql, /revoke all on function[\s\S]*from anon, authenticated/gi);
  assert.match(sql, /grant execute on function[\s\S]*to service_role/gi);
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `node --test edge-api/test/projectSchoolImportRpcMigration.test.js`

Expected: FAIL because the RPC migration does not exist.

- [ ] **Step 3: Implement preview persistence and atomic commit**

The preview RPC accepts one metadata object plus normalized rows and issues. It verifies the project and area ownership before inserting any record. The commit RPC must lock the project row and import row, compare `p_expected_source_revision`, reject expired/non-preview/error-bearing imports, reject duplicate committed hashes, and require `p_variance_reason` when area totals differ.

```sql
select source_revision into v_current_revision
from public.projects
where id = p_project_id
for update;

if v_current_revision is distinct from p_expected_source_revision then
  raise exception using errcode = '40001', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
end if;

update public.project_sites
set source_presence_status = 'missing_from_latest',
    source_revision = v_current_revision + 1
where project_id = p_project_id;

insert into public.project_sites (
  project_id, project_area_id, site_code, site_type, name, address,
  latitude, longitude, contact_name, contact_phone, notes,
  status, last_seen_import_id, source_presence_status, source_revision
)
select p_project_id, r.project_area_id, r.school_code, 'school', r.school_name,
       r.address, r.latitude, r.longitude, r.contact_name, r.contact_phone, r.notes,
       'active', p_import_id, 'present', v_current_revision + 1
from public.project_site_import_rows r
where r.import_id = p_import_id
on conflict (project_id, lower(btrim(site_code))) do update
set project_area_id = excluded.project_area_id,
    name = excluded.name,
    address = excluded.address,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    contact_name = excluded.contact_name,
    contact_phone = excluded.contact_phone,
    notes = excluded.notes,
    last_seen_import_id = excluded.last_seen_import_id,
    source_presence_status = 'present',
    source_revision = excluded.source_revision;
```

Do not update `project_sites.status`. Upsert both equipment types from the normalized rows, including zero quantities, so a refreshed file can intentionally clear an old target. Update import counters/status, increment `projects.source_revision`, and insert an `audit_logs` row with `target_type='project'`, `action='project_school_import_committed'`, and counts only.

- [ ] **Step 4: Run the RPC migration test**

Run: `node --test edge-api/test/projectSchoolImportRpcMigration.test.js`

Expected: PASS.

- [ ] **Step 5: Commit the RPC migration**

```bash
git add supabase/migrations/20260818151000_project_school_import_rpcs.sql edge-api/test/projectSchoolImportRpcMigration.test.js
git commit -m "feat: add atomic project school import RPCs"
```

### Task 3: Build the deterministic workbook parser

**Files:**
- Create: `edge-api/src/services/projectSiteImportParser.js`
- Create: `edge-api/test/projectSiteImportParser.test.js`

**Interfaces:**
- Consumes: `ArrayBuffer`, project areas `{id, code, name}`, and existing schools `{siteCode, fingerprint}`.
- Produces: `parseProjectSiteWorkbook({ arrayBuffer, areas, existingSites }) -> Promise<{rows, issues, summary, areaReconciliation}>`.

- [ ] **Step 1: Write failing bilingual parsing tests**

```js
it("normalizes one school row with both equipment quantities", async () => {
  const result = normalizeProjectSiteRows({
    rows: [{
      "كود المدرسة": " SCH-001 ", "اسم المدرسة": "مدرسة النور",
      "المنطقة": "جدة", "مكيفات شباك": 8, "مكيفات سبلت": 5,
    }],
    areas: [{ id: 11, code: "JED", name: "جدة" }],
    existingSites: [],
  });
  assert.deepEqual(result.rows[0], {
    rowNumber: 2, schoolCode: "SCH-001", schoolName: "مدرسة النور",
    projectAreaId: 11, areaCode: "JED", windowUnits: 8, splitUnits: 5,
    address: "", latitude: null, longitude: null,
    contactName: "", contactPhone: "", notes: "", rowFingerprint: result.rows[0].rowFingerprint,
  });
  assert.equal(result.issues.length, 0);
});

it("blocks duplicate codes and unknown areas", () => {
  const result = normalizeProjectSiteRows({ rows: duplicateAndUnknownRows, areas, existingSites: [] });
  assert.deepEqual(result.issues.map((issue) => issue.code), ["duplicate_school_code", "unknown_area"]);
  assert.ok(result.issues.every((issue) => issue.severity === "error"));
});
```

Cover English aliases (`school_code`, `school_name`, `area_code`, `area_name`, `window_units`, `split_units`), Arabic aliases, zero/negative/decimal quantities, empty required fields, coordinates, case-insensitive trimmed duplicates, add/update/unchanged classification, and exact area totals.

- [ ] **Step 2: Run the parser test and verify it fails**

Run: `node --test edge-api/test/projectSiteImportParser.test.js`

Expected: FAIL with module-not-found.

- [ ] **Step 3: Implement parsing and pure normalization**

```js
export const PROJECT_SITE_HEADER_ALIASES = Object.freeze({
  schoolCode: ["school_code", "كود المدرسة"],
  schoolName: ["school_name", "اسم المدرسة"],
  areaCode: ["area_code", "كود المنطقة"],
  areaName: ["area_name", "المنطقة", "اسم المنطقة"],
  windowUnits: ["window_units", "مكيفات شباك", "عدد مكيفات شباك"],
  splitUnits: ["split_units", "مكيفات سبلت", "عدد مكيفات سبلت"],
  address: ["address", "العنوان"],
  latitude: ["latitude", "خط العرض"],
  longitude: ["longitude", "خط الطول"],
  contactName: ["contact_name", "اسم جهة الاتصال"],
  contactPhone: ["contact_phone", "هاتف جهة الاتصال"],
  notes: ["notes", "ملاحظات"],
});

export async function parseProjectSiteWorkbook({ arrayBuffer, areas, existingSites }) {
  const sheets = readXlsxFileWithoutWorker(arrayBuffer);
  if (sheets.length !== 1) throw codedError("single_sheet_required", 400);
  const headers = sheets[0].data[0] || [];
  const rows = sheets[0].data.slice(1);
  if (rows.filter(hasValues).length > 5000) throw codedError("row_limit_exceeded", 413);
  return normalizeProjectSiteRows({ headers, rows, areas, existingSites });
}
```

Use the Worker-compatible `read-excel-file` imports already proven in `edge-api/src/services/importService.js`. Hash `JSON.stringify([schoolCode, schoolName, areaCode, windowUnits, splitUnits, address, latitude, longitude, contactName, contactPhone, notes])` with `crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))`; never include contact fields in issue `safeValue`.

- [ ] **Step 4: Run focused parser tests**

Run: `node --test edge-api/test/projectSiteImportParser.test.js`

Expected: PASS.

- [ ] **Step 5: Commit the parser**

```bash
git add edge-api/src/services/projectSiteImportParser.js edge-api/test/projectSiteImportParser.test.js
git commit -m "feat: parse project school workbooks"
```

### Task 4: Implement preview, commit, registry, and history service behavior

**Files:**
- Create: `edge-api/src/services/projectSiteImportService.js`
- Create: `edge-api/test/projectSiteImportService.test.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`

**Interfaces:**
- Consumes: Task 2 RPCs and Task 3 parser.
- Produces: `createProjectSiteImportService(deps)` with `previewImport`, `commitImport`, `listSites`, `listImports`, `listImportIssues`.

- [ ] **Step 1: Write failing service tests for access and status mapping**

```js
it("rejects unauthorized preview before reading the file", async () => {
  const service = createProjectSiteImportService({
    requireRoles: async () => null,
    json: recorder,
    getDatabase: () => { throw new Error("must not open database"); },
  });
  const response = await service.previewImport(request, "7", env);
  assert.equal(response.status, 403);
});

it("maps stale source revisions to 409", async () => {
  store.commitSiteImport = async () => { throw Object.assign(new Error("PROJECT_SOURCE_REVISION_CONFLICT"), { code: "40001" }); };
  const response = await service.commitImport(jsonRequest({ importId, expectedSourceRevision: 2, varianceReason: "" }), "7", env);
  assert.equal(response.status, 409);
});
```

Also test 5 MiB enforcement before and after `arrayBuffer()`, `.xlsx` validation, error-bearing preview response, variance-required `422`, duplicate hash `409`, pagination bounds, and role acceptance for both allowed roles.

- [ ] **Step 2: Run the service test and verify it fails**

Run: `node --test edge-api/test/projectSiteImportService.test.js`

Expected: FAIL with module-not-found.

- [ ] **Step 3: Add adapter contracts**

```js
projectImports: {
  getContext: async (projectId) => ({
    project: await first("projects", { select: "id,source_revision", id: `eq.${projectId}` }),
    areas: (await all("project_areas", { select: "id,code,name", project_id: `eq.${projectId}`, limit: "200" })).results,
    sites: (await all("project_sites", { select: "site_code,name,project_area_id", project_id: `eq.${projectId}`, limit: "5000" })).results,
  }),
  createPreview: (payload) => request("rpc/create_project_site_import_preview", { method: "POST", body: payload }),
  commit: (payload) => request("rpc/commit_project_site_import", { method: "POST", body: payload }),
  listSites: ({ projectId, limit, offset, areaId, presence, query }) => {
    const safeQuery = String(query || "").replace(/[,*()]/g, " ").trim();
    return request("project_sites", {
      params: {
        select: "id,project_id,project_area_id,site_code,name,status,source_presence_status,source_revision,project_site_equipment_targets(equipment_type_code,planned_unit_count)",
        project_id: `eq.${Number(projectId)}`,
        ...(areaId ? { project_area_id: `eq.${Number(areaId)}` } : {}),
        ...(presence ? { source_presence_status: `eq.${presence}` } : {}),
        ...(safeQuery ? { or: `(site_code.ilike.*${safeQuery}*,name.ilike.*${safeQuery}*)` } : {}),
        order: "name.asc,id.asc", limit: String(limit), offset: String(offset),
      },
      headers: { Prefer: "count=exact" },
    });
  },
  listImports: ({ projectId, limit, offset }) => request("project_site_imports", {
    params: {
      select: "id,project_id,file_name,status,source_revision,row_count,valid_row_count,error_count,warning_count,added_count,updated_count,unchanged_count,missing_count,unique_school_count,window_unit_count,split_unit_count,previewed_at,expires_at,committed_at",
      project_id: `eq.${Number(projectId)}`,
      order: "previewed_at.desc,id.desc", limit: String(limit), offset: String(offset),
    },
    headers: { Prefer: "count=exact" },
  }),
  listImportIssues: ({ projectId, importId, limit, offset }) => request("project_site_import_issues", {
    params: {
      select: "id,import_id,row_number,severity,code,field_name,message,safe_value,project_site_imports!inner(project_id)",
      import_id: `eq.${importId}`,
      "project_site_imports.project_id": `eq.${Number(projectId)}`,
      order: "severity.asc,row_number.asc,id.asc", limit: String(limit), offset: String(offset),
    },
    headers: { Prefer: "count=exact" },
  }),
}
```

Use `Prefer: count=exact` and parse `Content-Range` for registry/history totals. Encode the school search as safe PostgREST `or=(site_code.ilike.*,name.ilike.*)` values using the adapter's established request parameter encoding.

- [ ] **Step 4: Implement service methods**

```js
const PROJECT_ROLES = Object.freeze(["admin", "operations_manager"]);
const MAX_FILE_BYTES = 5 * 1024 * 1024;

async function previewImport(request, projectId, env) {
  const actor = await requireRoles(request, env, PROJECT_ROLES);
  if (!actor) return json({ message: "Project workspace access required" }, 403, request, env);
  const id = normalizeProjectId(projectId);
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_FILE_BYTES) return json({ message: "Project site file is too large" }, 413, request, env);
  const form = await request.formData();
  const file = form.get("file");
  validateXlsxFile(file);
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength > MAX_FILE_BYTES) return json({ message: "Project site file is too large" }, 413, request, env);
  const context = await store.getContext(id);
  const parsed = await parseProjectSiteWorkbook({ arrayBuffer: bytes, areas: context.areas, existingSites: context.sites });
  return persistAndMapPreview({ actor, context, file, parsed, request, env });
}
```

Commit accepts `{importId, expectedSourceRevision, varianceReason}` and sends actor/request audit context to the RPC. Registry query accepts `page`, `pageSize<=200`, `areaId`, `presence`, and `q`. Issue history accepts `importId`, `page`, and `pageSize<=200`, verifies ownership through the import join, and returns only safe issue values. Return camelCase DTOs and never return raw preview rows after commit.

- [ ] **Step 5: Run focused service tests**

Run: `node --test edge-api/test/projectSiteImportService.test.js`

Expected: PASS.

- [ ] **Step 6: Commit the Worker service and adapter**

```bash
git add edge-api/src/services/projectSiteImportService.js edge-api/src/db/supabaseAdapter.js edge-api/test/projectSiteImportService.test.js
git commit -m "feat: add project school import service"
```

### Task 5: Wire the Worker routes

**Files:**
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `edge-api/test/routeMatcher.test.js`
- Modify: `edge-api/test/routeHandlers.test.js`

**Interfaces:**
- Consumes: Task 4 service methods.
- Produces:
  - `POST /api/projects/:id/site-imports/preview`
  - `POST /api/projects/:id/site-imports/commit`
  - `GET /api/projects/:id/site-imports`
  - `GET /api/projects/:id/site-import-issues?importId=:uuid`
  - `GET /api/projects/:id/sites`

- [ ] **Step 1: Add failing route matcher cases**

```js
["POST", "/api/projects/42/site-imports/preview", "projectSiteImportPreview", { id: "42" }],
["POST", "/api/projects/42/site-imports/commit", "projectSiteImportCommit", { id: "42" }],
["GET", "/api/projects/42/site-imports", "projectSiteImportsList", { id: "42" }],
["GET", "/api/projects/42/site-import-issues", "projectSiteImportIssuesList", { id: "42" }],
["GET", "/api/projects/42/sites", "projectSitesList", { id: "42" }],
```

- [ ] **Step 2: Run route tests and verify they fail**

Run: `node --test edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js`

Expected: FAIL because the new route IDs/handlers are absent.

- [ ] **Step 3: Add route definitions before the generic project route**

```js
{ id: "projectSiteImportPreview", method: "POST", pattern: /^\/api\/projects\/([^/]+)\/site-imports\/preview$/ },
{ id: "projectSiteImportCommit", method: "POST", pattern: /^\/api\/projects\/([^/]+)\/site-imports\/commit$/ },
{ id: "projectSiteImportsList", method: "GET", pattern: /^\/api\/projects\/([^/]+)\/site-imports$/ },
{ id: "projectSiteImportIssuesList", method: "GET", pattern: /^\/api\/projects\/([^/]+)\/site-import-issues$/ },
{ id: "projectSitesList", method: "GET", pattern: /^\/api\/projects\/([^/]+)\/sites$/ },
```

Route ordering is mandatory because `/api/projects/:id` already exists.

- [ ] **Step 4: Compose service dependencies and forward URL where filters are needed**

```js
projectSiteImportPreview: ({ request, id, env }) => previewProjectSiteImport(request, id, env),
projectSiteImportCommit: ({ request, id, env }) => commitProjectSiteImport(request, id, env),
projectSiteImportsList: ({ request, id, url, env }) => listProjectSiteImports(request, id, url, env),
projectSiteImportIssuesList: ({ request, id, url, env }) => listProjectSiteImportIssues(request, id, url, env),
projectSitesList: ({ request, id, url, env }) => listProjectSites(request, id, url, env),
```

- [ ] **Step 5: Run route and full Worker tests**

Run: `node --test edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js`

Expected: PASS.

Run: `npm --prefix edge-api test`

Expected: PASS.

- [ ] **Step 6: Commit route wiring**

```bash
git add edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/src/services/applicationService.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js
git commit -m "feat: expose project school registry routes"
```

### Task 6: Extend the frontend project API contract

**Files:**
- Modify: `frontend/src/services/projectsApi.js`
- Modify: `frontend/src/services/api.js`
- Modify: `frontend/src/repositories/coreRepository.js`
- Create: `frontend/src/services/projectsApi.test.js`

**Interfaces:**
- Consumes: Task 5 endpoints.
- Produces: repository methods `previewSiteImport`, `commitSiteImport`, `listSites`, `listSiteImports`.

- [ ] **Step 1: Write failing URL and multipart tests**

```js
it("sends school preview as multipart and keeps commit JSON explicit", async () => {
  const api = createRemoteProjectsApi(client);
  const file = new File([new Uint8Array([1, 2])], "schools.xlsx");
  await api.previewSiteImport(7, file);
  assert.equal(client.post.mock.calls[0][0], "/projects/7/site-imports/preview");
  assert.ok(client.post.mock.calls[0][1] instanceof FormData);
  await api.commitSiteImport(7, { importId: "id", expectedSourceRevision: 0, varianceReason: "approved source" });
  assert.equal(client.post.mock.calls[1][0], "/projects/7/site-imports/commit");
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `CI=true npm --prefix frontend test -- --watchAll=false --runTestsByPath src/services/projectsApi.test.js`

Expected: FAIL because the methods are missing.

- [ ] **Step 3: Implement browser API and repository mapping**

```js
previewSiteImport(projectId, file) {
  const body = new FormData();
  body.append("file", file);
  return apiClient.post(`/projects/${encodeURIComponent(String(projectId))}/site-imports/preview`, body);
},
commitSiteImport: (projectId, payload) => apiClient.post(`/projects/${encodeURIComponent(String(projectId))}/site-imports/commit`, payload),
listSites: (projectId, params) => apiClient.get(`/projects/${encodeURIComponent(String(projectId))}/sites`, { params }),
listSiteImports: (projectId, params) => apiClient.get(`/projects/${encodeURIComponent(String(projectId))}/site-imports`, { params }),
listSiteImportIssues: (projectId, params) => apiClient.get(`/projects/${encodeURIComponent(String(projectId))}/site-import-issues`, { params }),
```

Do not set `Content-Type` manually for `FormData`; the browser must add the boundary.

- [ ] **Step 4: Run the focused frontend test**

Run: `CI=true npm --prefix frontend test -- --watchAll=false --runTestsByPath src/services/projectsApi.test.js`

Expected: PASS.

- [ ] **Step 5: Commit the frontend API contract**

```bash
git add frontend/src/services/projectsApi.js frontend/src/services/projectsApi.test.js frontend/src/services/api.js frontend/src/repositories/coreRepository.js
git commit -m "feat: add project school registry client"
```

### Task 7: Build the school registry and import workflow UI

**Files:**
- Create: `frontend/src/pages/ProjectSchoolRegistry.jsx`
- Create: `frontend/src/pages/ProjectSchoolRegistry.test.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.jsx`
- Modify: `frontend/src/pages/ProjectWorkspace.css`
- Modify: `frontend/src/pages/ProjectWorkspace.test.jsx`

**Interfaces:**
- Consumes: Task 6 repository methods and `project.sourceRevision` from the workspace response.
- Produces: import preview/reconciliation UI, import history, and filterable school table.

- [ ] **Step 1: Write failing interaction tests**

```jsx
it('requires a variance reason before committing mismatched totals', async () => {
  coreRepository.projects.previewSiteImport.mockResolvedValue({
    importId: 'import-1', sourceRevision: 2, hasBlockingErrors: false,
    requiresVarianceReason: true, summary: { uniqueSchoolCount: 2, windowUnitCount: 8, splitUnitCount: 5 },
    areaReconciliation: [{ areaName: 'جدة', status: 'mismatch' }], issues: [],
  });
  renderRegistry();
  await chooseFile('schools.xlsx');
  expect(button('Commit import')).toBeDisabled();
  await typeInto('Variance approval reason', 'Client source supersedes initial allocation');
  expect(button('Commit import')).not.toBeDisabled();
});

it('labels planned allocations separately from unique registered schools', async () => {
  renderRegistry();
  expect(container.textContent).toContain('Registered schools');
  expect(container.textContent).toContain('Source presence');
  expect(container.textContent).not.toContain('School allocations are unique schools');
});
```

Add equivalent Arabic assertions for `المدارس المسجلة`, `حالة الوجود في المصدر`, errors, warnings, and commit confirmation.

- [ ] **Step 2: Run UI tests and verify they fail**

Run: `CI=true npm --prefix frontend test -- --watchAll=false --runTestsByPath src/pages/ProjectSchoolRegistry.test.jsx src/pages/ProjectWorkspace.test.jsx`

Expected: FAIL because the registry component is absent.

- [ ] **Step 3: Implement an explicit preview state machine**

```js
const INITIAL_IMPORT_STATE = Object.freeze({
  phase: 'idle', file: null, preview: null, varianceReason: '', error: '',
});

const canCommit = state.phase === 'ready'
  && !state.preview?.hasBlockingErrors
  && (!state.preview?.requiresVarianceReason || state.varianceReason.trim().length >= 10);
```

Render four visible phases: file selection, validating, reconciliation ready, committed. Show summary cards, area differences, issue table with row/code/message, and a confirm action. On success, clear preview, refetch workspace/history/sites, and announce the new source revision with an `aria-live` region.

- [ ] **Step 4: Implement paginated registry and history**

Use server filters for query, area, and `present|missing_from_latest`; use a maximum page size of 100 in the UI. Rows show school code/name, area, window/split target quantities, source presence, and last source revision. Do not add execution status editing in this phase.

- [ ] **Step 5: Add responsive RTL/LTR styles**

```css
.project-registry-toolbar { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; }
.project-import-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
.project-import-issue-error { border-inline-start: 4px solid #b42318; }
.project-import-issue-warning { border-inline-start: 4px solid #b7791f; }
@media (max-width: 760px) {
  .project-registry-toolbar > * { width: 100%; }
  .project-school-table-wrap { overflow-x: auto; }
}
```

- [ ] **Step 6: Run focused and full frontend tests**

Run: `CI=true npm --prefix frontend test -- --watchAll=false --runTestsByPath src/pages/ProjectSchoolRegistry.test.jsx src/pages/ProjectWorkspace.test.jsx`

Expected: PASS.

Run: `npm --prefix frontend run test:ci`

Expected: PASS.

- [ ] **Step 7: Commit the school registry UI**

```bash
git add frontend/src/pages/ProjectSchoolRegistry.jsx frontend/src/pages/ProjectSchoolRegistry.test.jsx frontend/src/pages/ProjectWorkspace.jsx frontend/src/pages/ProjectWorkspace.css frontend/src/pages/ProjectWorkspace.test.jsx
git commit -m "feat: add project school import workspace"
```

### Task 8: Update canonical documentation and run local release gates

**Files:**
- Modify: `ARCHITECTURE.md`
- Modify: `API.md`
- Modify: `DATABASE.md`

**Interfaces:**
- Consumes: Tasks 1-7 final contracts.
- Produces: source-of-truth documentation and local verification evidence.

- [ ] **Step 1: Document exact ownership and endpoints**

Add the five endpoints with request/response/status contracts to `API.md`; document the four tables, two RPCs, revision semantics, RLS, and non-deletion rule in `DATABASE.md`; document Worker-only parsing and the source/planning/execution boundary in `ARCHITECTURE.md`.

- [ ] **Step 2: Scan documentation for stale statements**

Run: `rg -n "registered school|school allocation|project_sites|site-imports|source_revision" ARCHITECTURE.md API.md DATABASE.md`

Expected: each new term points to the implemented Worker/database contract, and no text claims that `site_allocation_count` is a unique school count.

- [ ] **Step 3: Run all required local Worker gates**

```bash
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run
```

Expected: all commands exit 0.

- [ ] **Step 4: Run all required local frontend gates**

```bash
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
```

Expected: all commands exit 0.

- [ ] **Step 5: Commit documentation**

```bash
git add ARCHITECTURE.md API.md DATABASE.md
git commit -m "docs: document project school registry imports"
```

### Task 9: Verify on Staging with reversible E2E data

**Files:**
- Create: `tests/staging-project-school-import.spec.js`
- Modify: `scripts/seed-staging-e2e.mjs`
- Modify: `tests/seed-staging-e2e.test.js`

**Interfaces:**
- Consumes: completed phase A and Staging-only credentials/resources.
- Produces: authenticated import/refresh/preservation evidence and cleanup.

- [ ] **Step 1: Add failing seed safety tests**

```js
it('uses an isolated project code for school import E2E', () => {
  assert.match(STAGING_PROJECT_CODE, /^E2E-SCHOOL-IMPORT-/);
  assert.equal(STAGING_SUPABASE_REF, 'dfxmvsydcjabmlkzmsru');
});
```

- [ ] **Step 2: Add the Staging-only E2E scenario**

```js
test('imports schools and preserves tracking fields on refresh', async ({ page }) => {
  await loginAsStagingAdmin(page);
  await openIsolatedProject(page);
  await uploadWorkbook(page, firstWorkbook);
  await expect(page.getByText('2 registered schools')).toBeVisible();
  await setSeededOperationalStatusThroughBackend('SCH-E2E-1', 'inactive');
  await uploadWorkbook(page, refreshedWorkbookWithoutSecondSchool);
  await expect(page.getByText('Missing from latest source')).toBeVisible();
  await expectSeededOperationalStatus('SCH-E2E-1', 'inactive');
});
```

Generate both workbooks in memory during the test. Cleanup only rows whose project code matches the test prefix, through a Staging-only cleanup path guarded by the exact project ref.

- [ ] **Step 3: Run seed/unit tests locally**

Run: `npm run test:e2e:seed`

Expected: PASS.

- [ ] **Step 4: Before any remote mutation, verify exact Staging ref and gate**

Run: `test "$(tr -d '\n' < supabase/.temp/project-ref)" = "dfxmvsydcjabmlkzmsru"`

Expected: exit 0 and no output. Stop immediately if it fails.

Run: `npm run ops:staging-gate:remote`

Expected: `ok: true` and only Staging identifiers.

- [ ] **Step 5: Apply migrations and run Supabase checks on Staging only**

Run the repository-approved migration workflow only after the exact ref check. Verify remote migration history contains `20260818150000` and `20260818151000`, then run Supabase security and performance advisors and record all findings. Any advisor regression blocks deployment.

- [ ] **Step 6: Deploy API/frontend to Staging while locked, then run authenticated E2E**

Keep `APP_ENABLED=false` during deployment and smoke checks. Enable Staging only for the bounded authenticated test window, run:

```bash
npx playwright test tests/staging-project-school-import.spec.js --project=chromium
```

Expected: PASS with import, refresh, preservation, and cleanup assertions.

- [ ] **Step 7: Relock Staging and verify Production unchanged**

Run: `npm run staging:wait:locked`

Expected: Staging API reports the disabled state. Record the Worker versions and confirm no command targeted Production.

- [ ] **Step 8: Commit the E2E harness**

```bash
git add tests/staging-project-school-import.spec.js scripts/seed-staging-e2e.mjs tests/seed-staging-e2e.test.js
git commit -m "test: cover project school imports on staging"
```
