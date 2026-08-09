# Operations Task Lists and Dashboard Efficiency Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace card-heavy operations task views with bounded server-filtered lists and make the dashboard consume aggregate analytics independently from raw order pages.

**Architecture:** Add bounded analytics and reference-data read models at the Worker/Supabase boundary, then make the existing order route use deterministic cursor pagination for raw rows. Split frontend query ownership into analytics, reference, and task-list hooks so each route loads only its own data and mutations invalidate the minimum affected state.

**Tech Stack:** React 18, React Router, Axios, Cloudflare Workers, Node test runner, Supabase Postgres/PostgREST/RPC, CSS.

## Global Constraints

- Daily and weekly task pages contain no summary, device, technician, region, weekly-distribution, workload, unassigned, or SLA cards.
- Default task-list page size is 40; the API maximum is 100.
- Analytics date ranges are at most 31 calendar days; technician and area distributions contain at most 20 rows each.
- Search length is 2 to 80 characters and is limited to order reference, phone, and customer fields.
- Every cursor order appends immutable `id` in the same direction as the primary sort, and the cursor carries both values.
- Ordinary task browsing sets `includeTotal=false`; exact count is opt-in only.
- Task data becomes stale after 5 minutes; analytics after 10 minutes; hidden documents do not poll.
- Raw order data is never persisted in `localStorage` or `sessionStorage`.
- Production is untouched. Staging stays locked unless an owner separately approves a verification window.
- Do not add indexes until representative Staging query plans prove that the index is used and improves the measured query.

---

## File Structure

**New backend files**

- `edge-api/src/services/operationsReadContract.js`: query validation, filter normalization, cursor encoding/decoding, and list-membership helpers.
- `edge-api/src/services/operationsReadService.js`: authorized analytics, reference-data, and single-order read handlers.
- `edge-api/test/operationsReadContract.test.js`: deterministic contract and cursor tests.
- `edge-api/test/operationsReadService.test.js`: authorization, bounds, and response-shape tests.
- `supabase/migrations/20260809090000_operations_dashboard_analytics.sql`: bounded aggregate RPC and grants.

**New frontend files**

- `frontend/src/utils/operations/taskQuery.js`: canonical URL/filter mapping, weekly day selection, query keys, and mutation membership.
- `frontend/src/utils/operations/taskQuery.test.js`: pure query and mutation tests.
- `frontend/src/hooks/useOperationsTaskList.js`: abortable, deduplicated cursor-page state.
- `frontend/src/hooks/useOperationsAnalyticsData.js`: aggregate query and 10-minute freshness state.
- `frontend/src/hooks/useOperationsReferenceData.js`: memory-only 10-minute reference cache.
- `frontend/src/components/operations/Tasks/OperationsTaskFilters.jsx`: one compact controlled filter bar.
- `frontend/src/components/operations/Tasks/OperationsTaskList.jsx`: controlled 40-row list, pagination, drawer/mobile navigation, and panel-local states.
- `frontend/src/pages/OperationsOrderPage.jsx`: direct full-page order view for compact/mobile navigation.

**Focused modifications**

- Worker routing/composition: `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`, `edge-api/src/services/applicationService.js`.
- Worker persistence/list path: `edge-api/src/db/supabaseAdapter.js`, `edge-api/src/services/ordersService.js`.
- Worker tests/docs: `edge-api/test/routeMatcher.test.js`, `edge-api/test/routeHandlers.test.js`, `edge-api/test/operationsReads.test.js`, `edge-api/test/supabaseAdapter.test.js`, `edge-api/test/supabaseAdapterSql.test.js`, `API.md`, `DATABASE.md`.
- Frontend API/repository: `frontend/src/services/operationsApi.js`, `frontend/src/services/api.js`, `frontend/src/repositories/coreRepository.js`.
- Frontend screens: `frontend/src/pages/InternalDailyTasks.jsx`, `frontend/src/pages/OperationsManagerWorkspace.jsx`, `frontend/src/components/OperationsAnalytics.jsx`, `frontend/src/components/operations/Analytics/OperationsAnalyticsPanel.jsx`, `frontend/src/components/OrderMasterDetail.jsx`, `frontend/src/App.js`, `frontend/src/index.css`.
- Performance evidence: `scripts/operations-performance-budget.mjs`, `docs/operations-performance-evidence.md`, root `package.json`.

---

### Task 1: Validate bounded queries and deterministic cursors

**Files:**
- Create: `edge-api/src/services/operationsReadContract.js`
- Create: `edge-api/test/operationsReadContract.test.js`
- Modify: `edge-api/src/services/ordersService.js:4140-4360`

**Interfaces:**
- Produces: `readOperationsListQuery(url)`, `readAnalyticsQuery(url)`, `encodeOperationsCursor(tuple)`, `decodeOperationsCursor(token, expectedSort)`, and `getOrderCursorTuple(row, sort)`.
- Consumes: a standard `URL`; returns validated plain objects or throws an error with `status = 400` and a bounded message.

- [ ] **Step 1: Write failing contract tests**

```js
test("cursor keeps tied rows stable in both directions", () => {
  const asc = encodeOperationsCursor({ sortBy: "scheduledDate", direction: "asc", value: "2026-08-09", id: 42 });
  assert.deepEqual(decodeOperationsCursor(asc, { by: "scheduledDate", direction: "asc" }), {
    sortBy: "scheduledDate", direction: "asc", value: "2026-08-09", id: 42,
  });
  assert.throws(() => decodeOperationsCursor("broken", { by: "scheduledDate", direction: "asc" }), /Invalid cursor/);
});

test("ordinary list query is bounded and count-free", () => {
  const query = readOperationsListQuery(new URL("https://example.test/api/operations/orders?dateFrom=2026-08-09&dateTo=2026-08-09"));
  assert.equal(query.pagination.pageSize, 40);
  assert.equal(query.includeTotal, false);
});
```

- [ ] **Step 2: Run the new tests and verify failure**

Run: `node --test edge-api/test/operationsReadContract.test.js`

Expected: FAIL because `operationsReadContract.js` does not exist.

- [ ] **Step 3: Implement strict validation and cursor tuples**

```js
const SORTS = new Set(["id", "createdAt", "updatedAt", "scheduledDate", "status", "city", "customerName"]);
const PAGE_SIZE_DEFAULT = 40;
const PAGE_SIZE_MAX = 100;

export function encodeOperationsCursor({ sortBy, direction, value, id }) {
  return btoa(JSON.stringify({ v: 1, sortBy, direction, value: String(value), id: Number(id) }));
}

export function decodeOperationsCursor(token, expectedSort) {
  let value;
  try { value = JSON.parse(atob(String(token))); } catch { throw badRequest("Invalid cursor"); }
  if (value?.v !== 1 || value.sortBy !== expectedSort.by || value.direction !== expectedSort.direction ||
      !String(value.value || "") || !Number.isInteger(Number(value.id)) || Number(value.id) <= 0) {
    throw badRequest("Invalid cursor");
  }
  return { sortBy: value.sortBy, direction: value.direction, value: String(value.value), id: Number(value.id) };
}
```

Update both SQL and Supabase sort builders so the tie-breaker is `id.asc` for ascending and `id.desc` for descending. Use `>` with `id > cursor.id` for ascending and `<` with `id < cursor.id` for descending. Reject a supplied invalid cursor instead of silently treating it as page one.

- [ ] **Step 4: Run focused cursor and existing order-read tests**

Run: `node --test edge-api/test/operationsReadContract.test.js edge-api/test/operationsReads.test.js edge-api/test/supabaseAdapter.test.js`

Expected: PASS, including tied primary-sort values without duplicate IDs.

- [ ] **Step 5: Commit the contract**

```bash
git add edge-api/src/services/operationsReadContract.js edge-api/src/services/ordersService.js edge-api/test/operationsReadContract.test.js
git commit -m "feat: bound operations list queries"
```

### Task 2: Add the bounded aggregate RPC and adapter

**Files:**
- Create: `supabase/migrations/20260809090000_operations_dashboard_analytics.sql`
- Modify: `edge-api/src/db/supabaseAdapter.js:990-1030,1100-1120`
- Modify: `edge-api/test/supabaseAdapter.test.js`
- Modify: `edge-api/test/supabaseAdapterSql.test.js`

**Interfaces:**
- Produces: database method `operations.getDashboardAnalytics({ dateFrom, dateTo, statuses, technicianId, unassigned, cityValues, slaRisk })` returning `{ totals, byStatus, byDate, byTechnician, byArea, updatedAt }`.
- Consumes: validated ISO dates whose inclusive range is at most 31 days.

- [ ] **Step 1: Write failing adapter tests**

```js
test("analytics calls the bounded RPC", async () => {
  const database = createSupabaseDatabase({ request: recordRequest });
  await database.operations.getDashboardAnalytics({ dateFrom: "2026-08-09", dateTo: "2026-08-15", statuses: ["pending"] });
  assert.deepEqual(lastRequest, {
    path: "rpc/operations_dashboard_analytics",
    body: { p_date_from: "2026-08-09", p_date_to: "2026-08-15", p_statuses: ["pending"], p_technician_id: null, p_unassigned: false, p_city_values: [], p_sla_risk: false },
  });
});
```

Add a SQL-contract assertion that the migration revokes `PUBLIC`, `anon`, and `authenticated`, grants only `service_role`, caps technician/area JSON arrays to 20, and does not declare `SECURITY DEFINER`.

- [ ] **Step 2: Run adapter tests and verify failure**

Run: `node --test edge-api/test/supabaseAdapter.test.js edge-api/test/supabaseAdapterSql.test.js`

Expected: FAIL because the RPC adapter and migration are absent.

- [ ] **Step 3: Implement one stable security-invoker RPC**

```sql
create or replace function public.operations_dashboard_analytics(
  p_date_from date,
  p_date_to date,
  p_statuses text[] default '{}',
  p_technician_id bigint default null,
  p_unassigned boolean default false,
  p_city_values text[] default '{}',
  p_sla_risk boolean default false
) returns jsonb
language sql stable security invoker set search_path = public
as $$
  with bounded as (
    select *, coalesce(scheduled_date, preferred_date, created_at::date) as effective_task_date
    from public.service_orders
    where coalesce(scheduled_date, preferred_date, created_at::date) between p_date_from and p_date_to
      and (cardinality(p_statuses) = 0 or status = any(p_statuses))
      and (p_technician_id is null or technician_id = p_technician_id)
      and (not p_unassigned or technician_id is null)
      and (cardinality(p_city_values) = 0 or city = any(p_city_values))
      and (not p_sla_risk or status in ('delayed', 'suspended') or lower(coalesce(notes, '')) like '%completed exceed sla:%yes%')
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'orders', count(*),
      'devices', coalesce(sum(ac_count), 0),
      'completed', count(*) filter (where status = 'completed'),
      'canceled', count(*) filter (where status = 'canceled'),
      'unassigned', count(*) filter (where technician_id is null and status not in ('completed','canceled'))
    ),
    'updatedAt', now()
  ) from bounded;
$$;
```

Build the remaining keys from the same `bounded` CTE: `byStatus` groups by `status`; every `byDate` row contains `{ date, total, actionable, historical, canceled }` using the terminal-state rules in the spec; `byTechnician` left-joins `technicians`, orders by count descending then technician ID ascending, and limits 20; `byArea` groups by normalized `city`, orders by count descending then city ascending, and limits 20. Add `slaRisk` to totals with this explicit compatibility expression:

```sql
count(*) filter (
  where status in ('delayed', 'suspended')
     or lower(coalesce(notes, '')) like '%completed exceed sla:%yes%'
) as sla_risk
```

Validate `p_date_to >= p_date_from` and a 31-day maximum in the Worker before RPC invocation.

- [ ] **Step 4: Implement and test adapter normalization**

Normalize a missing/empty RPC row into the exact empty aggregate shape rather than `null`. Run:

`node --test edge-api/test/supabaseAdapter.test.js edge-api/test/supabaseAdapterSql.test.js`

Expected: PASS.

- [ ] **Step 5: Commit migration and adapter**

```bash
git add supabase/migrations/20260809090000_operations_dashboard_analytics.sql edge-api/src/db/supabaseAdapter.js edge-api/test/supabaseAdapter.test.js edge-api/test/supabaseAdapterSql.test.js
git commit -m "feat: add bounded operations analytics read model"
```

### Task 3: Expose analytics, reference data, and single-order routes

**Files:**
- Create: `edge-api/src/services/operationsReadService.js`
- Create: `edge-api/test/operationsReadService.test.js`
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `edge-api/test/routeMatcher.test.js`
- Modify: `edge-api/test/routeHandlers.test.js`
- Modify: `API.md`

**Interfaces:**
- Produces: `GET /api/operations/analytics`, `GET /api/operations/reference-data`, and `GET /api/operations/orders/:id`.
- All three require `admin` or `operations_manager`; single-order response is `{ order }`, references are `{ technicians, areas, updatedAt }`.

- [ ] **Step 1: Write failing route and authorization tests**

```js
assert.deepEqual(matchRoute("/api/operations/analytics", "GET"), { id: "operationsAnalytics", params: {} });
assert.deepEqual(matchRoute("/api/operations/reference-data", "GET"), { id: "operationsReferenceData", params: {} });
assert.deepEqual(matchRoute("/api/operations/orders/42", "GET"), { id: "operationsOrderGet", params: { id: "42" } });
```

Service tests must assert `403` for technician/customer-service users, `400` for a 32-day range, rejection of non-allowlisted aggregate filters, maximum 20 distribution rows, bounded reference fields, `404` for an absent order, and no raw orders in analytics.

- [ ] **Step 2: Run focused tests and verify failure**

Run: `node --test edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js edge-api/test/operationsReadService.test.js`

Expected: FAIL for unknown routes and handlers.

- [ ] **Step 3: Implement focused handlers**

```js
export function createOperationsReadService({ json, requireRoles, getDatabase, readTechnicians, readInternalAreaClusters }) {
  async function getOperationsAnalytics(request, url, env) {
    const user = await requireRoles(request, env, ["admin", "operations_manager"]);
    if (!user) return json({ message: "Operations access required" }, 403, request, env);
    const range = readAnalyticsQuery(url);
    return json(await getDatabase(env).operations.getDashboardAnalytics(range), 200, request, env);
  }
  return { getOperationsAnalytics, getOperationsReferenceData, getOperationsOrderById };
}
```

Reference output includes only `id`, `name`, `status`, and at most the normalized coverage keys needed by filters. Reuse the canonical order mapper for the single-order response. Wire dependencies through `applicationService.js`, not presentation logic inside it.

- [ ] **Step 4: Run route/service tests**

Run: `node --test edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js edge-api/test/operationsReadService.test.js edge-api/test/operationsReads.test.js`

Expected: PASS.

- [ ] **Step 5: Document and commit the API contract**

```bash
git add edge-api/src/services/operationsReadService.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js edge-api/src/services/applicationService.js edge-api/test/operationsReadService.test.js edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js API.md
git commit -m "feat: expose focused operations read routes"
```

### Task 4: Complete server-side list filters and Supabase keyset pagination

**Files:**
- Modify: `edge-api/src/services/ordersService.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Modify: `edge-api/test/operationsReads.test.js`
- Modify: `edge-api/test/supabaseAdapter.test.js`
- Modify: `DATABASE.md`

**Interfaces:**
- Consumes: `readOperationsListQuery(url)` from Task 1.
- Produces: `{ orders, pageSize, hasMore, nextCursor, total, totalExact, filters, sort }` with `total=null` unless requested.

- [ ] **Step 1: Add failing list behavior tests**

Cover status allowlists, `technicianId=unassigned`, region expansion, SLA risk, 2/80-character search bounds, `pageSize=101` normalization to 100, no exact count by default, next cursor on every non-final page, and same-direction ID predicates for tied values. Audit every existing `coreRepository.orders.list` consumer: callers that render a true total or calculate total pages must send `includeTotal=true`; all others must accept `total=null` and use `hasMore`.

```js
test("ascending cursor advances tied ids with id greater-than", async () => {
  const response = await list("?sortBy=status&sortDir=asc&pageSize=2&includeTotal=false");
  assert.equal(response.total, null);
  assert.ok(response.nextCursor);
  assert.deepEqual(response.orders.map(({ id }) => id), [10, 11]);
});
```

- [ ] **Step 2: Run focused tests and verify failure**

Run: `node --test edge-api/test/operationsReads.test.js edge-api/test/supabaseAdapter.test.js`

Expected: FAIL on unassigned, cursor continuation, default count, and strict bounds.

- [ ] **Step 3: Implement PostgREST filters and keyset predicates**

Use exact/prefix matching for normalized references and phones. Only enable customer substring matching behind the measured query shape specified in the design. Merge date and search PostgREST `or` clauses without overwriting either. Request `pageSize + 1`, trim to `pageSize`, and derive `hasMore` without count.

```js
const direction = sort.direction === "asc" ? "asc" : "desc";
params.order = `${column}.${direction},id.${direction}`;
params.or = direction === "asc"
  ? `(${column}.gt.${cursorValue},and(${column}.eq.${cursorValue},id.gt.${cursorId}))`
  : `(${column}.lt.${cursorValue},and(${column}.eq.${cursorValue},id.lt.${cursorId}))`;
```

- [ ] **Step 4: Run all Worker read tests**

Run: `node --test edge-api/test/operationsReadContract.test.js edge-api/test/operationsReads.test.js edge-api/test/supabaseAdapter.test.js`

Expected: PASS with no duplicate or missing ID for stable test data.

- [ ] **Step 5: Commit list behavior**

```bash
git add edge-api/src/services/ordersService.js edge-api/src/db/supabaseAdapter.js edge-api/test/operationsReads.test.js edge-api/test/supabaseAdapter.test.js DATABASE.md
git commit -m "feat: paginate operations orders with stable cursors"
```

### Task 5: Add canonical frontend query contracts and API clients

**Files:**
- Create: `frontend/src/utils/operations/taskQuery.js`
- Create: `frontend/src/utils/operations/taskQuery.test.js`
- Modify: `frontend/src/services/operationsApi.js`
- Modify: `frontend/src/services/api.js`
- Modify: `frontend/src/repositories/coreRepository.js`

**Interfaces:**
- Produces: `normalizeTaskSearchParams(mode, params, operationalDate)`, `selectWeeklyActiveDay(metadata, week, operationalDate)`, `buildTaskListParams(state)`, `getTaskQueryKey(state)`, and `classifyTaskMutation(before, after, state)`.
- Repository methods: `getAnalytics(params, config)`, `getReferenceData(config)`, `getOrderById(id, config)`, `listTaskPage(params, config)`.

- [ ] **Step 1: Write failing pure tests**

```js
expect(selectWeeklyActiveDay({ days: [
  { date: "2026-08-10", actionable: 0, historical: 0, canceled: 3 },
  { date: "2026-08-11", actionable: 2, historical: 2, canceled: 0 },
]}, week, "2026-08-09")).toBe("2026-08-11");

expect(classifyTaskMutation(before, { ...before, status: "completed" }, activeOpenState)).toBe("refetch");
```

Also cover operational date in week, historical non-canceled fallback, canceled-only fallback to week start, empty week, invalid filters, canonical parameter ordering, and `includeTotal=false`.

- [ ] **Step 2: Run tests and verify failure**

Run: `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/utils/operations/taskQuery.test.js`

Expected: FAIL because the utility does not exist.

- [ ] **Step 3: Implement pure canonical functions and clients**

```js
export const buildTaskListParams = (state) => ({
  dateFrom: state.activeDate,
  dateTo: state.activeDate,
  pageSize: 40,
  includeTotal: false,
  status: state.status === "all" ? undefined : state.status,
  technicianId: state.technician === "all" ? undefined : state.technician,
  cursor: state.cursor || undefined,
  sortBy: state.sortBy,
  sortDir: state.sortDir,
  search: state.search.length >= 2 ? state.search : undefined,
});
```

Axios methods accept `{ signal }` and pass it through request config. Repository methods unwrap and normalize empty arrays without synthesizing totals.

- [ ] **Step 4: Run utility and existing API tests**

Run: `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/utils/operations/taskQuery.test.js`

Expected: PASS.

- [ ] **Step 5: Commit frontend contracts**

```bash
git add frontend/src/utils/operations/taskQuery.js frontend/src/utils/operations/taskQuery.test.js frontend/src/services/operationsApi.js frontend/src/services/api.js frontend/src/repositories/coreRepository.js
git commit -m "feat: add operations task query contracts"
```

### Task 6: Implement isolated abortable data hooks

**Files:**
- Create: `frontend/src/hooks/useOperationsTaskList.js`
- Create: `frontend/src/hooks/useOperationsAnalyticsData.js`
- Create: `frontend/src/hooks/useOperationsReferenceData.js`
- Create: `frontend/src/hooks/useOperationsDataQueries.test.js`
- Modify: `frontend/src/utils/operations/events.js`
- Modify: `frontend/src/utils/operations/events.test.js`

**Interfaces:**
- `useOperationsTaskList(state)` returns `{ orders, loading, error, hasMore, nextPage, previousPage, retry, applyMutation }`.
- `useOperationsAnalyticsData(range)` returns `{ analytics, loading, error, retry, invalidate }`.
- `useOperationsReferenceData()` returns `{ technicians, areas, loading, error, retry, invalidate }`.

- [ ] **Step 1: Write failing hook/controller tests**

Test the exported controller helpers used by hooks: identical keys share one in-flight promise; changing keys aborts the old signal; aborted requests do not set error; hidden documents do not refresh; visibility return refreshes only after 5/10 minutes; repeated events within 600 ms produce one invalidation; and `429` delays the same query key until its parsed `Retry-After` deadline without starting an automatic retry loop.

```js
await controller.load(keyA);
controller.load(keyB);
expect(signals.get(keyA).aborted).toBe(true);
expect(controller.getState().error).toBeNull();
```

- [ ] **Step 2: Run tests and verify failure**

Run: `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/hooks/useOperationsDataQueries.test.js src/utils/operations/events.test.js`

Expected: FAIL for missing hooks/controllers.

- [ ] **Step 3: Implement memory-only caches and lifecycle controls**

Use module-level maps only for bounded query promises/results, cap task cache at 10 query keys, and evict least-recently-used entries. Never serialize order rows. Listen for `visibilitychange`, and register periodic timers only while visible. Parse delta-seconds or HTTP-date `Retry-After` into `rateLimitedUntil`; a manual retry before that instant is ignored and no retry timer is scheduled.

```js
const TASK_STALE_MS = 5 * 60 * 1000;
const ANALYTICS_STALE_MS = 10 * 60 * 1000;
const REFERENCE_STALE_MS = 10 * 60 * 1000;
```

- [ ] **Step 4: Run focused data tests**

Run: `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/hooks/useOperationsDataQueries.test.js src/utils/operations/events.test.js`

Expected: PASS with fake timers restored after every test.

- [ ] **Step 5: Commit hooks**

```bash
git add frontend/src/hooks/useOperationsTaskList.js frontend/src/hooks/useOperationsAnalyticsData.js frontend/src/hooks/useOperationsReferenceData.js frontend/src/hooks/useOperationsDataQueries.test.js frontend/src/utils/operations/events.js frontend/src/utils/operations/events.test.js
git commit -m "feat: isolate operations data loading"
```

### Task 7: Replace daily and weekly cards with one bounded task list

**Files:**
- Create: `frontend/src/components/operations/Tasks/OperationsTaskFilters.jsx`
- Create: `frontend/src/components/operations/Tasks/OperationsTaskList.jsx`
- Create: `frontend/src/components/operations/Tasks/OperationsTaskList.test.js`
- Create: `frontend/src/pages/OperationsOrderPage.jsx`
- Modify: `frontend/src/pages/InternalDailyTasks.jsx`
- Modify: `frontend/src/components/OrderMasterDetail.jsx`
- Modify: `frontend/src/App.js`
- Modify: `frontend/src/index.css`

**Interfaces:**
- Consumes hooks from Task 6 and canonical query utilities from Task 5.
- Produces card-free `/daily` and `/weekly` pages plus `/operations-manager/orders/:orderId` and `/admin/operations/orders/:orderId` full-detail routes.

- [ ] **Step 1: Write failing interaction tests**

Assert no `.daily-summary-grid`, `.daily-region-grid`, `.weekly-command-summary`, `.weekly-day-grid`, or `.weekly-technician-list`; exactly one controlled filter toolbar; no client-side search filtering; 40 rows maximum; next/previous cursor behavior; panel-local retry; canonical URL replacement; desktop row opens drawer; compact row navigates to the full route.

- [ ] **Step 2: Run focused component tests and verify failure**

Run: `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/components/operations/Tasks/OperationsTaskList.test.js src/utils/operations/taskQuery.test.js`

Expected: FAIL because the new task surface does not exist.

- [ ] **Step 3: Implement controlled filters and list**

```jsx
<OperationsTaskFilters value={filters} technicians={technicians} areas={areas} onChange={replaceCanonicalFilters} />
<OperationsTaskList
  orders={orders}
  loading={loading}
  error={error}
  hasMore={hasMore}
  onNext={nextPage}
  onPrevious={previousPage}
  onOpenOrder={openOrder}
  onRetry={retry}
/>
```

Remove the old range-wide `fetchOrdersForScope`, summary memos, technician/region cards, and weekly command center. Keep export behavior on an explicit bounded report fetch rather than current-page rows.

- [ ] **Step 4: Add full-page mobile order route and styles**

Reuse `OperationsOrderDrawer` detail content through a shared details component rather than duplicating fields. Direct route entry calls `getOrderById`. Route-state navigation renders its supplied order immediately and always performs one background `getOrderById` reconciliation; a `404` replaces the optimistic content with the page-local not-found state.

- [ ] **Step 5: Run task UI tests and lint**

Run: `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/components/operations/Tasks/OperationsTaskList.test.js src/utils/operations/taskQuery.test.js && npm --prefix frontend run lint`

Expected: PASS.

- [ ] **Step 6: Commit task pages**

```bash
git add frontend/src/components/operations/Tasks frontend/src/pages/InternalDailyTasks.jsx frontend/src/pages/OperationsOrderPage.jsx frontend/src/components/OrderMasterDetail.jsx frontend/src/App.js frontend/src/index.css
git commit -m "feat: replace operations task cards with lists"
```

### Task 8: Make dashboard analytics aggregate-only and route-specific

**Files:**
- Modify: `frontend/src/pages/OperationsManagerWorkspace.jsx`
- Modify: `frontend/src/components/OperationsAnalytics.jsx`
- Modify: `frontend/src/components/operations/Analytics/OperationsAnalyticsPanel.jsx`
- Modify: `frontend/src/components/operations/Workbench/OperationsWorkbench.jsx`
- Modify: `frontend/src/hooks/useOperationsWorkspaceData.js`
- Create: `frontend/src/pages/OperationsManagerWorkspace.test.js`
- Modify: `frontend/src/index.css`

**Interfaces:**
- Analytics consumes the aggregate object from `useOperationsAnalyticsData`, never `orders[]`.
- Workbench consumes only its own first 40-row page.
- Assignment, returns, teams, and follow-up hooks mount only for matching `workspaceView`.

- [ ] **Step 1: Write failing dashboard data-boundary tests**

Assert initial dashboard calls analytics and one task page only; it does not call assignment review, returns, tomorrow, or teams-specific reads. Assert analytics receives `{ totals, byStatus, byDate, byTechnician, byArea }` and no `orders` prop. Assert removal of `OperationsSummaryCards`, `OperationsPulsePanel`, mobile quick-card duplicates, and the raw critical-order table. Selecting the aggregate critical metric must apply the equivalent server-side workbench filter.

- [ ] **Step 2: Run the dashboard test and verify failure**

Run: `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/pages/OperationsManagerWorkspace.test.js`

Expected: FAIL because the current common hook eagerly starts all reads.

- [ ] **Step 3: Split dashboard queries and aggregate rendering**

```jsx
const analyticsQuery = useOperationsAnalyticsData({ dateFrom: operationalDate, dateTo: tomorrowDate });
const workbenchQuery = useOperationsTaskList(dashboardTaskState);

<OperationsAnalyticsPanel analytics={analyticsQuery.analytics} error={analyticsQuery.error} onRetry={analyticsQuery.retry} />
<OperationsWorkbench orders={workbenchQuery.orders} onLoadMore={workbenchQuery.nextPage} />
```

Add an `enabled` option to each data hook and pass exact route predicates: analytics and dashboard workbench use `isDashboardView`; assignment review uses `workspaceView === 'assignments'`; returns use `workspaceView === 'returns'`; teams use `workspaceView === 'teams'`; follow-up uses `workspaceView === 'follow-up'`. Disabled hooks create no controller, timer, listener, or network request. Lazy-load analytics charts and below-the-fold monitoring with an `IntersectionObserver` boundary while keeping the top analytics request immediate.

- [ ] **Step 4: Implement mutation-aware invalidation**

Use `classifyTaskMutation`. `replace` updates the row in place; `refetch` removes it and reloads page one. Both call analytics `invalidate()` once. An uncertain mutation fetches `/api/operations/orders/:id` before any page-wide retry.

- [ ] **Step 5: Run dashboard and mutation tests**

Run: `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/pages/OperationsManagerWorkspace.test.js src/hooks/useOperationsDataQueries.test.js src/utils/operations/taskQuery.test.js`

Expected: PASS with two initial operations-data requests and one analytics invalidation per mutation.

- [ ] **Step 6: Commit dashboard split**

```bash
git add frontend/src/pages/OperationsManagerWorkspace.jsx frontend/src/pages/OperationsManagerWorkspace.test.js frontend/src/components/OperationsAnalytics.jsx frontend/src/components/operations/Analytics/OperationsAnalyticsPanel.jsx frontend/src/components/operations/Workbench/OperationsWorkbench.jsx frontend/src/hooks/useOperationsWorkspaceData.js frontend/src/index.css
git commit -m "feat: separate operations analytics from raw orders"
```

### Task 9: Add performance evidence tooling and complete verification

**Files:**
- Create: `scripts/operations-performance-budget.mjs`
- Create: `tests/operations-performance-budget.test.js`
- Create: `docs/operations-performance-evidence.md`
- Modify: `package.json`
- Modify: `ARCHITECTURE.md`
- Modify: `API.md`
- Modify: `DATABASE.md`

**Interfaces:**
- Consumes: baseline and candidate JSON files containing scoped request count, bytes, raw rows, DOM nodes, Worker samples, and DB samples.
- Produces: a machine-readable pass/fail report against the exact budgets in the approved spec.

- [ ] **Step 1: Write failing budget evaluator tests**

```js
test("rejects a candidate that improves percentage but misses absolute p95", () => {
  const result = evaluateOperationsBudget(baseline, { ...candidate, workerListP95Ms: 650 });
  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /workerListP95Ms/);
});
```

Also test 2/3 request ceilings, 40-row ceiling, 60%/70% byte reductions, 40% DOM reduction, 500/1000 ms Worker limits, 250 ms DB p95, and 10% no-regression rule.

- [ ] **Step 2: Run the evaluator test and verify failure**

Run: `node --test tests/operations-performance-budget.test.js`

Expected: FAIL because the evaluator does not exist.

- [ ] **Step 3: Implement deterministic budget evaluation**

```js
export function evaluateOperationsBudget(baseline, candidate) {
  const withinRegression = (name) => candidate[name] <= baseline[name] * 1.10;
  const checks = {
    dashboardRequests: candidate.dashboardRequests <= 2,
    taskRequests: candidate.taskRequests <= 3,
    maxRows: candidate.maxTaskRows <= 40,
    dashboardBytes: candidate.dashboardBytes <= baseline.dashboardBytes * 0.40,
    weeklyBytes: candidate.weeklyBytes <= baseline.weeklyBytes * 0.30,
    domNodes: candidate.taskDomNodes <= baseline.taskDomNodes * 0.60,
    workerP95: Math.max(candidate.workerAnalyticsP95Ms, candidate.workerListP95Ms) <= 500,
    workerP99: Math.max(candidate.workerAnalyticsP99Ms, candidate.workerListP99Ms) <= 1000,
    databaseP95: Math.max(candidate.dbAnalyticsP95Ms, candidate.dbListP95Ms) <= 250,
    noP95Regression: ["workerAnalyticsP95Ms", "workerListP95Ms", "dbAnalyticsP95Ms", "dbListP95Ms"].every(withinRegression),
  };
  return { ok: Object.values(checks).every(Boolean), checks, failures: Object.keys(checks).filter((key) => !checks[key]) };
}
```

Add `npm run ops:performance:check -- --baseline <file> --candidate <file>`. Evidence docs state that remote measurements require a separately approved, locked/controlled Staging window; no fabricated result or unmeasured performance claim is permitted.

- [ ] **Step 4: Run all local verification required by the repository**

Run:

```bash
node --test tests/operations-performance-budget.test.js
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
```

Expected: all local tests, lint, builds, gates, dry-runs, and diff checks pass. These results do not satisfy the remote performance budget.

- [ ] **Step 5: Perform database and runtime evidence only in approved isolated Staging**

Before any remote command, verify the linked ref is exactly `dfxmvsydcjabmlkzmsru`. Apply the migration only after explicit Staging authorization, then run migration parity, security/performance advisors, representative `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` reads, and the same baseline/candidate measurement profile. Keep `APP_ENABLED=false` except during a separately approved test window. Stop immediately if any command resolves to Production ref `ebpdlfweiojtqwrragzc`.

- [ ] **Step 6: Update canonical docs and commit verification tooling**

```bash
git add scripts/operations-performance-budget.mjs tests/operations-performance-budget.test.js docs/operations-performance-evidence.md ARCHITECTURE.md API.md DATABASE.md package.json
git commit -m "test: enforce operations performance budgets"
```

## Completion Gate

Implementation is locally complete only after Tasks 1–9 and all local verification commands pass. It is performance-verified only after the separately authorized Staging baseline/candidate comparison passes every budget and the database advisors/query plans are recorded. Neither condition authorizes Production deployment or mutation.
