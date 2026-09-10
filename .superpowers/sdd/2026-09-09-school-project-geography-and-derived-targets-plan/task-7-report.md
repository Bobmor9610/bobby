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
