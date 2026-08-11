# Operations Task Lists and Dashboard Efficiency Design

Date: 2026-08-09
Status: Approved for implementation

## Goal

Reduce visual density and real runtime cost in the operations-manager workspace by:

- removing all summary and grouping cards from the daily and weekly task pages;
- retaining one compact, filterable master-detail order list;
- moving filtering, sorting, search, and pagination to the API;
- separating aggregate dashboard analytics from raw order-list data; and
- loading route-specific and below-the-fold data only when it is needed.

The change must improve browser rendering, network payload size, Worker work, and database query scope. Hiding existing cards without changing data access is not sufficient.

## Current-State Findings

The daily and weekly task pages already finish with `OrderMasterDetail`, which provides a compact list and side details. Their remaining weight comes from summary status cards, technician or region cards, the weekly command-center cards, and client-side aggregation over the full selected range.

`InternalTaskPlanner` currently loads:

- the dashboard reference payload for technicians; and
- every order in the selected date range through repeated pages of up to 200 rows.

It then applies technician, day, status, focus, board, and sort filters in the browser.

The main operations workspace currently starts several data flows together. It loads dashboard reference data, today, tomorrow, assignment review, and open returns, then derives analytics, monitoring, teams, pulse, and workbench models from the combined raw order array. Even when a route does not show every section, the common workspace hook performs most of this work.

## Chosen Product Model

### Daily and weekly tasks

Use one lightweight task-list surface for both modes.

- Remove all status-summary, device-summary, technician, region, weekly-distribution, workload, unassigned, and SLA cards.
- Keep the date or week selector and one compact filter toolbar.
- Filters are date/day, status, technician, city or region, search, SLA focus, and sort.
- Store shareable filter state in URL search parameters.
- Render 40 rows per request by default, using cursor pagination.
- Selecting a row opens the existing compact desktop drawer.
- On compact/mobile viewports, selecting a row opens the full order-details route.
- Updating a row updates that row locally and invalidates only the affected query and aggregate data.

Daily mode sends one exact business date. Weekly mode sends the selected week plus one active day; it does not load all seven days as raw rows on initial entry. The active day defaults to the operational date when it belongs to the selected week. Otherwise it selects the first day containing an actionable order: an order that is not completed, canceled, returned, or another terminal state. If no actionable order exists, it selects the first day containing a non-canceled historical order; a canceled-only day does not count as work. If the week contains neither, it selects the week start. Day availability and counts come from aggregate metadata rather than raw orders.

### Operations dashboard

The dashboard remains the single place for operational summaries and analytics. It is not a second full task-data loader.

- The header, core analytics, compact workbench, monitoring actions, and explicit navigation to assignments, teams, returns, daily, and weekly pages remain.
- Remove duplicated dashboard summary-card families and mobile quick-card duplicates when the same information is already present in analytics.
- The workbench loads its first compact page independently from analytics.
- Assignment review, returns, teams, and follow-up data load only on their matching routes or after an explicit user action that needs them.
- Below-the-fold analytics or monitoring modules load when they approach the viewport, while critical top-level analytics load immediately.

## API and Service Boundaries

Add focused behavior through `edge-api/src/routeMatcher.js`, route handlers, and a dedicated operations query service. Do not expand the historical application service with new presentation-specific branching.

### Aggregate analytics read

Add this authenticated operations analytics endpoint:

`GET /api/operations/analytics?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD`

The endpoint also accepts the same allowlisted aggregate filters used by the dashboard: bounded status values, one technician or `unassigned`, one normalized city or region, and the SLA-risk flag. Changing these filters requests a new aggregate result; it never causes raw orders to be downloaded for client-side aggregation. Free-text order search remains a workbench/list concern and does not filter aggregate analytics.

It is available only to `admin` and `operations_manager`. The response contains bounded aggregate data, not raw customer or order records:

- totals by internal display status;
- open, completed, canceled, unassigned, and SLA-risk counts;
- device totals;
- counts by business date for the requested bounded range;
- bounded distributions by technician and city or region; and
- an `updatedAt` or equivalent freshness marker.

Analytics does not return the current critical-order detail table because that would reintroduce raw customer records. It returns the critical count; selecting it applies the equivalent server-side workbench filter so the manager can inspect the bounded order page.

The API validates dates, restricts the requested range to at most 31 calendar days, caps each technician and area distribution at 20 rows, and returns an empty aggregate shape for a valid range with no data.

### Paginated order list

Use the canonical operations order-list route for raw rows. Extend its query contract only where existing filters are not yet server-side:

- `dateFrom` and `dateTo`; daily and active-week-day requests send the same exact date in both values;
- status or bounded multi-status;
- technician, including an explicit unassigned value;
- city or normalized operational region;
- SLA-risk flag;
- search of 2 to 80 characters over the approved order reference, phone, and customer fields;
- approved sort key and direction;
- cursor and page size capped by the API.

The default page size is 40 and the API-enforced maximum is 100. Responses return rows, cursor metadata, and an exact total only when the caller explicitly requests it. Later cursor pages do not repeat exact-count work.

Cursor semantics are deterministic for every approved sort. The database order always appends the immutable order ID as a same-direction tie-breaker, for example `ORDER BY effective_task_date DESC, id DESC`. The opaque cursor contains both the last sort value and last ID, and the next-page predicate compares the same tuple. Invalid cursors return `400`. The UI uses `hasMore` by default and does not request an exact total for ordinary task browsing. Exact count is reserved for explicit report or workflow requirements and must meet the list-query performance budget before use.

Search query plans are verified separately from ordinary list reads. Exact normalized reference and phone matches are preferred before broader customer-name matching. Substring customer-name search is enabled only if representative Staging `EXPLAIN` evidence meets the list budget; otherwise the implementation uses bounded prefix or token search. Merely creating an index is not evidence—the selected query plan must use an effective path and improve measured duration.

### Reference data

Add `GET /api/operations/reference-data` for `admin` and `operations_manager`. It returns only technician filter fields (`id`, display name, availability, and bounded coverage keys) plus normalized area options. The task page must not call the full dashboard endpoint solely to populate a dropdown. The client caches this non-order reference payload in memory for 10 minutes and invalidates it after a technician or area mutation.

## Database Query Design

Prefer a focused SQL function or parameterized query for dashboard aggregates rather than fetching thousands of rows into the Worker. Any new database function must:

- accept validated date bounds;
- return one bounded JSON or relational aggregate result;
- revoke `PUBLIC` execution and grant only the backend role;
- avoid `SECURITY DEFINER` unless a separately reviewed ownership need requires it; and
- be introduced through an ordered Supabase migration with RLS unaffected.

Before adding indexes, capture the generated list and aggregate query shapes. Add only indexes supported by query-plan evidence, likely around the effective task date, status, technician, and common sort keys. Staging performance advisors and representative `EXPLAIN` evidence are required before claiming a database improvement.

## Frontend Data Architecture

Separate the current shared workspace load into independent query states:

- `useOperationsAnalytics`: aggregate-only dashboard data;
- `useOperationsTaskList`: paginated rows keyed by mode, date, filters, sort, and cursor;
- `useOperationsReferenceData`: lightweight technician and area options;
- existing assignment, returns, teams, and follow-up hooks invoked only by their routes.

Each query state owns loading, data, error, refresh, abort, and last-updated state. A failure in one panel must not replace the entire operations workspace with a full-page error.

Use an `AbortController` for obsolete requests and deduplicate identical in-flight query keys. Debounce text search, but apply select filters immediately. Cache the most recent bounded query result in memory for route-back navigation; do not persist sensitive order data to local storage.

URL filters are parsed through one allowlisted normalizer. If any filter is invalid or non-canonical, the UI replaces the current history entry with the canonical normalized URL before issuing the data request. Back navigation therefore never returns to a known-invalid query string.

## Refresh and Mutation Rules

- Preserve manual refresh.
- Coalesce repeated `operations-updated` events into one invalidation window.
- Do not run periodic refresh while the document is hidden.
- On visibility return, refresh only data whose freshness window has expired.
- Do not automatically reload route-specific queues that are not mounted.
- After a successful row mutation, replace the row locally only when it still belongs in the active filter and its sort tuple is unchanged. If date, status, technician, region, SLA membership, or the active sort tuple changes, remove the stale row immediately and refetch the first page. In both cases, invalidate analytics once.
- If a mutation result is uncertain, fetch that one order before refreshing a full page.
- Honor `429` and `Retry-After`; do not create retry loops.

Visible task rows become stale after 5 minutes and aggregate analytics after 10 minutes. These remain named configuration constants. System events can invalidate them earlier, while visibility-return refresh occurs only after the relevant stale window.

## Rendering and Interaction Performance

- Render only the current page of order rows.
- Keep row components stable and memoize only measured expensive derivations.
- Do not build technician-by-order suggestion maps for routes that do not show assignment controls.
- Lazy-load heavy analytics modules and order-detail content.
- Preserve Arabic RTL and English LTR layouts, keyboard navigation, focus restoration, and 44-pixel mobile targets.
- Keep the drawer or full-page details out of the list DOM until an order is selected.

Virtualization is not part of this implementation because pages are bounded to 40 rows by default. A future measured rendering issue requires a separate design before virtualization is introduced.

## Error and Empty States

- Task-list failure shows a retry action inside the list panel while filters remain usable.
- Analytics failure shows a panel-local retry and does not block the workbench.
- Empty filtered results distinguish between no tasks in the selected date and no matches for active filters.
- Aborted stale requests are silent.
- Invalid URL filters are normalized to safe defaults without issuing malformed API requests.

## Compatibility and Migration

- Existing role authorization remains server-side.
- Existing order mutation and detail contracts remain unchanged.
- Existing daily and weekly routes remain stable.
- Existing report/export flows receive an explicit bounded report query; exports must not assume that the current visible page contains the full reporting range.
- The old dashboard response can remain temporarily compatible, but new consumers must not request embedded orders.
- Remove obsolete client-side summary derivations only after the aggregate endpoint and focused list tests are green.

## Testing and Completion Evidence

Frontend tests cover:

- daily and weekly URL filter normalization;
- weekly initial-day selection for operational-date, actionable, historical non-canceled, canceled-only, and empty-week cases;
- server query construction and page navigation;
- canonical URL replacement after invalid-filter normalization;
- stale request cancellation and in-flight deduplication;
- route-specific lazy loading;
- panel-local loading, failure, retry, and empty states;
- row mutation that remains in place, changes order, or exits the active filter; and
- desktop drawer versus mobile full-page detail behavior.

Worker tests cover:

- analytics and order-list authentication and role authorization;
- date-range and page-size bounds;
- filter allowlists and invalid-value rejection;
- aggregate empty and populated shapes;
- deterministic cursor traversal with tied sort values, invalid cursors, and no duplicate or missing IDs across stable pages;
- exact-count opt-in and its absence from ordinary later pages;
- search correctness plus representative query-plan evidence; and
- request IDs, rate limiting, and safe errors.

Database verification includes migration parity, RLS coverage, security and performance advisors, and query-plan inspection in isolated Staging. Repository-required frontend and Worker test, lint, build, gate, and dry-run commands must pass.

Runtime completion evidence requires isolated Staging comparison against the current implementation using representative data:

- request count and transferred bytes on first dashboard load;
- raw rows returned to the browser;
- browser render time and DOM node count;
- Worker response p95 and p99; and
- database query duration for list and aggregate reads.

Unit tests and builds prove correctness, not a resource reduction. The improvement is claimed only after the Staging comparison.

## Performance Budgets and Acceptance Thresholds

Capture a repeatable baseline on the current Staging implementation before enabling the optimized implementation. Use the same seeded or representative dataset, browser profile, Worker location, concurrency, cache state, and measurement script for baseline and candidate runs. Record baseline, target, and candidate result together.

The candidate is accepted only when all of these hold:

- initial dashboard operations-data requests before user interaction are at most 2: one bounded aggregate request and one workbench page request;
- an initial daily or weekly task view performs at most 3 operations-data requests: reference data when uncached, aggregate day metadata when needed, and one task-list page;
- no task-list response contains more than 40 raw order rows under the default UI flow;
- initial dashboard operations JSON transferred bytes decrease by at least 60% from baseline;
- initial weekly-task operations JSON transferred bytes decrease by at least 70% from baseline;
- task-page rendered DOM nodes decrease by at least 40% from baseline, measured before opening order details;
- under the agreed bounded Staging load profile, analytics and list endpoints each meet Worker p95 at or below 500 ms and p99 at or below 1,000 ms;
- database aggregate and list query duration each meet p95 at or below 250 ms in representative Staging query-plan tests;
- no measured endpoint regresses from its own baseline p95 by more than 10%, even when it remains below the absolute ceiling; and
- authorization, error rate, result correctness, and accessibility checks show no regression.

If an absolute latency budget is missed because the isolated Staging baseline is already slower, the change is not declared complete merely from a percentage improvement. The query or environment constraint is documented and the budget is revised only through explicit owner review, never after the result is known solely to make the run pass.

## Deployment Boundaries

No Production mutation or deployment is authorized by this design. Staging remains locked with `APP_ENABLED=false` except during separately approved verification windows. Any schema change is applied and verified in isolated Staging first, including migration parity and advisors.

## Out of Scope

- Replacing React or introducing a new server-state framework solely for this work.
- Real-time streaming of every order change.
- General redesign of assignment, returns, teams, or customer-service workflows.
- Persisting raw operational order pages in browser storage.
- Production deployment or production database mutation.
