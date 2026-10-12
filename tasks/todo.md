# End-of-Day Performance Report Tasks

## Task 1: Lock the current report behavior and authoritative fixtures

**Description:** Characterize the existing single-date report, snapshot mapping, and cancellation/return rules, then add independent fixtures covering today's commitments, prior backlog, emergencies, canceled/deferred work, unowned work, manager/member hierarchy, and seven-day history.

**Acceptance criteria:**
- [x] Fixtures state the expected cohort, primary outcome, manager bucket, and risk reasons for every order.
- [x] Existing response compatibility fields and legacy snapshot behavior are covered before production changes.
- [x] A canceled or customer-deferred commitment is demonstrably non-completed and remains reason-classified.

**Verification:**
- [x] `node --test edge-api/test/dailyOperationsReportService.test.js`
- [x] Review fixture dates using Riyadh operational-day boundaries.

**Dependencies:** None

**Files likely touched:**
- `edge-api/test/dailyOperationsReportService.test.js`
- `edge-api/test/fixtures/dailyPerformanceReportFixtures.js`

**Estimated scope:** Small

## Task 2: Implement the deterministic manager performance engine

**Description:** Add a pure service that classifies workload without double counting, aggregates outcomes by top-level manager, calculates versioned score components, redistributes unavailable weights, reports confidence, and derives seven-day direction.

**Acceptance criteria:**
- [x] The four approved components use raw numerators/denominators and total exactly 100 available points.
- [x] Emergency response is `not_scored` without an approved target, and low-quality/small samples produce explicit confidence.
- [x] Manager labels are operational (`on_track`, `watch`, `intervention_required`, `insufficient_data`) and fully evidence-backed.

**Verification:**
- [x] `node --test edge-api/test/dailyPerformanceEngine.test.js`
- [x] Property checks prove one primary cohort per order and bounded scores from 0 through 100.

**Dependencies:** Task 1

**Files likely touched:**
- `edge-api/src/services/dailyPerformanceEngine.js`
- `edge-api/test/dailyPerformanceEngine.test.js`
- `edge-api/test/fixtures/dailyPerformanceReportFixtures.js`

**Estimated scope:** Medium

## Task 3: Add the bounded Supabase performance-report read model

**Description:** Add an ordered migration and adapter method that return complete aggregates plus bounded evidence for commitments, actionable backlog, same-day emergencies, recorded reasons, hierarchy, and seven comparable Riyadh dates.

**Acceptance criteria:**
- [x] The database read is bounded, indexed from measured predicates, and does not expose direct browser access.
- [x] The internal score input covers the complete population within a hard cap; browser-facing order evidence is cursor-paginated in Task 4.
- [x] RLS/grants preserve the Worker-only service-role boundary and migration tests verify it.

**Verification:**
- [x] `node --test edge-api/test/dailyPerformanceReportMigration.test.js`
- [x] `node --test edge-api/test/supabaseAdapter*.test.js`
- [ ] Inspect the query plan in Staging only after migration approval.

**Dependencies:** Tasks 1-2

**Files likely touched:**
- `supabase/migrations/20261012090000_daily_manager_performance_report.sql`
- `edge-api/src/db/supabaseAdapter.js`
- `edge-api/test/dailyPerformanceReportMigration.test.js`
- `edge-api/test/supabaseAdapterDailyPerformance.test.js`

**Estimated scope:** Medium

## Checkpoint A: Truth model

- [x] Tasks 1-3 focused tests pass.
- [x] Cohort totals reconcile to the included workload with no duplicates.
- [x] Score examples are independently hand-checkable.
- [x] No migration has been applied remotely.

## Task 4: Deliver the additive two-layer daily-report API contract

**Description:** Extend the focused daily report service to consume the new adapter read, invoke the performance engine, and return executive, workload, manager-performance, trend, carry-forward, policy, and data-quality sections while preserving existing fields.

**Acceptance criteria:**
- [x] Existing API consumers continue to receive compatible summary/issues fields.
- [x] Manager and executive totals are complete and independent of evidence pagination.
- [x] Authentication, role authorization, query validation, request IDs, and rate limits remain enforced.

**Verification:**
- [x] `node --test edge-api/test/dailyOperationsReportService.test.js`
- [x] `node --test edge-api/test/routeHandlers.test.js edge-api/test/workerFetch.test.js`
- [x] Contract test asserts complete totals with more evidence rows than one page.

**Dependencies:** Tasks 2-3

**Files likely touched:**
- `edge-api/src/services/dailyOperationsReportService.js`
- `edge-api/src/services/applicationService.js`
- `edge-api/test/dailyOperationsReportService.test.js`
- `API.md`

**Estimated scope:** Medium

## Task 5: Persist immutable versioned closure snapshots

**Description:** Add migrated snapshot fields/child rows for the executive report, manager evidence, score policy, hierarchy labels, report fingerprint, optional explanations/actions, and an idempotent stale-report-safe closure command. Keep legacy snapshots readable.

**Acceptance criteria:**
- [x] Exact idempotent replay returns the original snapshot; changed replay or stale fingerprint returns conflict.
- [x] Snapshot creation never mutates orders, assignments, schedules, or operational date.
- [x] New closure fails closed when migrated durable storage is unavailable; it does not acknowledge a reduced runtime-flag fallback.

**Verification:**
- [x] `node --test edge-api/test/endOfDaySnapshotMigration.test.js`
- [x] `node --test edge-api/test/dailyOperationsReportService.test.js edge-api/test/routeHandlers.test.js`
- [x] Legacy snapshot fields remain readable with version-1 defaults.

**Dependencies:** Task 4

**Files likely touched:**
- `supabase/migrations/20261012091000_versioned_end_of_day_performance_snapshots.sql`
- `edge-api/src/db/supabaseAdapter.js`
- `edge-api/src/services/applicationService.js`
- `edge-api/test/endOfDaySnapshotMigration.test.js`
- `DATABASE.md`

**Estimated scope:** Medium

## Checkpoint B: Backend vertical slice

- [x] Tasks 4-5 focused tests pass.
- [ ] One API payload can be saved and read back without changed totals or scores (requires approved Staging migration).
- [x] Authorization and stale/idempotent command cases pass.
- [x] Full `edge-api` test and lint commands pass.

## Task 6: Normalize the frontend report and closure contracts

**Description:** Extend the API client/repository boundary and extract page state into focused hooks/utilities so executive, operational, print, and Excel consumers share one normalized server payload.

**Acceptance criteria:**
- [x] React performs no authoritative cohort, score, or trend calculation.
- [x] Abort/stale-response handling protects date switches and background refreshes.
- [x] Optional closure inputs and idempotency/fingerprint fields are forwarded exactly.

**Verification:**
- [x] `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/services/operationsApi.test.js src/repositories/coreRepository.test.js src/hooks/useEndOfDayReport.test.js`

**Dependencies:** Tasks 4-5

**Files likely touched:**
- `frontend/src/services/operationsApi.js`
- `frontend/src/repositories/coreRepository.js`
- `frontend/src/hooks/useEndOfDayReport.js`
- `frontend/src/hooks/useEndOfDayReport.test.js`

**Estimated scope:** Medium

## Task 7: Build the executive management layer

**Description:** Replace the current flat KPI section with report identity, principal workload/outcome cards, organization direction, manager intervention cards, leading causes, tomorrow decisions, and confidence/data-quality notices.

**Acceptance criteria:**
- [x] A general manager can see outcome, direction, intervention managers, and tomorrow exposure without opening a detail table.
- [x] Manager cards show score evidence, seven-day direction, confidence, and non-color status labels.
- [x] Loading, zero-work, insufficient-history, partial-data, and error states are explicit.

**Verification:**
- [x] `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/pages/OperationsDatePage.test.js src/components/endOfDay/ExecutiveSummary.test.jsx`
- [x] Automated accessible-name and native keyboard-control review of cards and controls.

**Dependencies:** Task 6

**Files likely touched:**
- `frontend/src/pages/OperationsDatePage.jsx`
- `frontend/src/components/endOfDay/ExecutiveSummary.jsx`
- `frontend/src/components/endOfDay/ManagerPerformanceCard.jsx`
- `frontend/src/components/endOfDay/ExecutiveSummary.test.jsx`
- `frontend/src/pages/OperationsDatePage.test.js`

**Estimated scope:** Medium

## Task 8: Build manager drill-down and optional closure actions

**Description:** Add an accessible manager detail section containing component evidence, seven-day trend, workload/outcomes, technician evidence, prioritized carry-forward orders, and optional explanation/action/responsible-person/follow-up-date inputs.

**Acceptance criteria:**
- [x] The official score remains manager-level while technician/order rows are clearly supporting evidence.
- [x] Missing optional explanation/action shows a warning but never disables closure.
- [x] Carry-forward pagination preserves the complete server total and stale cursor errors prompt refresh.

**Verification:**
- [x] `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/components/endOfDay/ManagerDetail.test.jsx src/pages/OperationsDatePage.test.js`
- [ ] Manual keyboard traversal of manager selection, form inputs, and paginated evidence.

**Dependencies:** Tasks 6-7

**Files likely touched:**
- `frontend/src/pages/OperationsDatePage.jsx`
- `frontend/src/components/endOfDay/ManagerDetail.jsx`
- `frontend/src/components/endOfDay/CarryForwardTable.jsx`
- `frontend/src/components/endOfDay/ManagerActionFields.jsx`
- `frontend/src/components/endOfDay/ManagerDetail.test.jsx`

**Estimated scope:** Medium

## Task 9: Complete the responsive bilingual visual system

**Description:** Add an RTL-first, accessible visual hierarchy for the two report layers, compact sparklines/bars, intervention status tokens, responsive tables/cards, and print-safe shared variables without decorative or misleading charts.

**Acceptance criteria:**
- [x] Arabic RTL and English LTR layouts use responsive direction-aware components.
- [x] Status meaning is conveyed by text/icon as well as color, with visible focus states.
- [x] Dense evidence tables scroll or reflow without clipping principal identifiers.

**Verification:**
- [x] `npm --prefix frontend run lint`
- [x] Component tests assert direction, status text, and RTL/LTR attributes.
- [ ] Manual responsive review at representative desktop/tablet/mobile widths.

**Dependencies:** Tasks 7-8

**Files likely touched:**
- `frontend/src/pages/OperationsDatePage.css`
- `frontend/src/pages/OperationsDatePage.jsx`
- `frontend/src/components/endOfDay/PerformanceTrend.jsx`
- `frontend/src/components/endOfDay/PerformanceTrend.test.jsx`

**Estimated scope:** Medium

## Checkpoint C: Management UI

- [ ] Tasks 6-9 focused tests pass.
- [ ] Executive and operational layers reconcile to the same API payload.
- [ ] Arabic/English, accessibility, and responsive reviews pass.
- [ ] Full frontend test, worker test, and lint commands pass.

## Task 10: Add Arabic and English semantic print/PDF reports

**Description:** Create one semantic print document fed by the frozen report/snapshot payload with explicit Arabic RTL and English LTR language selection, print styles, page headers/footers, score policy, manager detail, and carry-forward evidence.

**Acceptance criteria:**
- [x] Both language outputs contain identical facts/totals and real selectable/searchable text.
- [x] Arabic shaping/RTL and English LTR dates/numbers render correctly without clipping.
- [x] Printing failure does not save or alter the closure snapshot.

**Verification:**
- [x] `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/utils/endOfDayPrintReport.test.js`
- [x] Generate representative Arabic and English files and visually inspect rendered pages.
- [x] Confirm text extraction finds expected Arabic/English labels and exact totals.

**Dependencies:** Tasks 6-9

**Files likely touched:**
- `frontend/src/utils/endOfDayPrintReport.js`
- `frontend/src/utils/endOfDayPrintReport.test.js`
- `frontend/src/components/endOfDay/EndOfDayPrintDocument.jsx`
- `frontend/src/pages/OperationsDatePage.css`

**Estimated scope:** Medium

## Task 11: Add the reconciled multi-sheet Excel workbook

**Description:** Export executive summary, manager performance, carry-forward, order evidence, and scoring policy sheets from the same frozen payload used by the screen and print report.

**Acceptance criteria:**
- [x] Sheets have stable bilingual labels, filters, useful widths, and machine-readable numeric/date cells.
- [x] Workbook totals and manager/order membership reconcile exactly to the payload and PDFs.
- [x] The export respects complete totals and fetches required bounded evidence pages deliberately.

**Verification:**
- [x] `npm --prefix frontend test -- --watchAll=false --runTestsByPath src/utils/endOfDayWorkbook.test.js`
- [x] Re-open the generated workbook and assert sheet names, filters, typed values, and totals.

**Dependencies:** Task 6

**Files likely touched:**
- `frontend/src/utils/endOfDayWorkbook.js`
- `frontend/src/utils/endOfDayWorkbook.test.js`
- `frontend/src/pages/OperationsDatePage.jsx`

**Estimated scope:** Medium

## Task 12: Integrate, document, and prepare guarded Staging evidence

**Description:** Reconcile every output, update canonical documentation, execute all required local gates, inspect diffs for unrelated work, and prepare—but do not apply—Staging migration/deployment steps and rollback evidence.

**Acceptance criteria:**
- [ ] UI, saved snapshot, Arabic PDF, English PDF, and Excel agree for representative fixtures (local artifacts reconcile; snapshot round-trip awaits approved Staging migration).
- [x] `ARCHITECTURE.md`, `API.md`, and `DATABASE.md` describe the implemented source-of-truth code and persistence.
- [x] All required local gates pass; remote actions remain unperformed until separately authorized.

**Verification:**
- [x] Run every command listed in `tasks/plan.md` under Required repository gates.
- [x] `git diff --check` and scoped diff review pass.
- [x] Record remaining authenticated Staging, advisor, print, and Production boundaries honestly.

**Dependencies:** Tasks 1-11

**Files likely touched:**
- `ARCHITECTURE.md`
- `API.md`
- `DATABASE.md`
- affected integration tests only

**Estimated scope:** Medium

## Checkpoint D: Complete locally

- [ ] All task acceptance criteria are satisfied (authenticated Staging round-trip and manual keyboard/responsive review remain).
- [x] All Worker and frontend required local gates pass.
- [x] Both PDF languages and Excel have been generated and inspected.
- [x] No unrelated user changes were overwritten, reformatted, staged, or committed.
- [x] Staging/Production remain unchanged unless the owner separately authorizes exact remote actions.
