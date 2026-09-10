# Task 7 report — canonical school geography propagation

## Implementation

- Execution reads accept a bounded canonical `cityCode`, push it through the Supabase relation filter before `limit`/`offset`, and return only a projected bilingual city identity plus education-office label for each school.
- Technician task and customer dashboard reads join `project_area_cities` to `operational_cities`; customer school DTOs remain an explicit allowlist and omit district, contacts, team identities, audit fields, internal notes, and storage metadata.
- The additive reporting read-model migration enriches the existing published-baseline `read_project_progress` rows through the canonical city relation. JSON and CSV use the same Worker safe projection, with city code, Arabic/English city names, and education office columns.
- Execution, customer, and reporting panels render bilingual city labels. Execution renders city and office as separate lines under the school identity, with responsive filter/table/card behavior. Canonical API, database, and architecture documentation now describe these contracts.

## Verification evidence

- Focused Edge suites: 104 tests passing, including PostgreSQL read-model execution and adapter/PostgREST filter assertions.
- Full Edge API suite: 1,028/1,028 passing.
- Focused Frontend suites: ProjectExecutionPanel, ProjectReportsPanel, and CustomerPortal passing.
- Full Frontend `test:ci`: 101 suites, 462/462 passing.
- Edge lint and frontend lint: passing.
- Frontend production build and Staging build verification: compiled; no production findings and Staging markers present.
- Edge `staging:gate`, `staging:dry-run`, frontend `staging:gate`, and `git diff --check`: passing.

## Release boundary and residual risk

- No remote deployment, migration application, seed, conversion, or Production/Staging data mutation was performed.
- Remote migration parity, Supabase advisors, authenticated Staging geography smoke, concurrency/load evidence, and the guarded release sequence remain later release gates.
- The reporting RPC remains bounded to at most 100 rows per call; clients must use the existing pagination contract for JSON/report views. CSV is generated server-side from the same bounded safe row projection.

## Fix round 1 — reviewer findings

- Execution stage-count reads now use the same `project_area_cities!inner` relation and canonical city predicate as the paginated school read. Runtime-shaped adapter coverage returns distinct Dammam-scoped counts for every stage and verifies the returned Dammam row.
- Customer project detail now accepts bounded `q`, `stage`, `limit`, and `offset` parameters. Supabase derives stage totals from exact database counts and returns only the requested page; the service allowlists summary/page fields and preserves customer privacy. CustomerPortal renders the server-owned summary/page and requests filters and subsequent pages without client-side whole-dataset aggregation.
- API documentation records the customer pagination and filtering contract.

### Fix verification

- Full Edge suite: 1,030/1,030 passing; focused execution/customer/adapter suites: 96/96 passing.
- Full Frontend `test:ci`: 101 suites, 464/464 passing; focused CustomerPortal/API suites: 18/18 passing.
- Edge and frontend lint, production build, Staging build verification, Worker tests, both Staging config gates, both Staging dry-runs, and `git diff --check`: passing.

## Fix round 2 — re-review findings

- Customer detail no longer fetches or returns page-scoped events/evidence. `GET /api/customer/projects/:id/activity` independently authorizes the linked customer, reads a bounded project-level event page in deterministic `occurred_at DESC, id DESC` order, joins safe school geography, and fetches only client-visible evidence for those event IDs. The portal labels and paginates this feed independently from school pages.
- Customer school search is server-side across school code/name, education-office, canonical city code, and bilingual canonical city names. The PostgREST relation expression is kept in the database query before pagination; no client-side dataset filtering was reintroduced.
- Missing execution rows and explicit `stage='unassigned'` rows now share one OR predicate in customer and execution reads, including population counts and paged rows. Regression fixtures cover explicit unassigned rows and city-scoped stage totals.

### Fix round 2 verification

- Full Edge suite: 1,034/1,034 passing; focused customer/adapter/route suites: 195/195 passing.
- Full Frontend `test:ci`: 101 suites, 465/465 passing; focused CustomerPortal/API suites: 19/19 passing.
- Edge/frontend lint, production and Staging builds, Worker tests, Staging config gates/dry-runs, and `git diff --check`: passing.

## Fix round 3 — database predicate and reporting-read corrections

- Customer school pages now call the backend-only `read_project_customer_sites` RPC. It validates active customer access and applies the project, `site_type='school'`, active, present, and matching committed-import predicates together with canonical city/office joins, search, stage selection, stage counts, and `LIMIT/OFFSET`. This prevents a nullable embedded PostgREST city relation from broadening a city/office search after pagination.
- Execution `unassigned` plus `q` now emits one `and=(or(search),or(missing-execution,explicit-unassigned))` predicate for both page and stage-count requests; neither predicate overwrites the other. City/area/team scope remains in the same database request.
- Additive migration `20260910051500_project_geography_filtered_reads.sql` replaces the reporting wrapper's per-row `project_sites` subqueries with a set-based site-geography relation. It also adds the measured `(project_id, site_code)` lookup index and the project activity feed ordering index `(project_id, occurred_at DESC, id DESC)`.

### Fix round 3 verification

- Focused Node suites passed: `projectReportingMigration`, `supabaseAdapter`, and `projectCustomerService` — 73/73 tests. The disposable PostgreSQL runtime test proves Arabic canonical-city search plus explicit `unassigned` applies before `LIMIT`, excluding an earlier-sorted Jeddah row.
- Adapter contracts assert the customer RPC payload (rather than client/PostgREST relation filtering), combined execution `unassigned + q` boolean composition, and absence of per-row reporting loops; `git diff --check` passed.
- `npm` is not present in this worktree runtime's `PATH` (Node v24.18.1 is present), so installed local Node executables were used equivalently: full Edge `node --test test/*.test.js` passed 1,035/1,035; Edge lint passed; full frontend React suite passed 101 suites/465 tests; frontend lint and optimized production build passed. `git diff --check` is clean. No remote environment, migration application, seed, or Staging/Production mutation was performed.

## Fix round 2 — re-review findings

- Customer school detail no longer carries page-scoped activity or evidence. `GET /api/customer/projects/:id/activity` independently authorizes the linked customer, reads a bounded project-level event page in deterministic `occurred_at DESC, id DESC` order, joins canonical school geography, and fetches only client-visible evidence for those event IDs. The portal labels and paginates this activity/evidence feed independently from school pages.
- Customer school `q` is pushed into the database across school code/name, education-office, canonical city code, and bilingual canonical city names before site pagination; no client-side whole-dataset filtering was reintroduced.
- Missing execution rows and explicit `stage='unassigned'` rows share one OR predicate in customer and execution row filters and population counts. Regressions cover explicit unassigned rows and Dammam-scoped totals.

### Fix round 2 verification

- Full Edge suite: 1,034/1,034 passing; focused customer/adapter/route suites: 195/195 passing.
- Full Frontend `test:ci`: 101 suites, 465/465 passing; focused CustomerPortal/API suites: 19/19 passing.
- Edge/frontend lint, production and Staging builds, Worker tests, Staging config gates/dry-runs, and `git diff --check`: passing.

## Fix round 4 — execution relational read model

- Execution listing and its stage summary now use the backend-only `read_project_execution_sites` RPC from additive migration `20260910060000_project_execution_filtered_reads.sql`. The single relational base set applies project ownership, `school`, active, present, matching committed import, area/team/site, canonical city, and `q` predicates before it derives both page and stage summary.
- `unassigned` is evaluated only in SQL as `(no execution row OR execution.stage = 'unassigned')`; search is an additional `AND`, not an embedded PostgREST relation boolean expression. The adapter no longer emits any `project_site_executions` PostgREST `.or` predicate for this dashboard and preserves the existing execution DTO shape.

### Fix round 4 verification

- Disposable PostgreSQL integration coverage exercises missing execution, explicit unassigned, assigned, city match/miss, `q` match/miss, deterministic two-page ordering, committed-import exclusion, and page/summary parity.
- Focused execution migration/adapter suites passed 63/63. Full Edge passed 1,037/1,037 with lint; full frontend passed 101 suites/465 tests with lint and optimized production build. `git diff --check` is clean; no remote database, Staging, or Production mutation was performed.
