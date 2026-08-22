# Modern Staging Workspaces and Technician Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the obsolete resource-heavy Staging workspaces with the modern bounded Production interaction model while preserving the complete school-project system and adding focused regional technician-manager lists, filters, and distribution.

**Architecture:** Keep the project worktree as the integration base and selectively reconcile the modern read services, query hooks, compact lists, and navigation from `origin/main`. Ordinary operations, technician-manager service orders, technician-manager project schools, team summaries, and announcements remain separate route-driven data domains; authorization and pagination are enforced by the Worker before React receives rows.

**Tech Stack:** React 18, React Router, Jest/React Testing Library, Cloudflare Workers, Node test runner, Supabase Postgres/PostgREST/RPC, Playwright, Wrangler.

**Spec:** `docs/superpowers/specs/2026-08-20-staging-modern-workspaces-and-technician-manager-design.md`

## Global Constraints

- Target Staging only; never deploy or migrate Production.
- Staging Supabase ref is exactly `dfxmvsydcjabmlkzmsru`.
- Preserve the school-project command center, planning, registry, execution, customer portal, and manager project portfolio.
- Do not wholesale-merge or check out `origin/main` files over the dirty project worktree.
- Default list page size is 50; maximum accepted page size is 100.
- Do not introduce interval polling.
- Search executes only on form submission and never auto-opens a matching order.
- Ordinary technicians never receive manager project, team, or distribution permissions.
- Use Node 24 from `/home/bob/.nvm/versions/node/v24.18.1/bin` for JavaScript verification.
- Read `.env.e2e` by sourcing it only; never print credentials or read the file wholesale.
- Required Worker and frontend verification from `AGENTS.md` remains mandatory.

## File Map

### Focused operations reads

- `edge-api/src/services/operationsReadContract.js`: validates bounded operations list and analytics queries.
- `edge-api/src/services/operationsReadService.js`: returns analytics, reference data, and one canonical order without raw dashboard rows.
- `frontend/src/utils/operations/taskQuery.js`: serializes stable query state.
- `frontend/src/hooks/useOperationsTaskList.js`: abortable, deduplicated, route-scoped task-page controller.
- `frontend/src/hooks/useOperationsAnalyticsData.js`: separately cached aggregate analytics.
- `frontend/src/hooks/useOperationsReferenceData.js`: separately cached technician and area filter references.
- `frontend/src/components/operations/Tasks/OperationsTaskFilters.jsx`: submitted task filters.
- `frontend/src/components/operations/Tasks/OperationsTaskList.jsx`: compact paginated task rows.
- `frontend/src/components/operations/Tasks/OperationsOrderPageView.jsx`: focused order detail composition.

### Technician reads and manager summaries

- `edge-api/src/services/technicianOrdersQuery.js`: validates technician-manager list filters and intersects requested technician with authorized scope.
- `edge-api/src/services/ordersService.js`: uses the bounded technician query and returns only the active page plus metadata.
- `edge-api/src/services/technicianTeamSummaryService.js`: top-level manager-only team summary endpoint.
- `supabase/migrations/<generated_timestamp>_technician_manager_team_summary.sql`: bounded team aggregate RPC, created with `supabase migration new` and executable only by the backend role.
- `frontend/src/hooks/useTechnicianOrderList.js`: ordinary-order query state and cancellation.
- `frontend/src/components/technician/TechnicianOrderFilters.jsx`: explicit-submit filters.
- `frontend/src/components/technician/TechnicianOrderList.jsx`: responsive 50-row list.
- `frontend/src/pages/TechnicianTeamManagement.jsx`: team summaries and technician-focused navigation.

### Integration surfaces

- `frontend/src/pages/OperationsManagerWorkspace.jsx`: compact operations shell using focused reads.
- `frontend/src/pages/TechnicianWorkspace.jsx`: technician route shell; does not own all manager-domain data.
- `frontend/src/pages/TechnicianManagerProjects.jsx`: existing project-only manager portfolio, loaded only on its route.
- `frontend/src/utils/workspaceNavigation.js`: modern role navigation plus preserved project links.
- `frontend/src/components/WorkspaceSidebar.jsx`: renders the reconciled navigation without obsolete technician date destinations.
- `frontend/src/App.js`: focused order route and legacy technician date normalization.

---

### Task 1: Commit the verified school-project Staging baseline

**Files:**
- Verify and commit the currently dirty school execution, customer access, planning safety, technician-manager project, documentation, seed, and E2E files already deployed to Staging.
- Exclude: `/home/bob/rentit/.env.e2e`, `/home/bob/rentit/.env.e2e.seed`, generated `frontend/build/`, Playwright reports, screenshots, and any root `wrangler.jsonc`.

**Interfaces:**
- Consumes: deployed Staging behavior from the preceding project-execution and technician-manager phases.
- Produces: a clean, reviewable Git baseline on which later UI reconciliation commits can be isolated.

- [ ] **Step 1: Confirm the exact branch, project ref, and absence of accidental root config**

Run:

```bash
export PATH=/home/bob/.nvm/versions/node/v24.18.1/bin:$PATH
test "$(git branch --show-current)" = "agent/project-workspace-staging"
test "$(tr -d '\n' < supabase/.temp/project-ref)" = "dfxmvsydcjabmlkzmsru"
test ! -e wrangler.jsonc
git status --short
```

Expected: all three assertions pass; status contains only known project-worktree changes and no environment files.

- [ ] **Step 2: Re-run the pre-existing baseline tests before staging files**

Run:

```bash
npm --prefix edge-api test
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
```

Expected: Worker tests pass (at least 449), frontend tests pass (at least 171), and frontend Worker tests pass 7/7.

- [ ] **Step 3: Stage only the already-deployed project baseline**

Run:

```bash
git add -- API.md ARCHITECTURE.md DATABASE.md docs/E2E_TESTING.md \
  edge-api/src edge-api/test edge-api/wrangler.toml \
  frontend/src frontend/package.json package.json package-lock.json \
  scripts/seed-staging-e2e.mjs tests/seed-staging-e2e.test.js \
  tests/staging-auth.spec.js tests/staging-project-command-navigation.spec.js \
  tests/staging-project-planning-ready.spec.js \
  supabase/migrations/20260820074429_project_execution_lifecycle.sql \
  supabase/migrations/20260820074432_project_customer_access.sql \
  supabase/migrations/20260820090334_prevent_stale_project_plan_approval.sql \
  supabase/migrations/20260820091603_prevent_project_plan_version_rollback.sql \
  supabase/migrations/20260820095534_add_project_site_technician_assignment.sql \
  docs/superpowers/plans/2026-08-20-project-customer-access-plan.md \
  docs/superpowers/plans/2026-08-20-school-project-execution-lifecycle-plan.md \
  docs/superpowers/specs/2026-08-20-school-project-execution-and-customer-access.md
git diff --cached --check
git diff --cached --stat
```

Expected: no whitespace errors and no `.env`, build, report, or root Wrangler file is staged.

- [ ] **Step 4: Commit the baseline**

```bash
git commit -m "feat: complete staged school project execution"
```

Expected: the remaining worktree is clean except for this implementation plan if it was not committed with the documentation task.

### Task 2: Add focused operations read contracts to the Staging Worker

**Files:**
- Create: `edge-api/src/services/operationsReadContract.js`
- Create: `edge-api/src/services/operationsReadService.js`
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `edge-api/src/services/ordersService.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Test: `edge-api/test/operationsReadContract.test.js`
- Test: `edge-api/test/operationsReadService.test.js`
- Test: `edge-api/test/operationsOrderList.test.js`
- Test: `edge-api/test/routeMatcher.test.js`
- Test: `edge-api/test/routeHandlers.test.js`
- Test: `edge-api/test/supabaseAdapter.test.js`

**Interfaces:**
- Consumes: the existing analytics migration `20260809040920_operations_dashboard_analytics.sql`, `readTechnicians(env)`, `readInternalAreaClusters(env)`, and `readServiceOrderById(env, id)`. Task 2 must add the missing `db.operations.getDashboardAnalytics(query)` adapter method rather than assuming it already exists.
- Produces: `readOperationsListQuery(url)`, `getOperationsAnalytics(request, url, env)`, `getOperationsReferenceData(request, env)`, and `getOperationsOrderById(request, id, env)`.

- [ ] **Step 1: Write failing contract and authorization tests**

Add tests equivalent to these assertions, while preserving all current route cases:

```js
test('operations list query caps pages and requires a submitted search', () => {
  const query = readOperationsListQuery(new URL(
    'https://example.test/api/operations/orders?page=1&pageSize=500&search=SO-42'
  ));
  assert.equal(query.pagination.pageSize, 100);
  assert.equal(query.filters.search, 'SO-42');
  assert.throws(
    () => readOperationsListQuery(new URL('https://example.test/api/operations/orders?search=x')),
    /Invalid search/
  );
});

it('rejects technician access to focused operations reads', async () => {
  const service = createService({ requireRoles: async () => null });
  const request = new Request('https://example.test/api/operations/reference-data');
  assert.equal((await service.getOperationsReferenceData(request, {})).status, 403);
});
```

Add route expectations for:

```js
['GET', '/api/operations/analytics', 'operationsAnalytics', {}]
['GET', '/api/operations/reference-data', 'operationsReferenceData', {}]
['GET', '/api/operations/orders/ORD-42', 'operationsOrderGet', { id: 'ORD-42' }]
```

Add adapter/list assertions that the default page is 50, requested 500 is capped to 100, an unfiltered request remains a limited PostgREST request, cursor and effective task-date pagination reach persistence, `technicianId=unassigned`, `slaRisk`, prefix search, and city aliases are applied before pagination, and the response remains flat with top-level `orders`, `pageSize`, `hasMore`, and `nextCursor`.

- [ ] **Step 2: Run focused tests and confirm they fail**

Run:

```bash
node --test edge-api/test/operationsReadContract.test.js \
  edge-api/test/operationsReadService.test.js \
  edge-api/test/operationsOrderList.test.js \
  edge-api/test/routeMatcher.test.js \
  edge-api/test/routeHandlers.test.js \
  edge-api/test/supabaseAdapter.test.js
```

Expected: FAIL because the focused contract, service, and routes do not exist.

- [ ] **Step 3: Port the reviewed Production contracts without replacing project services**

Use `origin/main` versions of the two new service files as the line-by-line reference. Preserve these exact bounds and exports:

```js
const PAGE_SIZE_DEFAULT = 50;
const PAGE_SIZE_MAX = 100;
assert.equal(typeof readOperationsListQuery, 'function');
assert.equal(typeof readAnalyticsQuery, 'function');
assert.deepEqual(Object.keys(createOperationsReadService(dependencies)).sort(), [
  'getOperationsAnalytics', 'getOperationsOrderById', 'getOperationsReferenceData'
]);
```

Wire only additive route handlers:

```js
{ id: 'operationsAnalytics', method: 'GET', path: '/api/operations/analytics' }
{ id: 'operationsReferenceData', method: 'GET', path: '/api/operations/reference-data' }
{ id: 'operationsOrderGet', method: 'GET', pattern: /^\/api\/operations\/orders\/((?:ORD-)?[1-9]\d{0,15})$/i }
```

Place the numeric order-detail pattern after every exact `/api/operations/orders/*` route. Add negative route tests proving `import-jobs`, `status-updates`, `assignment-review`, messages, and WhatsApp routes are never captured. Keep all project, auth-session, import, and technician-project routes already present in Staging.

- [ ] **Step 4: Use the bounded list parser in the existing operations order list**

In `listServiceOrders`, replace ad-hoc pagination parsing only for `/api/operations/orders` with:

```js
const query = readOperationsListQuery(new URL(request.url));
const page = await db.operations.listServiceOrderRowsForApi({
  filters: query.filters,
  sort: query.sort,
  cursor: query.cursor,
  pagination: query.pagination,
  includeTotal: query.includeTotal,
  useEffectiveTaskDatePagination: query.sort.by === 'scheduledDate',
  user,
});
```

Use this path only when `url.pathname === '/api/operations/orders'`; preserve `/api/orders` as the tested legacy contract. Return the established flat contract `{ orders, items, page, pageSize, total, totalPages, hasMore, nextCursor, totalExact, filters, sort, currentUser }`; do not nest pagination because the modern hook reads `data.orders` and `data.nextCursor`.

Add the selective adapter pieces required by that contract: bounded unfiltered PostgREST reads, cursor predicates with stable tie-breaking, effective task-date pagination, unassigned/SLA/city-alias/prefix-search filters, and the analytics RPC adapter. Do not copy the Production adapter wholesale or remove project/auth methods.

- [ ] **Step 5: Run focused and full Worker verification**

Run:

```bash
node --test edge-api/test/operationsReadContract.test.js edge-api/test/operationsReadService.test.js \
  edge-api/test/operationsOrderList.test.js edge-api/test/routeMatcher.test.js \
  edge-api/test/routeHandlers.test.js edge-api/test/supabaseAdapter.test.js
npm --prefix edge-api test
npm --prefix edge-api run lint
```

Expected: all tests and lint pass.

- [ ] **Step 6: Commit**

```bash
git add edge-api/src/services/operationsReadContract.js edge-api/src/services/operationsReadService.js \
  edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js \
  edge-api/src/services/applicationService.js edge-api/src/services/ordersService.js edge-api/src/db/supabaseAdapter.js \
  edge-api/test/operationsReadContract.test.js edge-api/test/operationsReadService.test.js \
  edge-api/test/operationsOrderList.test.js edge-api/test/routeMatcher.test.js \
  edge-api/test/routeHandlers.test.js edge-api/test/supabaseAdapter.test.js
git commit -m "feat: add bounded operations read contracts"
```

### Task 3: Reconcile the compact Production operations UI while preserving project routes

**Files:**
- Create: `frontend/src/utils/operations/taskQuery.js`
- Create: `frontend/src/utils/operations/taskRoutes.js`
- Create: `frontend/src/utils/operations/taskExport.js`
- Modify: `frontend/src/utils/operations/events.js`
- Create: `frontend/src/hooks/useOperationsTaskList.js`
- Create: `frontend/src/hooks/useOperationsAnalyticsData.js`
- Create: `frontend/src/hooks/useOperationsReferenceData.js`
- Create: `frontend/src/hooks/useCanonicalTaskSearch.js`
- Create: `frontend/src/components/operations/Tasks/OperationsTaskFilters.jsx`
- Create: `frontend/src/components/operations/Tasks/OperationsTaskList.jsx`
- Create: `frontend/src/components/operations/Tasks/OperationsOrderPageView.jsx`
- Create: `frontend/src/components/operations/Workbench/OperationsOrderDetails.jsx`
- Create: `frontend/src/components/operations/Workbench/OperationsOrderAssignmentPanel.jsx`
- Modify: `frontend/src/components/operations/Workbench/OperationsOrderDrawer.jsx`
- Create: `frontend/src/pages/OperationsOrderPage.jsx`
- Modify: `frontend/src/services/operationsApi.js`
- Modify: `frontend/src/services/api.js`
- Modify: `frontend/src/repositories/coreRepository.js`
- Modify: `frontend/src/pages/InternalDailyTasks.jsx`
- Modify: `frontend/src/pages/OperationsManagerWorkspace.jsx`
- Modify: `frontend/src/App.js`
- Modify: `frontend/src/index.css`
- Test: `frontend/src/utils/operations/taskQuery.test.js`
- Test: `frontend/src/utils/operations/taskRoutes.test.js`
- Test: `frontend/src/utils/operations/taskExport.test.js`
- Test: `frontend/src/utils/operations/events.test.js`
- Test: `frontend/src/hooks/useOperationsDataQueries.test.js`
- Test: `frontend/src/hooks/useCanonicalTaskSearch.test.js`
- Test: `frontend/src/components/operations/Tasks/OperationsTaskFilters.test.jsx`
- Test: `frontend/src/components/operations/Tasks/OperationsTaskList.test.js`
- Test: `frontend/src/components/operations/Tasks/OperationsOrderPageView.test.jsx`
- Test: `frontend/src/components/operations/Workbench/OperationsOrderDetails.test.jsx`
- Test: `frontend/src/pages/OperationsManagerWorkspace.test.js`
- Test: `frontend/src/services/operationsApi.test.js`
- Test: `frontend/src/repositories/coreRepository.test.js`

**Interfaces:**
- Consumes: Task 2 focused Worker endpoints.
- Produces: `buildTaskListParams(state)`, `useOperationsTaskList(state, options)`, `useOperationsAnalyticsData(range, options)`, and `useOperationsReferenceData(options)`.
- Pagination is cursor-only. React sends `cursor` and `pageSize: 50`, consumes `nextCursor`, and never sends or derives a numeric `page` for this focused contract.

- [ ] **Step 1: Write failing query and request-deduplication tests**

Add these behaviors to `taskQuery.test.js` and `useOperationsDataQueries.test.js`:

```js
expect(buildTaskListParams({
  cursor: '', search: 'SO-42', status: 'pending', activeDate: '2026-08-20'
})).toMatchObject({
  pageSize: 50, search: 'SO-42', status: 'pending',
  dateFrom: '2026-08-20', dateTo: '2026-08-20'
});
expect(buildTaskListParams({ activeDate: '2026-08-20' })).not.toHaveProperty('page');

expect(fetcher).toHaveBeenCalledTimes(1); // two subscribers share one in-flight key
expect(abortedRequest.signal.aborted).toBe(true); // route/filter key retired
```

- [ ] **Step 2: Run and confirm failure**

```bash
npm --prefix frontend run test:ci -- --runTestsByPath \
  src/utils/operations/taskQuery.test.js \
  src/hooks/useOperationsDataQueries.test.js
```

Expected: FAIL because the query utilities and hooks are missing.

- [ ] **Step 3: Port query utilities and hooks from the reviewed Production files**

Reconcile commits `8a7f00d`, `7b02276`, `a183062`, `58ed204`, `7693483`, and `19967df`. Also bring the event-origin guard and its tests from `19967df`; the hooks import `createOperationsEventOriginGuard` and cannot be ported independently from `frontend/src/utils/operations/events.js`. Keep these exact limits:

```js
export const TASK_STALE_MS = 5 * 60 * 1000;
export const ANALYTICS_STALE_MS = 10 * 60 * 1000;
export const REFERENCE_STALE_MS = 10 * 60 * 1000;
export const TASK_CACHE_MAX_KEYS = 10;
export const TASK_PAGE_SIZE = 50;
```

Every inactive hook receives `{ enabled: false }`, disposes its controller, and returns an empty non-loading state.
Do not preserve Production's historical page size of 40 in `taskQuery`, task export, repository defaults, or test expectations. Do not add interval polling.

- [ ] **Step 4: Write failing compact-list and explicit-search tests**

```jsx
render(<OperationsTaskFilters value={value} labels={labels} onSubmit={onSubmit} onChange={onChange} />);
fireEvent.change(screen.getByLabelText(labels.search), { target: { value: 'SO-42' } });
expect(onSubmit).not.toHaveBeenCalled();
fireEvent.click(screen.getByRole('button', { name: labels.searchButton }));
expect(onChange).not.toHaveBeenCalledWith('search', expect.anything());
expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ search: 'SO-42', cursor: '' }));

expect(document.querySelectorAll('[data-order-row]')).toHaveLength(50);
```

Port and adjust the query, route, export, API, repository, canonical-search, and event tests. Production's combined task-list test currently expects search to propagate after two characters; replace that assertion with the explicit-submit behavior above. Assert separately that the request uses `pageSize: 50`, two subscribers share one in-flight request, an obsolete cursor/filter request is aborted, and an inactive hook performs no request.

- [ ] **Step 5: Implement compact list, filters, details, and route**

Use `181f3e2` for the compact list, order route, and shared order details; `941c148` for canonical URL replacement, route, and bounded export integration; `0af2392` for query hardening; `68d53b7` for the focused analytics dashboard; and `5359871` for assignment details and internal chat. These are selective references, not commits to cherry-pick wholesale.

Use the Production task components as structure, with deliberate differences required by the spec:

```jsx
<form onSubmit={(event) => {
  event.preventDefault();
  onSubmit({ ...value, search: searchDraft.trim(), cursor: '' });
}}>
  <input aria-label={labels.search} value={searchDraft} onChange={updateDraft} />
  <button type="submit">{labels.searchButton}</button>
</form>
```

```js
const PAGE_SIZE = 50;
```

Do not retain the Production behavior that submits search automatically after two characters.
All non-search filters may continue to apply immediately, clearing `cursor`; typing in the search field changes local draft state only. An empty submitted search intentionally clears the active search. Search submission must update the canonical URL without opening a matching order. Only row activation or the explicit open action may open a drawer or navigate to an order route.

Create `useCanonicalTaskSearch.js` and its test rather than leaving `InternalDailyTasks` with an unresolved import. Create `OperationsOrderDetails.jsx` and `OperationsOrderAssignmentPanel.jsx` with their focused tests before using `OperationsOrderPageView`; selectively refactor `OperationsOrderDrawer` to share the details component while preserving the existing Staging return actions and internal chat. A direct order page must reconcile router state with a fresh `getOrderById` read and render explicit loading, 404, and error states.

In `operationsApi.js`, add only `getAnalytics`, `getReferenceData`, `getOrderById`, and `listTaskPage` (and any already-supported focused method proven necessary by a test). In `api.js`, add only their remote wrappers plus the event-origin propagation required to suppress a mutation's own refresh. Do not replace either service file.

In `coreRepository.js`, retain the `projectsService` import and the entire existing `projects` repository object. Merge only the focused operations reads, cursor-bounded date/range helpers, and tested mutation origin options. The date/range helpers default to 50, cap at 100, stop on a missing/repeated `nextCursor`, and never infer completion from `items.length < pageSize`.

- [ ] **Step 6: Replace eager operations list rendering with focused hooks**

Mount the modern focused dashboard only for the dashboard route. It may use hooks that are always enabled while that dashboard component is mounted, or use the following explicit gates in a shared shell:

```js
const analyticsQuery = useOperationsAnalyticsData(analyticsRange, { enabled: workspaceView === 'dashboard' });
const workbenchQuery = useOperationsTaskList(taskState, { enabled: workspaceView === 'dashboard' });
const referenceQuery = useOperationsReferenceData({ enabled: workspaceView === 'dashboard' || workspaceView === 'assignments' });
```

Do not combine these two lifecycle patterns. In either implementation, leaving the dashboard retires its query controller, and assignments/teams/returns/follow-up preserve their existing Staging behavior without eager dashboard reads.

`InternalDailyTasks` uses only `useOperationsTaskList` and `useOperationsReferenceData`; it must not call the legacy full dashboard reader. Its daily and range URLs remain canonical and cursor-only.

In `App.js`, add `/admin/operations/orders/:orderId` before `/admin/operations/*` and `/operations-manager/orders/:orderId` before `/operations-manager/*`. Preserve the `ProjectWorkspace` import and every existing Staging project route, including `/admin/projects`, `/admin/projects/:projectId`, `/operations-manager/projects`, and `/operations-manager/projects/:projectId`. Do not copy the Production deletions of project routes, project services, or project repository methods.

Port CSS by reviewed hunk or scoped selector only: `.operations-task-*`, `.operations-order-*`, the modern `.ops-dashboard-*` selectors, and the assignment/detail selectors actually used by the new components. Never replace `index.css`; retain all school registry, project planning/execution, customer-project, and technician-manager project styles. Run a post-merge search proving those project selector families still exist.

- [ ] **Step 7: Run focused and full frontend checks**

```bash
npm --prefix frontend run test:ci -- --runTestsByPath \
  src/utils/operations/taskQuery.test.js \
  src/utils/operations/taskRoutes.test.js \
  src/utils/operations/taskExport.test.js \
  src/utils/operations/events.test.js \
  src/hooks/useOperationsDataQueries.test.js \
  src/hooks/useCanonicalTaskSearch.test.js \
  src/components/operations/Tasks/OperationsTaskFilters.test.jsx \
  src/components/operations/Tasks/OperationsTaskList.test.js \
  src/components/operations/Tasks/OperationsOrderPageView.test.jsx \
  src/components/operations/Workbench/OperationsOrderDetails.test.jsx \
  src/services/operationsApi.test.js \
  src/repositories/coreRepository.test.js \
  src/pages/OperationsManagerWorkspace.test.js
npm --prefix frontend run test:ci
npm --prefix frontend run lint
```

Then verify preservation explicitly:

```bash
rg -n "ProjectWorkspace|/admin/projects|/operations-manager/projects" frontend/src/App.js
rg -n "projectsService|projects:" frontend/src/repositories/coreRepository.js frontend/src/services/api.js
rg -n "customer-project-|tech-manager-project-|project-(workspace|planning|execution|school)" frontend/src/index.css
```

Expected: all tests pass; tests prove explicit search, cursor-only `pageSize: 50`, request deduplication and cancellation, no inactive request, direct-order error handling, assignment detail behavior, and preserved project routes/repository/styles.

- [ ] **Step 8: Commit**

```bash
git add frontend/src/utils/operations frontend/src/hooks/useOperationsTaskList.js \
  frontend/src/hooks/useOperationsAnalyticsData.js frontend/src/hooks/useOperationsReferenceData.js \
  frontend/src/hooks/useCanonicalTaskSearch.js \
  frontend/src/components/operations/Tasks frontend/src/pages/OperationsOrderPage.jsx \
  frontend/src/components/operations/Workbench/OperationsOrderDetails.jsx \
  frontend/src/components/operations/Workbench/OperationsOrderAssignmentPanel.jsx \
  frontend/src/components/operations/Workbench/OperationsOrderDrawer.jsx \
  frontend/src/pages/InternalDailyTasks.jsx frontend/src/pages/OperationsManagerWorkspace.jsx \
  frontend/src/services/operationsApi.js frontend/src/services/api.js \
  frontend/src/repositories/coreRepository.js frontend/src/App.js frontend/src/index.css \
  frontend/src/hooks/useOperationsDataQueries.test.js frontend/src/hooks/useCanonicalTaskSearch.test.js \
  frontend/src/services/operationsApi.test.js frontend/src/repositories/coreRepository.test.js
git commit -m "feat: restore compact operations workspaces"
```

### Task 4: Add bounded technician-manager order queries and team summaries

**Files:**
- Create: `edge-api/src/services/technicianOrdersQuery.js`
- Create: `edge-api/src/services/technicianTeamSummaryService.js`
- Create with Supabase CLI: `supabase/migrations/<generated_timestamp>_technician_manager_team_summary.sql`
- Modify: `edge-api/src/services/applicationService.js`
- Modify: `edge-api/src/services/ordersService.js`
- Modify: `edge-api/src/db/supabaseAdapter.js`
- Modify: `edge-api/src/routeMatcher.js`
- Modify: `edge-api/src/routeHandlers.js`
- Test: `edge-api/test/technicianOrdersQuery.test.js`
- Test: `edge-api/test/technicianOrdersService.test.js`
- Test: `edge-api/test/technicianTeamSummaryService.test.js`
- Test: `edge-api/test/technicianManagerTeamSummaryMigration.test.js`
- Test: `edge-api/test/supabaseAdapter.test.js`
- Test: `edge-api/test/routeMatcher.test.js`
- Test: `edge-api/test/routeHandlers.test.js`

**Interfaces:**
- Consumes: authenticated technician, `operations.getTechnicianRowForUser`, `operations.listTeamTechnicianRows`, linked team technicians, and existing project assignment tables.
- Produces: `readTechnicianOrdersQuery(url, context)`, paginated `/api/technician/orders`, and manager-only `GET /api/technician/team-summary`.
- Compatibility: keep the current technician response shape and the legacy query keys used by `/api/operations/technician/orders`; do not deploy Task 4 independently from Task 5.

- [ ] **Step 1: Write failing query-scope tests**

```js
const context = { managerTechnicianId: 10, scopedTechnicianIds: [10, 11, 12], isRegionalLead: true };
const scoped = readTechnicianOrdersQuery(
  new URL('https://example.test/api/technician/orders?technicianId=11&pageSize=500'),
  context
);
assert.deepEqual(scoped.technicianIds, [11]);
assert.equal(scoped.pageSize, 100);
assert.throws(
  () => readTechnicianOrdersQuery(new URL('https://example.test/api/technician/orders?technicianId=99'), context),
  (error) => error.status === 403
);
```

Also assert:

```js
assignmentState=pending_distribution // maps to manager technician id 10
district=Al Olaya                  // bounded to 80 characters
search=05                          // accepted only when submitted and at least 2 characters
workQueue=follow-up                // bounded manager/technician follow-up queue
operationalDate=2026-08-20         // ISO date used for overdue follow-up
slaRisk=true                       // strict boolean flag
```

Cover these compatibility and authorization cases before implementation:

- `page`, `pageSize`, and legacy `limit` default to `1/50` and cap the page size at `100`;
- legacy `includeCompleted`, `completedLimit`, `q`, `from`, and `to` remain accepted and bounded;
- `source`, `status`, `city`, `district`, `dateFrom`, `dateTo`, `workQueue`, `operationalDate`, and `slaRisk` are validated and bounded;
- an ordinary technician always resolves to their own single technician ID, and a supplied different `technicianId` returns `403`;
- a manager may narrow to themself or a linked member, while a cross-team ID returns `403` rather than an empty result;
- `pending_distribution` resolves to the manager's technician ID, never to globally unassigned orders;
- invalid date ranges, one-character searches, invalid assignment states, and invalid numeric values return `400`;
- unknown query keys have no effect, preserving compatibility with harmless client metadata.

- [ ] **Step 2: Run and confirm failure**

```bash
node --test edge-api/test/technicianOrdersQuery.test.js \
  edge-api/test/technicianOrdersService.test.js \
  edge-api/test/technicianTeamSummaryService.test.js
```

Expected: FAIL because the focused query and summary services and the bounded service integration do not exist.

- [ ] **Step 3: Implement the bounded technician query contract**

```js
export function readTechnicianOrdersQuery(url, context) {
  const page = readInteger(url, 'page', 1, 1, 100000);
  const pageSize = readInteger(url, 'pageSize', 50, 1, 100);
  const requestedId = readOptionalPositiveId(url, 'technicianId');
  const authorizedIds = new Set(context.scopedTechnicianIds.map(Number));
  if (requestedId && !authorizedIds.has(requestedId)) throw forbidden('Technician outside manager team');
  const technicianIds = !context.isRegionalLead
    ? [Number(context.managerTechnicianId)]
    : requestedId
      ? [requestedId]
      : url.searchParams.get('assignmentState') === 'pending_distribution'
        ? [Number(context.managerTechnicianId)]
        : [...authorizedIds];
  return { page, pageSize, offset: (page - 1) * pageSize, technicianIds, filters };
}
```

Recognize the current and new bounded query keys: `page`, `pageSize`, `limit`, `includeCompleted`, `completedLimit`, `search`, `q`, `source`, `status`, `technicianId`, `assignmentState`, `city`, `district`, `dateFrom`, `from`, `dateTo`, `to`, `workQueue`, `operationalDate`, and `slaRisk`. Ignore unknown keys, but reject malformed recognized values. The context uses the real fields `isRegionalLead`, `managerTechnicianId`, and `scopedTechnicianIds`; do not invent `context.manager`.

The service must derive the context from the authenticated profile:

```js
const isRegionalLead = technician.team_role === 'manager' && !technician.manager_technician_id;
const teamRows = isRegionalLead
  ? (await db.operations.listTeamTechnicianRows(technician.id)).results || []
  : [];
const scopedTechnicianIds = isRegionalLead
  ? [technician.id, ...teamRows.map((row) => row.id)]
  : [technician.id];
```

This hierarchy link is the read authority. Coverage, city, and region labels are filters or presentation data, not an alternative authorization boundary. Preserve ordinary-technician closure, OTP, optional-photo, return, and follow-up behavior.

- [ ] **Step 4: Apply district and intersected technician filters before pagination**

Add `district` to `applySupabaseServiceOrderFilters`:

```js
if (filters.district) {
  params.district = `eq.${String(filters.district).trim()}`;
}
```

Pass only the already-intersected `technicianIds` to `listServiceOrderRowsForApi`; never pass both arbitrary `technicianId` and manager scope.

Add integration and adapter tests proving that technician scope, submitted search, location, status, work queue, and dates are applied before `limit`/`offset`. The service response remains:

```js
{
  technician, isRegionalLead, teamTechnicians,
  pricing, timeStandards, areaClusters,
  orders, completedOrders,
  pagination: { page, pageSize, hasMore },
  completedPagination
}
```

The current imported-exception merge must also become bounded. Add a scoped adapter read for imported exception orders that accepts only normalized match tokens for the authenticated technician/team and applies the same status, search, location, date, `workQueue`, and `operationalDate` filters before its limit. Merge the two already-scoped result sets by ID, sort once, and then slice the requested page. Cap the combined merge window at `1,000` rows and return `400` for a deeper offset instead of reading an unbounded history. Do not append the existing global 250-row exception candidate set after pagination, because that can exceed `pageSize`, omit a matching exception, and report incorrect `hasMore`.

Task 4 may temporarily make the old frontend's `pageSize=200` request resolve to the new maximum of `100`; Task 5 changes that caller to `50`. Treat Tasks 4 and 5 as one atomic compatibility chain and do not deploy between them.

- [ ] **Step 5: Create and test the aggregate team summary migration**

Create the migration through the repository-linked Supabase CLI rather than choosing a timestamp manually:

```bash
supabase migration new technician_manager_team_summary
```

Use the exact generated file name in the migration test and commit. Do not rename it to `20260820110000_technician_manager_team_summary.sql`.

The migration must expose this backend-only contract:

```sql
create function public.get_technician_manager_team_summary(p_manager_user_id bigint)
returns table (
  technician_id bigint,
  user_id bigint,
  technician_name text,
  technician_status text,
  coverage_json jsonb,
  active_order_count bigint,
  follow_up_order_count bigint,
  project_site_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with manager_row as (
    select t.id, t.user_id
    from public.technicians t
    where t.user_id = p_manager_user_id
      and t.team_role = 'manager'
      and t.manager_technician_id is null
      and t.status <> 'inactive'
  ),
  team_rows as (
    select t.id, t.user_id, t.name, t.status,
      coalesce(t.coverage_json::jsonb, '[]'::jsonb) as coverage_json
    from public.technicians t
    join manager_row m
      on t.id = m.id
      or (t.team_role = 'member' and t.manager_technician_id = m.id)
    where t.status <> 'inactive'
  ),
  order_counts as (
    select so.technician_id,
      count(*) filter (where so.status not in ('completed', 'canceled')) as active_order_count,
      count(*) filter (where
        so.status in ('suspended', 'rescheduled', 'in_transit', 'delayed', 'return', 'return_request')
        or so.return_phase = 'open'
        or so.zamil_closure_status in ('requested', 'otp_submitted')
        or so.exception_status not in ('', 'none', 'closed', 'resolved')
      ) as follow_up_order_count
    from public.service_orders so
    join team_rows tr on tr.id = so.technician_id
    group by so.technician_id
  ),
  project_counts as (
    select pse.assigned_user_id as user_id,
      count(*) as project_site_count
    from public.project_site_executions pse
    join team_rows tr on tr.user_id = pse.assigned_user_id
    where pse.stage <> 'closed'
    group by pse.assigned_user_id
  )
  select tr.id, tr.user_id, tr.name, tr.status, tr.coverage_json,
    coalesce(oc.active_order_count, 0),
    coalesce(oc.follow_up_order_count, 0),
    coalesce(pc.project_site_count, 0)
  from team_rows tr
  left join order_counts oc on oc.technician_id = tr.id
  left join project_counts pc on pc.user_id = tr.user_id
  order by case when tr.id = (select id from manager_row) then 0 else 1 end, tr.name, tr.id
$$;
revoke all on function public.get_technician_manager_team_summary(bigint) from public, anon, authenticated;
grant execute on function public.get_technician_manager_team_summary(bigint) to service_role;
```

The migration test must discover the CLI-generated suffix, assert the four CTE names, `security invoker`, empty `search_path`, absence of `security definer`, the exact service-role-only grants, the top-level manager predicate, the defensive `coverage_json::jsonb` cast, the follow-up semantics, and the join through `project_site_executions.assigned_user_id`.

Do not add an index speculatively. The existing service-order aggregate is supported by `idx_service_orders_technician_status_task_date`. The existing project execution index begins with `project_id` and may not serve the cross-project `assigned_user_id` aggregate efficiently. Before adding an assignee-active partial index, capture `EXPLAIN (ANALYZE, BUFFERS)` against representative Staging data during the Task 7 database gate. Add a follow-up migration only if that measured plan justifies it.

- [ ] **Step 6: Expose manager-only team summary service**

```js
async function getTechnicianTeamSummary(request, env) {
  const user = await requireRoles(request, env, ['technician']);
  if (!user) return json({ message: 'Field access required' }, 403, request, env);
  const db = getDatabase(env);
  const technician = await db.operations.getTechnicianRowForUser(user.sub || user.id);
  const isManager = technician
    && technician.team_role === 'manager'
    && !technician.manager_technician_id;
  if (!isManager) return json({ message: 'Manager access required' }, 403, request, env);
  const members = await db.operations.getTechnicianManagerTeamSummary(user.sub || user.id);
  return json({ members: members.slice(0, 100) }, 200, request, env);
}
```

Route: `GET /api/technician/team-summary`.

Wire the new service through `applicationService.js`, `routeHandlers.js`, and `routeMatcher.js`. The route remains covered by the existing `/api/technician/*` gateway rate-limit family, but authorization is enforced in the service. `SECURITY INVOKER` executes as the Worker service role and does not replace the actor/profile authorization check. Do not add direct-client RLS policies.

- [ ] **Step 7: Run focused and full backend verification**

```bash
node --test edge-api/test/technicianOrdersQuery.test.js \
  edge-api/test/technicianOrdersService.test.js \
  edge-api/test/technicianTeamSummaryService.test.js \
  edge-api/test/technicianManagerTeamSummaryMigration.test.js \
  edge-api/test/supabaseAdapter.test.js \
  edge-api/test/routeMatcher.test.js \
  edge-api/test/routeHandlers.test.js
npm --prefix edge-api test
npm --prefix edge-api run lint
```

Expected: scope and all submitted filters are applied before pagination; exception merging stays inside the 1,000-row safety window; ordinary technician cross-team filters and team summaries return `403`; current ordinary technician actions and response fields remain intact.

- [ ] **Step 8: Commit**

```bash
git add edge-api/src/services/technicianOrdersQuery.js \
  edge-api/src/services/technicianTeamSummaryService.js edge-api/src/services/applicationService.js \
  edge-api/src/services/ordersService.js \
  edge-api/src/db/supabaseAdapter.js edge-api/src/routeMatcher.js edge-api/src/routeHandlers.js \
  edge-api/test/technicianOrdersQuery.test.js edge-api/test/technicianOrdersService.test.js \
  edge-api/test/technicianTeamSummaryService.test.js \
  edge-api/test/technicianManagerTeamSummaryMigration.test.js edge-api/test/supabaseAdapter.test.js \
  edge-api/test/routeMatcher.test.js edge-api/test/routeHandlers.test.js \
  supabase/migrations/*_technician_manager_team_summary.sql
git commit -m "feat: add bounded technician manager reads"
```

### Task 5: Build the modern technician order list and manager filters

**Files:**
- Create: `frontend/src/components/TechnicianTaskScopePicker.jsx`
- Create: `frontend/src/components/technician/TechnicianOrderFilters.jsx`
- Create: `frontend/src/components/technician/TechnicianOrderList.jsx`
- Create: `frontend/src/hooks/useTechnicianOrderList.js`
- Modify: `frontend/src/services/operationsApi.js`
- Modify: `frontend/src/services/api.js`
- Modify: `frontend/src/repositories/coreRepository.js`
- Modify: `frontend/src/pages/TechnicianWorkspace.jsx`
- Modify: `frontend/src/index.css`
- Test: `frontend/src/components/TechnicianTaskScopePicker.test.jsx`
- Test: `frontend/src/components/technician/TechnicianOrderFilters.test.jsx`
- Test: `frontend/src/components/technician/TechnicianOrderList.test.jsx`
- Test: `frontend/src/hooks/useTechnicianOrderList.test.js`
- Test: `frontend/src/pages/TechnicianWorkspace.test.jsx`

**Interfaces:**
- Consumes: Task 4 paginated technician order contract.
- Produces: `useTechnicianOrderList(query, { enabled })`, explicit `onSubmit(nextQuery)`, and `onOpenOrder(order)` only from row activation.

- [ ] **Step 1: Write failing ordinary-technician and manager filter tests**

```jsx
fireEvent.change(screen.getByLabelText('البحث'), { target: { value: '0500000000' } });
expect(repository.technicians.listOrders).not.toHaveBeenCalled();
fireEvent.click(screen.getByRole('button', { name: 'ابحث' }));
expect(repository.technicians.listOrders).toHaveBeenCalledWith(
  expect.objectContaining({ search: '0500000000', page: 1 }), expect.any(Object)
);
expect(onOpenOrder).not.toHaveBeenCalled();
```

```jsx
render(<TechnicianWorkspace user={ordinaryTechnician} />);
expect(screen.queryByLabelText('الفني')).not.toBeInTheDocument();
render(<TechnicianWorkspace user={regionalManager} />);
expect(screen.getByLabelText('الفني')).toBeInTheDocument();

repository.orders.delegate.mockRejectedValueOnce({ response: { status: 409, data: { message: 'Assignment changed' } } });
fireEvent.click(screen.getByRole('button', { name: 'توزيع' }));
expect(await screen.findByRole('alert')).toHaveTextContent('تم تغيير إسناد الطلب');
expect(repository.technicians.listOrders).toHaveBeenCalledTimes(2);
```

- [ ] **Step 2: Run and confirm failure**

```bash
npm --prefix frontend run test:ci -- --runTestsByPath \
  src/components/TechnicianTaskScopePicker.test.jsx \
  src/components/technician/TechnicianOrderFilters.test.jsx \
  src/components/technician/TechnicianOrderList.test.jsx \
  src/hooks/useTechnicianOrderList.test.js \
  src/pages/TechnicianWorkspace.test.jsx
```

Expected: FAIL because the focused components and hook are missing.

- [ ] **Step 3: Add repository and API query interfaces**

```js
// operationsApi.js
getTechnicianOrders: (params = {}, config = {}) =>
  apiClient.get('/technician/orders', { ...config, params }),

// coreRepository.js
listOrders(params = {}, config = {}) {
  return getPayloadData(operationsService.getTechnicianOrders(params, config));
}
```

Return shape:

```js
{
  technician, isRegionalLead, teamTechnicians,
  orders: [],
  pagination: { page, pageSize, hasMore }
}
```

- [ ] **Step 4: Implement the abortable list hook**

The hook key includes only submitted filters:

```js
const key = JSON.stringify({ page, pageSize: 50, search, source, status, technicianId, assignmentState, city, district, dateFrom, dateTo });
```

On key change, abort the prior request; preserve visible rows on a retryable network error; reset page to 1 in the filter submit handler. A `403` is rendered as a permission error, a `409` refreshes only the active page, and a `401` remains handled by the existing session-invalidating API client.

- [ ] **Step 5: Implement inline scopes, explicit filters, and 50-row list**

Port `TechnicianTaskScopePicker` from Production. Manager-only controls are rendered from `isRegionalLead`; ordinary technician sees source/status/location/date controls but not technician or distribution controls.

Rows show:

```jsx
<button type="button" onClick={() => onOpenOrder(order)}>
  <strong>{getOrderPrimaryReference(order)}</strong>
  <span>{order.source || '—'}</span>
  <span>{order.customerName || '—'} · {order.phone || '—'}</span>
  <span>{[order.city, order.district].filter(Boolean).join(' - ') || '—'}</span>
  <span>{order.technicianName || labels.pendingDistribution}</span>
  <span>{getOrderDisplayStatus(order, lang)}</span>
</button>
```

Do not retain `lastSearchAutoOpenRef` or any effect that opens a single search result.

- [ ] **Step 6: Reduce `TechnicianWorkspace` to a route shell**

Use these enabled gates:

```js
const isOrdinaryOrdersRoute = !['projects', 'team', 'announcements', 'account'].includes(activeSectionKey);
const ordersQuery = useTechnicianOrderList(submittedQuery, { enabled: isOrdinaryOrdersRoute });
```

Fetch announcements only when `activeSectionKey === 'announcements'`. Preserve closure OTP, optional photos, returns, follow-up, delegation, and detail routes.

- [ ] **Step 7: Run focused and full frontend verification**

```bash
npm --prefix frontend run test:ci -- --runTestsByPath \
  src/components/TechnicianTaskScopePicker.test.jsx \
  src/components/technician/TechnicianOrderFilters.test.jsx \
  src/components/technician/TechnicianOrderList.test.jsx \
  src/hooks/useTechnicianOrderList.test.js \
  src/pages/TechnicianWorkspace.test.jsx
npm --prefix frontend run test:ci
npm --prefix frontend run lint
```

Expected: explicit-search test, no-auto-open test, manager filter test, and ordinary-technician permission test pass.

- [ ] **Step 8: Commit**

```bash
git add frontend/src/components/TechnicianTaskScopePicker.jsx \
  frontend/src/components/TechnicianTaskScopePicker.test.jsx \
  frontend/src/components/technician frontend/src/hooks/useTechnicianOrderList.js \
  frontend/src/hooks/useTechnicianOrderList.test.js frontend/src/services/operationsApi.js \
  frontend/src/services/api.js frontend/src/repositories/coreRepository.js \
  frontend/src/pages/TechnicianWorkspace.jsx frontend/src/pages/TechnicianWorkspace.test.jsx \
  frontend/src/index.css
git commit -m "feat: modernize technician order workspace"
```

### Task 6: Integrate manager project orders, team route, and modern navigation

**Files:**
- Create: `frontend/src/pages/TechnicianTeamManagement.jsx`
- Create: `frontend/src/pages/TechnicianTeamManagement.test.jsx`
- Modify: `frontend/src/pages/TechnicianManagerProjects.jsx`
- Modify: `frontend/src/pages/TechnicianManagerProjects.test.jsx`
- Modify: `frontend/src/pages/TechnicianWorkspace.jsx`
- Modify: `frontend/src/utils/workspaceNavigation.js`
- Modify: `frontend/src/utils/workspaceNavigation.test.js`
- Modify: `frontend/src/components/WorkspaceSidebar.jsx`
- Modify: `frontend/src/App.js`
- Modify: `frontend/src/repositories/coreRepository.js`
- Modify: `frontend/src/services/api.js`
- Modify: `frontend/src/index.css`

**Interfaces:**
- Consumes: Task 4 team-summary endpoint, existing project portfolio endpoints, and Task 5 technician shell.
- Produces: manager-only `/technician/projects` and `/technician/team`; legacy date routes normalize to inline scopes.

- [ ] **Step 1: Write failing navigation and lazy-loading tests**

```js
const ordinaryItems = flatten(getWorkspaceNavSections('technician', labels, '/technician', ordinaryUser));
expect(ordinaryItems.map((item) => item.to)).not.toEqual(expect.arrayContaining([
  '/technician/today', '/technician/tomorrow', '/technician/week', '/technician/projects', '/technician/team'
]));

const managerItems = flatten(getWorkspaceNavSections('technician', labels, '/technician', managerUser));
expect(managerItems.map((item) => item.to)).toEqual(expect.arrayContaining([
  '/technician', '/technician/completed', '/technician/projects', '/technician/team'
]));

for (const role of ['admin', 'operations_manager', 'customer_service', 'customer', 'excel_uploader']) {
  expect(getWorkspaceNavSections(role, labels, getWorkspaceBasePath(role), users[role])).toMatchSnapshot(role);
}
```

```jsx
renderAt('/technician');
expect(projectRepository.listManaged).not.toHaveBeenCalled();
expect(teamRepository.getSummary).not.toHaveBeenCalled();
renderAt('/technician/projects');
expect(projectRepository.listManaged).toHaveBeenCalledTimes(1);
expect(teamRepository.getSummary).not.toHaveBeenCalled();
```

- [ ] **Step 2: Run and confirm failure**

```bash
npm --prefix frontend run test:ci -- --runTestsByPath \
  src/utils/workspaceNavigation.test.js \
  src/pages/TechnicianManagerProjects.test.jsx \
  src/pages/TechnicianTeamManagement.test.jsx \
  src/pages/TechnicianWorkspace.test.jsx
```

Expected: FAIL because navigation still contains obsolete date destinations and team route is missing.

- [ ] **Step 3: Reconcile modern navigation and preserve project groups**

Technician items are exactly:

```js
const taskItems = [
  item('/technician', labels.taskOverview, 'list', { end: true }),
  item('/technician/completed', labels.completedOrders, 'fileText'),
  item('/technician/follow-up', labels.followUp, 'activity'),
  item('/technician/returns', labels.returns, 'refresh'),
  item('/technician/announcements', labels.announcements, 'bell'),
  ...(canManageTechnicianTeam(user) ? [
    item('/technician/projects', labels.projectOrders, 'clipboard'),
    item('/technician/team', labels.installationTeams, 'users'),
  ] : []),
];
```

Keep `getSchoolProjectSection` for admin and operations manager. Do not copy the Production deletion of Staging project navigation.

- [ ] **Step 4: Implement the team summary page**

Each row renders bounded server counts and links back to submitted filters:

```jsx
<button onClick={() => navigate(`/technician?technicianId=${member.technicianId}`)} type="button">
  {labels.ordinaryOrders}: {member.activeOrderCount}
</button>
<button onClick={() => navigate(`/technician/projects?technicianId=${member.technicianId}`)} type="button">
  {labels.projectOrders}: {member.projectSiteCount}
</button>
```

403 renders a permission alert; network failure preserves rows and exposes retry.

- [ ] **Step 5: Adapt the project portfolio to the modern shell**

Keep `TechnicianManagerProjects` as the sole owner of project API calls. Add query-string technician filtering within already returned project execution rows; do not call the ordinary-order endpoint from this component. Preserve row-level `403` authorization feedback and `409` optimistic-version feedback without clearing the rest of the project table.

- [ ] **Step 6: Normalize legacy technician date URLs**

In the technician shell:

```js
const legacyScope = { today: 'today', tomorrow: 'tomorrow', week: 'week' }[viewKey];
useEffect(() => {
  if (!legacyScope) return;
  navigate(`/technician?scope=${legacyScope}`, { replace: true });
}, [legacyScope, navigate]);
```

The sidebar never renders those legacy URLs.

- [ ] **Step 7: Run focused and full frontend verification**

```bash
npm --prefix frontend run test:ci -- --runTestsByPath \
  src/utils/workspaceNavigation.test.js \
  src/pages/TechnicianManagerProjects.test.jsx \
  src/pages/TechnicianTeamManagement.test.jsx \
  src/pages/TechnicianWorkspace.test.jsx
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
```

Expected: modern navigation, lazy domain loading, and all project regression tests pass.

- [ ] **Step 8: Commit**

```bash
git add frontend/src/pages/TechnicianTeamManagement.jsx \
  frontend/src/pages/TechnicianTeamManagement.test.jsx \
  frontend/src/pages/TechnicianManagerProjects.jsx \
  frontend/src/pages/TechnicianManagerProjects.test.jsx \
  frontend/src/pages/TechnicianWorkspace.jsx frontend/src/utils/workspaceNavigation.js \
  frontend/src/utils/workspaceNavigation.test.js frontend/src/components/WorkspaceSidebar.jsx \
  frontend/src/App.js frontend/src/repositories/coreRepository.js frontend/src/services/api.js \
  frontend/src/index.css
git commit -m "feat: separate technician manager workspaces"
```

### Task 7: Document, migrate, verify, deploy, and exercise Staging

**Files:**
- Modify: `API.md`
- Modify: `ARCHITECTURE.md`
- Modify: `DATABASE.md`
- Modify: `docs/E2E_TESTING.md`
- Modify: `tests/staging-auth.spec.js`
- Create: `tests/staging-modern-workspaces.spec.js`

**Interfaces:**
- Consumes: all prior tasks and existing Staging-only E2E accounts.
- Produces: verified Staging release evidence and independent frontend/API rollback version IDs.

- [ ] **Step 1: Add authenticated E2E coverage before deployment**

Tests must assert:

```js
await expect(page.locator('a[href="/technician/today"]')).toHaveCount(0);
await expect(page.locator('a[href="/technician/week"]')).toHaveCount(0);
await expect(page.locator('a[href="/technician/projects"]')).toHaveCount(isManager ? 1 : 0);
```

For manager search:

```js
await searchInput.fill(testOrderPhone);
await expect(orderRows).toHaveCount(initialCount);
const searchedRequest = page.waitForRequest((request) =>
  request.url().includes('/api/technician/orders') &&
  request.url().includes(`search=${encodeURIComponent(testOrderPhone)}`)
);
await page.getByRole('button', { name: /ابحث|Search/i }).click();
await searchedRequest;
await expect(page.locator('[data-order-row]')).toContainText(testOrderPhone);
```

Also record requests and assert `/api/technician/projects` is absent until the project route opens, and `/api/technician/team-summary` is absent until the team route opens.

- [ ] **Step 2: Update canonical documentation**

Document:

- focused operations read routes;
- paginated technician query parameters and 50/100 limits;
- manager-only team summary route and RPC;
- separation of ordinary orders and project execution;
- legacy technician route normalization;
- Staging-only deployment boundary.

- [ ] **Step 3: Run all local required verification**

```bash
export PATH=/home/bob/.nvm/versions/node/v24.18.1/bin:$PATH
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
REACT_APP_API_URL=/api \
REACT_APP_SUPABASE_URL=https://dfxmvsydcjabmlkzmsru.supabase.co \
REACT_APP_SUPABASE_PUBLISHABLE_KEY=sb_publishable_staging_browser_unused \
  npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
```

Expected: every command exits 0 and the Staging build contains no Production identifier.

- [ ] **Step 4: Record rollback versions and verify the remote project ref**

```bash
test "$(tr -d '\n' < supabase/.temp/project-ref)" = "dfxmvsydcjabmlkzmsru"
(cd edge-api && npx wrangler deployments status --env staging --config wrangler.toml)
(cd frontend && npx wrangler deployments status --env staging --config wrangler.toml)
```

Expected: targets are `tarkeeb-pro-edge-api-staging` and `tarkeeb-pro-frontend-staging`; save both current version IDs in release evidence.

- [ ] **Step 5: Apply only the pending Staging migration and run advisors**

```bash
set -a
source /home/bob/rentit/.env.e2e.seed
set +a
npx supabase migration list --linked
npx supabase db push --linked --dry-run
npx supabase db push --linked
npx supabase migration list --linked
```

Expected: dry run lists only the CLI-generated `*_technician_manager_team_summary.sql`; final local/remote history matches. Run Supabase security and performance advisors and require no new issue before deploying Workers.

- [ ] **Step 6: Deploy the Staging API and frontend with explicit configs**

```bash
(cd edge-api && npx wrangler deploy --env staging --config wrangler.toml --message "Modern bounded Staging workspaces")
(cd frontend && npx wrangler deploy --env staging --config wrangler.toml --message "Modern technician manager workspace")
```

Expected: no root Wrangler config is generated; only the two named Staging Workers receive new versions.

- [ ] **Step 7: Run authenticated Staging E2E**

```bash
set -a
source /home/bob/rentit/.env.e2e
set +a
E2E_BASE_URL=https://staging.kumeelalnahab.com E2E_APP_ENABLED=true \
  npx playwright test tests/staging-auth.spec.js tests/staging-modern-workspaces.spec.js --project=chromium
```

Expected: ordinary technician, technician manager, operations manager, and admin journeys pass; reload preserves the authenticated route; Arabic RTL and English LTR assertions pass.

- [ ] **Step 8: Commit release tests and documentation**

```bash
git add API.md ARCHITECTURE.md DATABASE.md docs/E2E_TESTING.md \
  tests/staging-auth.spec.js tests/staging-modern-workspaces.spec.js
git commit -m "test: verify modern staging workspaces"
```

- [ ] **Step 9: Final safety audit**

```bash
git status --short
git log --oneline --decorate -8
curl -fsS https://staging.kumeelalnahab.com/api/health
```

Expected: no secret or generated artifact is tracked, Staging health is `ok`, and Production deployment status/version remains unchanged from the recorded pre-work evidence.
