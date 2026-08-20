# Staging Modern Workspaces and Technician Manager Design

**Date:** 2026-08-20
**Target:** Staging only
**Status:** Approved direction; implementation pending plan approval

## Problem

The school-project branch diverged from the Production UI line at commit `4a1e980`. Project planning, school registry, execution, customer access, and technician-manager project distribution were then built on top of the older workspace implementation. As a result, Staging exposes obsolete navigation and eagerly derives large dashboard views that the newer Production line had already simplified.

The repair must modernize the shared workspaces without deleting the Staging-only school-project capabilities or changing Production.

## Goals

1. Make shared Staging workspaces follow the current Production interaction and resource-consumption model.
2. Preserve every school-project route and capability already present in Staging.
3. Give top-level technician managers a focused workspace for ordinary service orders, project orders, and team distribution.
4. Keep the ordinary technician experience equal to the modern Production technician experience, without manager controls.
5. Load only the data required by the active route, using bounded server queries.
6. Publish and validate the result on Staging only.

## Non-goals

- No Production deployment, migration, data copy, or configuration change.
- No wholesale merge of `origin/main` into the project worktree.
- No redesign of the school planning, registry, execution, or customer portal domain models.
- No new management permissions for ordinary technicians.
- No automatic opening of an order after search.
- No restoration of separate sidebar destinations for today, tomorrow, and week.

## Source Strategy

Use a selective port rather than a branch merge.

- The current `origin/main` implementations are the behavioral reference for shared technician and operations workspaces.
- The project worktree remains the integration base because it owns the newer school-project features and Staging migrations.
- Port only the modern navigation, bounded query hooks, compact lists, detail surfaces, and their tests.
- Reapply Staging project routes and manager-only project navigation explicitly after each shared file is reconciled.
- Do not copy Production Wrangler values, secrets, environment files, database identifiers, or deployed data.

This avoids both failure modes: a wholesale merge that removes project files, and an isolated manager redesign that leaves other Staging roles on the old resource-heavy UI.

## Workspace Navigation

### Ordinary technician

The sidebar contains:

- Order list
- Completed orders
- Follow-up
- Returns
- Announcements
- Account

Today, tomorrow, seven days, and a custom date are scopes inside the order list. They are not separate sidebar routes. Legacy URLs such as `/technician/today`, `/technician/tomorrow`, and `/technician/week` redirect or normalize to the order list with the matching scope.

### Top-level technician manager

The sidebar adds two manager destinations to the ordinary modern navigation:

- Project orders
- Team management

The primary manager workspace is divided into three route-backed areas:

1. **Ordinary orders:** service orders from Zamil, customer service, imports, and other operational sources.
2. **Project orders:** school-project execution assigned to projects led by the manager.
3. **Team:** member availability, workload, coverage, and distribution controls.

The ordinary-order and project-order domains remain visually and logically separate. A project school is never mixed into the service-order list merely to make it discoverable.

### Operations manager and administrator

Adopt the Production compact operations navigation and bounded task-list behavior, while retaining the Staging school-project navigation group and all current project route links. Admin-only configuration remains admin-only.

## Technician Manager Ordinary Orders

### List presentation

The default manager view is a dense, responsive list rather than a grid of summary cards. Each row shows only decision-critical fields:

- primary order reference
- source
- customer and phone
- city and district
- service/task type
- scheduled date
- status
- assigned technician or unassigned state
- SLA/follow-up warning when applicable

Opening a row loads or reveals its detail. Completing a search never opens the row automatically.

### Filters

The manager can filter by:

- explicit search term submitted with an `Search` button
- source
- status
- assigned technician
- assigned/unassigned state
- city
- district
- task date scope: today, tomorrow, seven days, or custom date
- follow-up/exception state

Filters use canonical normalized values already used by the backend and shared order utilities. They do not introduce a second status or service-type interpretation.

### Distribution

The manager may assign or reassign only an ordinary order currently within the manager/team scope. The existing atomic delegation rules remain authoritative:

- the user must be a top-level technician manager;
- the target must be the manager or a linked team member;
- cross-team assignment is rejected;
- concurrent changes return a conflict rather than silently overwriting state.

## Technician Manager Project Orders

The existing manager project portfolio is retained and adapted to the modern shell. It loads only when `/technician/projects` is active.

The portfolio shows:

- projects led by the signed-in manager
- school counts by execution stage
- school, city, current stage, assigned project team, and assigned technician
- assignment controls limited to eligible linked technicians
- optimistic-version conflicts and authorization failures as visible row-level feedback

Project assignment continues through the project execution API and atomic database RPC. It is not routed through the ordinary service-order assignment endpoint.

## Team Management

The team route shows a bounded roster with:

- technician identity and coverage
- availability
- active ordinary-order count
- assigned project-school count
- exception/follow-up count
- a direct filter action that opens the ordinary or project list for that technician

Counts should come from bounded summary queries or the active page response. The UI must not fetch every order solely to calculate team cards.

## Data Loading and Resource Budget

### Route-driven loading

- Ordinary orders load only on ordinary-order routes.
- Project portfolio and execution data load only on `/technician/projects`.
- Team summaries load only on `/technician/team`.
- Announcements load only on `/technician/announcements`.
- Completed orders are excluded from the default active-order request and fetched only when requested, with a bounded limit.

### Pagination and request behavior

- Default list page size: 50.
- Maximum page size accepted from these UI flows: 100.
- Search and filter changes reset to page 1.
- Independent reference-data requests are deduplicated and may run in parallel.
- Stale requests are aborted or ignored when filters/routes change.
- Mutations update the visible row and invalidate only affected summaries instead of refreshing all dashboards.
- No interval polling is introduced. Existing explicit refresh and operation-driven invalidation remain the refresh model.

### API contract

Extend the existing technician-order query contract additively where required. Query parameters carry page, page size, submitted search, source, status, technician, assignment state, location, and date scope. The response includes page metadata and only the rows needed for the active list.

The backend applies manager scope before filters and pagination. Client-side filtering is allowed only for presentation refinements within the returned page; it must not be used to claim a complete team result.

Operations-manager modernization reuses the Production task-list, analytics-summary, and reference-data separation rather than fetching a raw dashboard solely to render list pages.

## Component Boundaries

- `TechnicianWorkspace` owns route selection and shared technician shell only.
- A focused ordinary-order list component owns filters, pagination, and list rendering.
- `TechnicianManagerProjects` owns project portfolio and school distribution.
- A focused team component owns roster summaries and manager team actions.
- Repository methods own query serialization and response normalization.
- Backend services own authorization, scope, filtering, and pagination.

No new monolithic workspace component should combine all three manager domains.

## Error and Empty States

- `401` ends or restores the authenticated session according to the existing auth contract.
- `403` displays a permission message and never masquerades as an empty list.
- `409` displays a stale-assignment message and refreshes only the affected row or active page.
- Network failure preserves current visible data and offers an explicit retry.
- Empty results distinguish between no assigned work and no matches for the submitted filters.
- A failed project request must not break the ordinary-order or team route.

## Compatibility

- Ordinary technician actions, closure OTP, optional photos, returns, follow-up, and account behavior remain available.
- Manager ordinary-order distribution keeps the existing atomic authorization contract.
- Project execution keeps its separate project-team and individual-technician assignment contract.
- Existing Staging project URLs, customer portal URLs, and admin project sections remain valid.
- Arabic RTL and English LTR remain supported.

## Testing

### Unit and component tests

- navigation contains no separate today/week technician sidebar items;
- legacy technician date URLs normalize to the corresponding inline scope;
- ordinary technicians cannot see project or team-management destinations;
- top-level managers see ordinary orders, project orders, and team destinations;
- search runs only on submit and does not auto-open a result;
- filters serialize into bounded query parameters;
- route changes do not trigger inactive-domain requests;
- manager assignment actions preserve `403` and `409` behavior;
- project and ordinary order lists never mix records.

### Backend tests

- manager scope is applied before pagination;
- ordinary technicians see only their own scoped orders;
- managers see only themselves and linked members;
- source, technician, assignment, location, status, and date filters are bounded and composable;
- response metadata reports pagination without unbounded counts;
- project endpoints keep their existing lead/team checks.

### Staging E2E

Using separate ordinary-technician, technician-manager, operations-manager, and admin accounts:

- verify the modern navigation for each role;
- verify explicit technician search behavior;
- verify manager filtering and ordinary-order distribution;
- verify project discovery and school assignment;
- verify ordinary technician has no manager navigation;
- verify operations lists and analytics do not require the legacy eager dashboard;
- reload each active route and verify session restoration;
- verify Arabic RTL and English LTR on the changed surfaces.

## Delivery Sequence

1. Lock behavioral tests for modern shared navigation and bounded queries.
2. Reconcile Production operations query/list architecture into the project worktree.
3. Reconcile the modern ordinary-technician shell and inline task scopes.
4. Add the manager ordinary-order filters and bounded pagination.
5. Adapt project portfolio and team management to the modern manager shell.
6. Run full frontend and Worker verification.
7. Deploy only the clean, verified Staging build.
8. Run authenticated Staging E2E for all affected roles.

## Release and Rollback

- Confirm the Staging Supabase ref is `dfxmvsydcjabmlkzmsru` before any remote database action.
- Run the repository Staging gates before deployment.
- Deploy only `tarkeeb-pro-edge-api-staging` and `tarkeeb-pro-frontend-staging` if backend changes are required.
- Do not deploy Production.
- Record the previous Staging Worker version IDs before deployment so both frontend and API can be rolled back independently.
- If authenticated role checks fail, roll back the affected Staging Worker rather than patching the live deployment.

## Acceptance Criteria

The change is accepted when:

1. Staging shared workspaces visually and behaviorally match the modern Production model.
2. The school-project command center, planning, registry, execution, customer portal, and manager project portfolio remain functional.
3. No technician sidebar contains separate today, tomorrow, or week destinations.
4. A technician manager can filter and distribute ordinary orders and separately manage project schools.
5. An ordinary technician cannot access manager project/team features.
6. Active list requests are paginated and inactive tabs do not fetch their domain data.
7. Authenticated Staging E2E passes for all affected roles.
8. Production remains unchanged.
