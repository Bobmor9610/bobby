# Implementation Plan: End-of-Day Performance Report

## Overview

Implement the approved two-layer end-of-day report for general management and operations management. The report will include today's commitments, prior backlog, same-day emergencies, transparent manager performance scores, seven-day direction, immutable closure snapshots with optional actions, bilingual searchable print/PDF output, and a reconciled Excel workbook.

Design source: `docs/superpowers/specs/2026-10-12-end-of-day-performance-report-design.md`

## Architecture Decisions

- The Worker calculates authoritative cohorts, outcomes, scores, confidence, and trends; React only renders returned evidence.
- Use a bounded purpose-built Supabase report read instead of expanding the current single-date order scan or loading all orders into the Worker.
- Keep the existing daily-report route additive during a compatibility window.
- Version the scoring policy and snapshot the exact inputs, denominators, weights, score, hierarchy labels, and policy version.
- Keep management explanations/actions optional and immutable once included in a saved snapshot.
- Produce official Arabic RTL and English LTR print documents from semantic HTML so printed/Saved-as-PDF text remains selectable and searchable.
- Use deterministic templates in the initial release. No AI provider or model dependency is required.
- Do not apply a migration, deploy, or modify Production as part of local implementation without separate explicit approval.

## Dependency Graph

```text
Report-domain fixtures and score policy
        |
        v
Bounded database read model --> Worker report assembly and API contract
        |                                  |
        |                                  v
        +--------------------------> Frontend repository contract
                                           |
                      +--------------------+--------------------+
                      v                    v                    v
               Executive view      Manager drill-down    Print and Excel
                      \                    |                    /
                       +-------------------+-------------------+
                                           v
                             Immutable closure snapshots
                                           |
                                           v
                              Full verification and Staging gate
```

## Delivery Phases

### Phase 1: Truth model and scoring foundation

- Task 1 characterizes the current report and defines independent cohort/score fixtures.
- Task 2 implements the pure deterministic performance engine.
- Task 3 adds the bounded Supabase read model and adapter contract.

Checkpoint: all report-domain tests pass; cohort membership, cancellation treatment, manager ownership, and score math are independently reproducible.

### Phase 2: Complete backend vertical slice

- Task 4 assembles the new additive daily-report API response.
- Task 5 adds immutable versioned snapshot persistence and guarded command behavior.

Checkpoint: a Worker request can read a complete two-layer report and save/reload the same immutable evidence without changing any order.

### Phase 3: Management interface

- Task 6 adds the typed/normalized frontend report boundary and view-model state.
- Task 7 implements the executive layer.
- Task 8 implements manager drill-down, carry-forward evidence, and optional action inputs.
- Task 9 completes responsive bilingual visual styling and accessibility.

Checkpoint: both management layers work from the same server contract across loading, empty, partial-data, stale, and error states.

### Phase 4: Office artifacts and release evidence

- Task 10 implements Arabic and English semantic print/PDF documents.
- Task 11 implements the reconciled Excel workbook.
- Task 12 completes full verification, visual artifact review, documentation, and guarded Staging preparation.

Checkpoint: UI, snapshot, Arabic PDF, English PDF, and Excel totals reconcile exactly; repository gates pass.

## Implementation Sequence

Follow `tasks/todo.md` in order. Tasks 7, 10, and 11 may be implemented in parallel only after Task 6 freezes the frontend contract. Tasks 4 and 5 remain sequential because they share the report and snapshot contracts. Database migrations remain ordered and are never applied concurrently.

## Verification Strategy

### Narrow checks

- `node --test edge-api/test/dailyOperationsReportService.test.js`
- focused migration/adapter tests introduced by the tasks;
- `npm --prefix frontend test -- --watchAll=false --runTestsByPath ...` for affected components/utilities.

### Required repository gates

```bash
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
```

Use `/home/bob/.nvm/versions/node/v24.21.0/bin` on `PATH` when plain `npm` is unavailable.

### Staging-only evidence after separate approval

- verify migration parity against `vujcasxqmzltfmstijwu`;
- run Supabase security and performance advisors;
- confirm the Staging frontend binds only to `tarkeeb-pro-edge-api-staging`;
- run authenticated report/closure smoke tests with realistic manager hierarchy, backlog, emergency, cancellation, and unowned-order fixtures;
- visually inspect multi-page Arabic RTL and English LTR print-to-PDF files;
- compare the old and new totals for selected dates and explain every difference.

## Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Historical manager ownership is reconstructed from the current roster | High | Persist hierarchy evidence in each snapshot and lower confidence when effective-dated evidence is unavailable |
| Backlog/emergency queries become unbounded | High | Use a bounded database report read with complete aggregate totals and cursor-paginated evidence |
| Score appears authoritative with too little data | High | Return confidence and sample evidence; use `insufficient_data` instead of a definitive label |
| Emergency target is not configured | Medium | Return measured response facts and `not_scored`; never invent a threshold |
| Canceled/deferred work distorts interpretation | Medium | Count it as non-completion per owner decision while showing reason categories independently |
| Current fallback snapshot storage cannot preserve new guarantees | High | Add migrated versioned storage and fail closed for the new closure command rather than acknowledging an incomplete fallback snapshot |
| Arabic/English print totals diverge | High | Render both languages from one frozen report/snapshot payload and reconcile in automated tests |
| Canvas PDF loses searchable text | Medium | Official export uses semantic print HTML; retain legacy canvas export only for unrelated reports |
| Dirty worktree introduces unrelated changes | High | Edit only scoped files, inspect every diff, and never revert or commit unrelated user work |

## Open Questions

None blocking. The emergency-response component remains unscored until an approved response target exists in versioned configuration, as defined by the approved design.

## Definition of Complete

- Every checklist item in `tasks/todo.md` is complete.
- All local required gates pass on the integrated worktree.
- The report is demonstrably based on recorded data and manager ownership evidence.
- Historical snapshots remain readable and new snapshots are immutable/idempotent.
- Arabic and English print/PDF artifacts contain selectable/searchable text and pass visual inspection.
- Excel, print, UI, and snapshot totals reconcile.
- Any Staging or Production change is separately authorized and honestly reported.
