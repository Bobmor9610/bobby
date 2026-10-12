# End-of-Day Performance Report Design

Date: 2026-10-12
Status: Approved design, pending implementation plan

## 1. Purpose

Replace the current end-of-day count summary with a two-layer operational control report that helps management improve actual performance. The report must answer five questions from recorded operational data:

1. What work was expected today?
2. What was completed, left open, canceled, or deferred?
3. What older backlog and new emergency work affected the day?
4. Which team manager owns the remaining operational exposure?
5. What decisions and follow-up actions are required tomorrow?

The report is an operational and management control artifact. It must not infer physical completion from planned quantities, replace recorded order states, or use generated prose as evidence.

## 2. Users and Report Layers

### 2.1 Executive layer

The executive layer is for the general manager. It presents:

- total workload split into today's commitments, prior backlog, and same-day emergencies;
- completed, open, canceled, deferred, and carried-forward work;
- overall outcome and seven-day direction;
- one performance card per technical team manager;
- managers requiring intervention, with the leading recorded causes;
- tomorrow's carry-forward exposure and the decisions required;
- the report's closure state, author, generation time, and data confidence.

The executive layer stays concise enough to print as the first one or two pages of the report.

### 2.2 Operational layer

The operational layer is for the operations manager. It presents, under each technical team manager:

- workload by cohort;
- completed and non-completed outcomes;
- canceled, customer-deferred, unreachable-customer, operational-delay, and unknown-reason counts;
- open and overdue returns;
- SLA breaches, state mismatches, unassigned work, and missing schedules;
- technicians and orders as supporting evidence;
- prioritized carry-forward orders;
- optional management explanation;
- optional corrective action, responsible person, and follow-up due date.

Manager explanations and corrective actions are optional. Missing explanations produce a visible warning but never prevent end-of-day closure.

## 3. Workload Cohorts

Every order included in the report belongs to one primary cohort for the selected Riyadh operational date.

### 3.1 Today's commitments

Orders scheduled or operationally committed for the selected date. This is the denominator for the daily commitment completion metric.

### 3.2 Prior backlog

Orders committed before the selected date that were not terminal before that date and remained actionable during the selected day. Backlog age must be reported in calendar days and grouped into useful age bands.

### 3.3 Same-day emergencies

Urgent or emergency work accepted during the selected date, even when it was not part of the morning plan. Emergency classification must come from recorded priority/source fields and auditable timestamps, not free-form UI inference.

### 3.4 Cohort precedence

An order must not be counted twice. The backend applies this precedence:

1. same-day emergency;
2. prior backlog;
3. today's commitment.

The response records the selected cohort and the evidence used to classify it. Orders without enough evidence are placed in an `unclassified` data-quality bucket and excluded from rate denominators while remaining visible in workload totals and exception lists.

## 4. Outcome Rules

- `completed` is successful completion only when the authoritative internal workflow records completion.
- canceled orders and customer-requested deferrals count as non-completion, as approved by the owner.
- cancellation and deferral reasons remain separately visible so management can distinguish customer causes from internal operational causes.
- terminal return/refund states remain distinct from successful completion.
- an order may contribute to several risk indicators, but only one workload cohort and one primary outcome.
- missing reason data is reported as `unknown_reason`; it must never be silently assigned to the customer or the team.

## 5. Manager Ownership

The official performance unit is the technical team manager, not the individual technician.

- Orders are attributed using the persisted technician-to-top-level-manager hierarchy effective in the report data.
- Technician rows remain supporting evidence beneath their manager.
- Unassigned orders appear in a dedicated `unowned` management bucket and reduce the appropriate operational-quality component; they are not assigned to a manager by name inference.
- The snapshot stores manager and technician identities and labels used at closure time so later roster changes do not rewrite history.
- If historical effective-dated hierarchy is not available for an older date, the report must label ownership as reconstructed from the current recorded hierarchy and lower its confidence indicator.

## 6. Transparent Performance Engine

The performance score is deterministic, explainable, versioned, and calculated by the backend. The browser must never calculate the authoritative score.

### 6.1 Score components

The total score is 100 points:

| Component | Weight | Meaning |
| --- | ---: | --- |
| Daily commitment execution | 35 | Successful completion of today's commitments |
| Backlog recovery | 25 | Reduction of prior actionable backlog |
| Emergency response | 20 | Timely handling of same-day urgent work |
| Closure quality | 20 | Operational integrity of the remaining workload |

### 6.2 Component calculation

Each component is normalized to a value from 0 to 100, multiplied by its weight, and rounded only after the weighted total is calculated.

- **Daily commitment execution:** completed today's commitments divided by all today's commitments. Canceled and deferred orders remain in the denominator and are not counted as completed.
- **Backlog recovery:** prior-backlog orders successfully completed during the selected date divided by actionable prior backlog entering the day.
- **Emergency response:** same-day emergencies completed within the configured response target divided by emergencies received that day. Until a project-specific target is configured, the report shows the measured response distribution and marks this component `not_scored` rather than inventing a threshold.
- **Closure quality:** begins at 100 and applies bounded, documented penalties for overdue returns, SLA breaches, state mismatches, unassigned work, missing schedules, and unknown non-completion reasons. Penalties are rate-based to avoid penalizing large teams merely for handling more work. Exact penalty bands belong in versioned configuration and tests, not UI constants.

If a component has no eligible denominator, it is marked `not_applicable`; its weight is redistributed proportionally across the other eligible components. The response includes raw numerators, denominators, applied weight, component score, and reason codes.

### 6.3 Score interpretation

The UI uses neutral operational labels rather than personal judgments:

- `on_track`
- `watch`
- `intervention_required`
- `insufficient_data`

Thresholds are versioned with the scoring policy. Color is never the only carrier of meaning.

### 6.4 Confidence

Every manager score includes `high`, `medium`, or `low` confidence based on sample size, ownership quality, and missing operational fields. A low-confidence score cannot be presented as a definitive ranking.

## 7. Seven-Day Direction

The report compares the selected date with the preceding six Riyadh operational dates.

- Direction is calculated separately from the daily score.
- It uses comparable daily manager scores and the same scoring-policy version where possible.
- The result is `improving`, `stable`, `declining`, or `insufficient_history`.
- The API returns the seven daily points and the change in score, backlog, completion, cancellations/deferrals, emergency response, and carry-forward volume.
- The UI shows a compact sparkline plus a textual direction label.
- A changed scoring-policy version creates a visible boundary; scores from incompatible policies are not silently joined into one trend.

## 8. Data and API Design

### 8.1 Read model

Extend the focused daily operations report service instead of computing management metrics in React. The backend read must include:

- today's scheduled commitments;
- actionable orders committed before the selected date;
- same-day urgent/emergency arrivals;
- status and ownership evidence as of the report date where available;
- manager hierarchy;
- cancellation/deferral reason categories;
- return, SLA, scheduling, and state-integrity signals;
- seven-day comparable aggregates.

The existing single-date order query is insufficient because it cannot represent prior backlog or same-day arrivals reliably. The database adapter must expose a bounded, purpose-built report read rather than loading an unbounded global order list into the Worker.

### 8.2 Response contract

The daily-report response adds:

- `workload`: cohort and outcome totals;
- `executive`: decisions, carry-forward exposure, and data quality;
- `managerPerformance[]`: manager identity, workload, component evidence, score, confidence, direction, and risk reasons;
- `trend`: comparable seven-day organization totals;
- `carryForward`: paginated prioritized orders;
- `policy`: score policy identifier, version, weights, thresholds, and response target provenance;
- existing summary, city, status, and issue data during a compatibility window.

Detailed order lists remain bounded and cursor-paginated. Summary totals must cover the complete report population, not the current page.

### 8.3 Snapshot command

Closing the day creates an immutable snapshot containing:

- the complete executive summary;
- manager performance inputs, scores, confidence, and trends;
- policy identifier and version;
- prioritized carry-forward facts;
- optional management explanations and corrective actions;
- actor, request ID, Riyadh operational date, and generation timestamp;
- a data fingerprint suitable for audit and idempotent replay.

Saving a snapshot does not mutate order status, assignment, scheduling, or operational date.

### 8.4 Management notes

Optional closure inputs are structured per manager:

- `explanation`
- `correctiveAction`
- `responsiblePerson`
- `followUpDate`

Inputs are length-bounded, sanitized, stored with the immutable snapshot, and audited. A missing field produces a warning only.

### 8.5 Persistence

Create an ordered Supabase migration that either extends the existing snapshot record with versioned JSONB fields or introduces child rows owned by the snapshot. The chosen schema must:

- keep existing snapshots readable;
- enable RLS on exposed tables;
- grant writes only through the backend service role;
- preserve append-only snapshot history;
- support idempotency and audit correlation;
- use `timestamptz` for instants and `date` for operational/follow-up dates.

## 9. User Interface

### 9.1 Executive view

The first view contains:

- report identity and closure state;
- five principal KPI cards;
- workload-cohort composition;
- seven-day organizational direction;
- manager cards ordered by intervention need;
- top causes and tomorrow decisions;
- data-quality/confidence notice.

### 9.2 Manager drill-down

Selecting a manager opens an in-page detail section with:

- score explanation and component evidence;
- seven-day trend;
- workload and outcome breakdown;
- technician evidence table;
- prioritized carry-forward table;
- optional management note/action editor before snapshot creation.

### 9.3 Visual language

- Use a clear RTL-first hierarchy and bilingual labels.
- Use status text and icons alongside accessible colors.
- Avoid decorative charts without a decision purpose.
- Use compact bars/sparklines for trend and cohort comparison.
- Provide loading, empty, partial-data, stale-report, and error states.
- Preserve desktop density while remaining usable on tablet/mobile.
- Keep monitoring mode distinct from immutable end-of-day closure.

## 10. Printing, PDF, and Excel

### 10.1 Printable report

Add dedicated Arabic and English semantic print documents and print stylesheets. The user explicitly selects Arabic or English before printing. The primary official output uses browser printing (`window.print`) so users can print directly or choose Save as PDF while retaining real searchable/selectable text in either language.

The print document includes:

1. executive summary;
2. manager performance table and trends;
3. carry-forward and intervention list;
4. optional explanations and actions;
5. report metadata and scoring-policy version.

The Arabic document uses RTL layout and bilingual-safe Arabic fonts. The English document uses LTR layout, English labels, and locale-appropriate number/date presentation. Both outputs contain the same facts, totals, score evidence, and policy version. Fonts must be embedded or loaded before printing, and representative outputs in both languages must be visually inspected for text shaping, alignment, clipping, and page breaks. The existing canvas-based `html2pdf` export may remain temporarily for legacy order-list exports but is not the official management report path.

### 10.2 Excel workbook

The Excel export contains filterable sheets:

- `Executive Summary`
- `Manager Performance`
- `Carry Forward`
- `Order Evidence`
- `Scoring Policy`

All totals come from the same server report/snapshot contract used by the UI and print view.

## 11. Artificial Intelligence Boundary

The first release requires no external AI service and incurs no model cost.

- The deterministic engine owns all scores, classifications, and trend calculations.
- A later optional explanation provider may summarize already-calculated evidence and propose follow-up actions.
- Generated text must cite the report facts/reason codes it used and must be labeled as generated guidance.
- AI output cannot change scores, ownership, order status, closure state, or stored operational facts.
- If no configured provider is available, the product uses deterministic bilingual templates and remains fully functional.
- No customer phone, address, free-form notes, or other unnecessary personal data may be sent to a model.

## 12. Authorization and Safety

- Admin and operations-manager roles may read the report according to existing workspace authorization.
- Snapshot creation and management-note submission use the existing approved closure roles.
- The Worker remains the trust boundary for authorization, validation, request IDs, rate limiting, and audit logging.
- React never reads report tables directly from Supabase.
- No report action bypasses `securityGateway`.
- Production migrations or deployments require separate explicit approval.

## 13. Error and Concurrency Handling

- Snapshot creation uses an idempotency key and rejects a changed replay payload.
- The snapshot records the report fingerprint and generated-at value.
- If underlying report data changes between review and closure, the command returns a conflict and asks the user to refresh before saving.
- Partial manager hierarchy or missing fields produce explicit data-quality warnings, not silent zeroes.
- Pagination cursor staleness continues to return a refreshable conflict.
- Print and Excel generation fail visibly and do not mark the day as closed.

## 14. Compatibility and Rollout

1. Add the new backend read model and score engine behind an additive response contract.
2. Add snapshot persistence compatible with existing archived snapshots.
3. Build the redesigned UI while preserving the existing route.
4. Add the semantic print and workbook exports.
5. Validate locally, then apply migration and verify advisors on isolated Staging only.
6. Run authenticated Staging tests using realistic manager hierarchies and workload cohorts.
7. Compare old and new report totals for the same dates and investigate every unexplained variance.
8. Production migration and deployment remain separately authorized actions with backup and rollback evidence.

## 15. Verification

### Backend

- cohort precedence and no double counting;
- canceled/deferred work included as non-completion;
- score component numerators, denominators, weight redistribution, rounding, and policy version;
- low-volume and missing-data confidence;
- manager ownership and unowned bucket;
- seven-day direction and scoring-policy boundaries;
- complete totals independent of cursor pages;
- snapshot idempotency, stale-report conflict, immutability, and legacy mapping;
- authentication and role authorization.

### Frontend

- executive and operational layers render from the server contract;
- manager drill-down and optional note/action behavior;
- accessible status labels and keyboard interactions;
- loading, empty, partial, stale, and failure states;
- responsive RTL and English layouts;
- legacy snapshots remain readable.

### Artifacts

- searchable/selectable Arabic and English PDFs produced through the print path;
- visual review of representative multi-page Arabic RTL and English LTR outputs;
- Excel sheet names, filters, totals, and manager/order reconciliation;
- UI, print, Excel, and stored snapshot totals match exactly.

### Repository gates

Run all required Worker and frontend tests, lint, build, Staging gates, migration parity, and Supabase security/performance advisors. Unit tests alone do not establish release readiness.

## 16. Success Criteria

The redesign is successful when a general manager can understand the day's outcome and intervention needs in under two minutes, and an operations manager can identify every material carry-forward order, its accountable team manager, recorded cause, and next action without reconstructing the story from separate screens.
