# Task 6 report — geography and derived KPI workspace

## Implementation

- Added Worker-bound `getProjectGeography`, `saveProjectGeography`, and `getProjectGeographyReferenceData` API/repository methods. Geography saves send the optimistic version and an idempotency key; React has no direct Supabase write path.
- Added `ProjectGeographyPanel` with Arabic RTL/English LTR layouts, regional scope badge, canonical region-to-city grouped selection, active-area filtering, bounded city/education-office breakdown, backend-owned registry KPIs, confirmation, dirty/saving/saved states, and 409 conflict/reload handling.
- Project workspace now loads workspace/geography concurrently where available and excludes canceled/inactive areas from active planning and configuration inputs. The panel reuses the initial geography read to avoid an avoidable request waterfall.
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
