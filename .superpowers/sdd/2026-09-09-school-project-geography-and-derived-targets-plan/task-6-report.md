# Task 6 report — geography and derived KPI workspace

## Implementation

- Added Worker-bound `getProjectGeography`, `saveProjectGeography`, and `getProjectGeographyReferenceData` API/repository methods. Geography saves send the optimistic version and an idempotency key; React has no direct Supabase write path.
- Added `ProjectGeographyPanel` with Arabic RTL/English LTR layouts, regional scope badge, canonical region-to-city grouped selection, active-area filtering, bounded city/education-office breakdown, backend-owned registry KPIs, confirmation, dirty/saving/saved states, and 409 conflict/reload handling.
- Project workspace now loads workspace/geography concurrently where available and excludes canceled/inactive areas from active planning and configuration inputs.
- Configuration target units, target schools, and site baselines now render as semantic read-only derived outputs. Productivity and risk assumptions remain editable, with explicit overlap guidance for unique-school versus equipment-specific counts.
- School registry filters now cascade city → education office and forward both values to the API before pagination. City and office columns use server-projected labels; paged rows are not aggregated in the browser.
- Added responsive geography/KPI/selection styles to the existing project workspace stylesheet. No source workbooks or remote environments were touched.

## TDD and verification evidence

- Added focused component coverage for scope/KPIs/grouped cities, canceled-area exclusion, dirty confirmation/version payload, and optimistic conflict reload; added API route contract coverage.
- Focused frontend suites: 6 suites, 66 tests passing.
- Full frontend `test:ci`: 101 suites, 454 tests passing.
- `worker:test`: 10 tests passing.
- Frontend lint: passing under Node 24.
- Frontend build: compiled successfully.
- `staging:gate`: all config-only checks passing; `staging:build:verify`: passing with no production findings and Staging markers present.
- `git diff --check`: clean.

## Visual evidence

- Browser plugin was not available. The Playwright CLI fallback was attempted after starting the local React server, but Chromium was not installed (`Chromium distribution 'chrome' is not found at /opt/google/chrome/chrome`). No browser screenshot is claimed; DOM/component tests and the production build provide deterministic local evidence instead.

## Residual risks

- No remote Staging/Production deployment, migration, or data mutation was performed. Remote geography smoke, concurrency/load checks, migration parity, and Supabase advisors remain release gates.
- Browser screenshot evidence remains outstanding until a Chromium distribution or the repository Browser plugin is available.

## Fix round 1 — reviewer findings

- Registry KPI queries now use the Task 5 population: school/active/present sites with a non-null last-seen import joined to a committed import and an active project area. Equipment aggregation ignores non-present and non-positive targets. A separate bounded office facet preserves relevant active/inactive and missing-from-latest rows without deriving options from KPI rows.
- Geography and registry city DTOs preserve Arabic and English canonical names; both surfaces select the requested language. Regional scope and area-region controls use canonical regions, flag inconsistent regional data, and block invalid saves while still allowing repair.
- Geography fetches no longer let `initialGeography` shadow the server. Parent refreshes do not reset a dirty panel; an explicit conflict reload fetches and adopts the latest server version. Workspace detail refresh reads workspace and geography concurrently.
- Configuration snapshots, area targets, and site targets are restricted to active catalog areas and show semantic area/equipment/site labels with an ID fallback only when no label exists.
- Fix-round focused frontend suites: 4 suites, 46 tests passing. Full frontend `test:ci`: 101 suites, 458 tests passing. Project geography Worker adapter/service tests: 12 tests passing. Frontend lint and `git diff --check`: passing.

Fix-round residuals remain unchanged: no remote deployment or database mutation was performed, and browser screenshot evidence remains unavailable because the local Chromium distribution is not installed.

## Fix round 2 — remaining review findings

- Geography registry and office-facet reads now scope the related committed import by both `status` and `project_id`; a cross-project import regression protects against contamination.
- Configuration snapshot reads join each site target to the server-owned school row and return semantic school code/name metadata. The UI renders language-aware semantic labels and uses only a localized neutral unknown label when metadata is absent; numeric site IDs are never used as labels.
- A supplied initial geography snapshot is now the first geography state without a duplicate geography GET. Editing remains disabled while the required reference read is pending; forced conflict/retry reloads fetch the latest server snapshot and reset only then. Parent refreshes continue to avoid silently replacing local edits.
- Scope type, scope region, area region repair, regional mismatch blocking, and exact active-area save payloads have dedicated component regressions.
- Fix-round-2 focused frontend suites: 4 suites, 50 tests passing. Focused Edge suites: 89 tests passing. Full suites, lint, build, and diff checks are run for the final handoff.
