# Daily Operations Report Completion Design

Date: 2026-11-29
Status: Approved in conversation (sections 1–4), pending written-spec review
Owner decisions: recorded in section 2
Builds on: `docs/superpowers/specs/2026-10-12-end-of-day-performance-report-design.md` (the 2026-10-12 design stays authoritative where this document is silent)

## 1. Purpose and scope

The two-layer end-of-day performance report was re-wired into `main` on 2026-11-29 (PR #141) after the 2026-11-22 merge had dropped its wiring. An owner trial on Staging and a review against the 2026-10-12 design found eleven gaps. This design closes the gaps chosen for sub-project 1 and restores the daily monitoring report.

The work is split into three sub-projects, built in order:

1. **Shared daily calculation and end-of-day completion** (this document, sections 3–9).
2. **Daily monitoring report** (this document, section 6.2): the same calculation shown during the day.
3. **Operations dashboard alignment** (out of scope here; a separate design after sub-projects 1 and 2).

### 1.1 Gaps and their disposition

| # | Gap | Disposition |
|---|---|---|
| 1 | Seven-day direction never works: nothing fills `history` | Fix (section 4.3) |
| 2 | Emergency response (20% of the score) is never scored; `handledWithinResponseTarget` is never computed | Fix (sections 2, 4.1) |
| 3 | Management explanations and actions are missing from the PDF | Fix (section 6.4) |
| 4 | Report query plan not measured on Staging | Verify (section 8) |
| 5 | Full keyboard path through managers and fields not checked | Verify (section 8) |
| 6 | PDF and Excel not reconciled with the saved snapshot | Verify (section 8) |
| 7 | Corrective actions are recorded but never followed up | Build (sections 4.4, 5) |
| 8 | No close reminder and no summary sent to the general manager | Deferred |
| 9 | No week or month view | Deferred |
| 10 | Non-completion reasons are not required, so "unknown reason" penalizes managers | Build (sections 4.5, 6.3) |
| 11 | The "Daily monitoring report" menu link points to a section removed on 2026-08-22 (`6ab8f26`); the monitoring mode exists but no route mounts it; the dashboard and the report compute "open/late/completed" separately | Build (section 6.2); dashboard alignment in sub-project 3 |

## 2. Owner decisions (2026-11-29)

- **Emergency handled in time:** a same-day emergency counts as handled when it is completed on the same Riyadh operational day it was received. Policy version becomes 2.
- **Seven-day history source:** a closed day uses its saved snapshot (frozen); an unclosed day is recalculated from orders and labelled `recalculated`.
- **Included now:** gap 7 (action follow-up) and gap 10 (required non-completion reason). Deferred: gaps 8 and 9.
- **Reason rule:** a reason is required whenever an order moves to canceled, postponed, suspended or rescheduled, in the web interface for technicians and operations. An order that simply stays open is not blocked; it is reported as `awaiting_reason`, not as `unknown_reason`. The Android field app (`kumeelTech`) adopts the rule later, in its own repository.
- **Architecture:** option A, one shared calculation module in the Worker; the database supplies facts only.
- **Interface:** professional, consistent with the existing visual language (section 6.5).

## 3. Architecture

The database supplies raw facts. One Worker module decides what each order means for a given day. Every screen renders the result without recalculating it.

```text
read_daily_manager_performance_input (Postgres, bounded)
        |
        v
dailyOrderFacts.js  (pure: one order, one day -> facts)
        |
        +--> dailyPerformanceEngine.js (pure: facts -> manager scores)
        +--> dailyHistory.js           (six prior days: snapshot, else recalculated)
        |
        v
dailyOperationsReportService.js  (one response, mode = monitoring | end_of_day)
        |
        +--> End-of-day page   (/<role>/operations-date)
        +--> Monitoring page   (/<role>/daily-monitoring)
        +--> Operations dashboard daily counters (sub-project 3)
```

### 3.1 Units

| Unit | Kind | Responsibility | Depends on |
|---|---|---|---|
| `edge-api/src/services/dailyOrderFacts.js` (new) | Pure function | Classify one order for one operational date: cohort, outcome, reason, risks, emergency handling | Nothing |
| `dailyPerformanceEngine.js` (existing) | Pure function | Score managers from facts only; its cohort/outcome classifiers move into `dailyOrderFacts.js` | `dailyOrderFacts.js` |
| `edge-api/src/services/dailyHistory.js` (new) | Reads data | Build the six prior operational dates per manager | snapshots read, read model, facts, engine |
| `dailyOperationsReportService.js` (existing) | Assembles the response | Both modes from the same facts; adds `history` and `actionItems` | all above |
| `edge-api/src/services/endOfDayActionItemsService.js` (new) | Endpoint service | Read and close follow-up actions | adapter |
| `ordersService.js` status paths (existing) | Tightened | Refuse a non-completed transition without a reason | — |

## 4. Calculation rules

### 4.1 `dailyOrderFacts(order, operationalDate)`

Returns `{ cohort, outcome, reason, risks, emergencyHandledSameDay, evidence }`.

- **Cohort** (precedence unchanged from the 2026-10-12 design): `same_day_emergency` → `prior_backlog` → `today_commitment` → `unclassified`.
- **Outcome:** `completed`, `open`, `canceled`, `deferred`, `awaiting_reason`.
  - `awaiting_reason`: not completed, not canceled, and none of `cancellation_reason`, `reschedule_reason`, `suspension_reason`, `delay_reason`, `customer_action` or a contact outcome is recorded.
- **Reason:** `customer_canceled`, `customer_deferred`, `customer_unreachable`, `operational_reason`, or `awaiting_reason` (replaces `unknown_reason` for orders that simply have not been given one).
- **Risks:** overdue return, SLA breach, state mismatch, unassigned, missing schedule.
- **Emergency handled:** `true` when the cohort is `same_day_emergency` and the completion instant falls on `operationalDate` in Asia/Riyadh.
- All date comparisons use the Riyadh operational day.

### 4.2 Scoring policy version 2

- Weights unchanged: commitment 35, backlog 25, emergency response 20, closure quality 20.
- Emergency response is scored as handled-same-day ÷ same-day emergencies; `not_applicable` when there were none.
- The closure-quality penalty for unknown reasons applies to `awaiting_reason` at the existing rate; it is reported under its new name.
- Policy version 1 snapshots remain readable and are never re-scored.

### 4.3 Seven-day history (`dailyHistory.js`)

- For each of the six prior Riyadh dates: use the latest version-2 snapshot of that date (`source: snapshot`); otherwise recalculate through facts and engine (`source: recalculated`); on failure, `source: unavailable`.
- Each point carries `{ date, source, policyVersion, managers: { [managerKey]: score } }`.
- Direction (`improving`, `stable`, `declining`, `insufficient_history`) uses only points with the current policy version; a version change is returned as a boundary.
- Recalculation is bounded (each day capped at 5,000 orders, as today). If the measured cost is too high (section 8), recalculation runs only in `end_of_day` mode and the monitoring mode shows today only.

### 4.4 Action follow-up

- Each management action with a corrective action or a follow-up date, saved at closing, becomes one follow-up item.
- The report for date D lists, under each manager, open items whose follow-up date is on or before D, plus items closed on D.
- An item stays open until an admin or operations manager marks it done, with an optional note.

### 4.5 Required reason

- Operations users (admin, operations manager, customer service) moving an order to `canceled` through `PUT /api/operations/orders/:id/status` must send `reason`; it is stored in `cancellation_reason`. (`POST .../cancel` already requires it.)
- Admin and operations managers setting `customerAction: "reschedule_requested"` through the order update must send `rescheduleReason` (customer service already must).
- Technicians keep their existing rules (they cannot reschedule; suspension requires a reason).
- The batch status path is excluded: it mirrors provider statuses from imports and is not a human decision.
- Missing reason: `422 ORDER_REASON_REQUIRED`; nothing is changed.

## 5. Data and API

### 5.1 Migrations

0. `read_daily_manager_performance_input` gains `rescheduleReason` and `suspensionReason` keys (the function already selects `orders.*`).
1. `end_of_day_action_items`:
   - `id bigint generated always as identity primary key`, `snapshot_id bigint not null references operations_day_snapshots(id)`, `operational_date date not null`, `manager_technician_id bigint references technicians(id)`, `explanation text`, `corrective_action text`, `responsible_person text`, `follow_up_date date`, `status text not null default 'open' check (status in ('open','done'))`, `created_at timestamptz not null default now()`, `created_by_user_id bigint references users(id)`, `closed_at timestamptz`, `closed_by_user_id bigint references users(id)`, `closing_note text`.
   - Length checks matching the existing input bounds (2,000 / 200 characters).
   - Index on `(status, follow_up_date)` and on `snapshot_id`.
   - RLS enabled; `anon` and `authenticated` have no access; `service_role` gets explicit `select, insert, update` (never default privileges).
2. `create_end_of_day_performance_snapshot` gains the insert of follow-up items in the same transaction. Its existing body is otherwise unchanged, verified by diff. An exact replay returns the stored snapshot before any insert, so no duplicate items are created.

No change to `service_orders`: the reason columns exist.

### 5.2 Endpoints

| Method | Path | Roles | Change |
|---|---|---|---|
| GET | `/api/operations/daily-report` | admin, operations manager | Additive fields `history`, `actionItems`, `outcomes.awaitingReason`; `policy.version = 2` |
| PATCH | `/api/operations/end-of-day-action-items/:id` | admin, operations manager | New. Body `{ status: "done", note?, expectedStatus: "open" }`. `409` when already done. Audited |
| PUT | `/api/operations/orders/:id/status`, batch status | as today | `422 ORDER_REASON_REQUIRED` rule (section 4.5) |

Rate limits, request IDs, authentication and workspace-role checks are unchanged.

## 6. Interface

### 6.1 End-of-day page (`/admin/operations-date`, `/operations-manager/operations-date`)

- **Header band:** date control, previous/next day, mode badge ("End of day"), closure state (open / closed at HH:MM by name), data confidence.
- **Executive layer:** four KPI tiles (today's workload, completed, carried forward, intervention managers), then the leading reasons and tomorrow's decisions.
- **Manager cards:** score, label, confidence, a seven-point sparkline with a direction label; recalculated points are hollow; a policy-version boundary is a dashed vertical line with a tooltip.
- **Manager detail:** component breakdown (numerator/denominator per component), awaiting-reason orders with links to each order, carry-forward table, open previous actions with "Mark as done", and the optional action fields for today.
- **Closing:** "Close the day" stays enabled when explanations are missing; a warning lists managers without one.

### 6.2 Daily monitoring page (`/admin/daily-monitoring`, `/operations-manager/daily-monitoring`)

- Same page component in `monitoring` mode: open issues, same-day emergencies, late orders and awaiting-reason orders, from the same calculation.
- No closing controls and no snapshot list.
- Refreshes on the existing inbox poll; a "last updated" time is always visible.
- The menu item "Daily monitoring report" points here; the dead `#operations-monitoring-report` anchors are removed.

### 6.3 Reason prompt

- The reason prompt reuses the operations dashboard's existing action dialog (`Dashboard.jsx` `actionDialog` of type `cancel` or `reschedule`). A status move to `canceled` opens that dialog instead of calling the status route directly.
- Choosing canceled, postponed, suspended or rescheduled opens the action dialog with common reasons per state plus an optional note.
- The confirm button is disabled until a reason is chosen; the Worker enforces the same rule.
- Keyboard: focus moves into the dialog, Escape cancels, focus returns to the control that opened it.

### 6.4 Printing and Excel

- PDF (Arabic RTL and English LTR) adds section 4 of the 2026-10-12 design: explanations, corrective actions, responsible persons, follow-up dates, and open previous actions.
- Excel adds an `Action Items` sheet.
- Both use the same report or snapshot payload as the screen; nothing is recalculated in the browser.

### 6.5 Visual design

The report must read as a management instrument: calm, dense with evidence, and readable at a glance. The owner asked (2026-11-29) for the existing styles and components to be developed, not merely reused. The report pages therefore get a new, layered visual system that keeps the brand (green `--accent` / `--brand-dark`, gold `--brand`) and the "Tajawal" font, and modernizes everything around them.

**Scope rule:** the new layer is additive and scoped to the report pages (a `.reports-ui` root class and its own stylesheet). The rest of the application is unchanged until the owner decides to adopt the system elsewhere; the operations dashboard (sub-project 3) is the first candidate.

#### 6.5.1 Design tokens (new, `frontend/src/styles/reports-tokens.css`)

- **Color roles**, derived from the existing brand values and documented next to them: `--r-surface-0` (page), `--r-surface-1` (panel), `--r-surface-2` (raised/selected), `--r-border`, `--r-text`, `--r-text-muted`, `--r-accent`, `--r-accent-soft`, `--r-gold`, and four semantic status pairs (`--r-ok`/`--r-ok-soft`, `--r-watch`/`--r-watch-soft`, `--r-risk`/`--r-risk-soft`, `--r-neutral`/`--r-neutral-soft`) mapped to `on_track`, `watch`, `intervention_required`, `insufficient_data`. Every pair is checked for WCAG AA contrast.
- **Dark theme:** the same roles redefined under `prefers-color-scheme: dark` and an explicit `[data-theme]` override, limited to the report pages.
- **Spacing scale:** 4 px base (`--r-space-1` … `--r-space-8`); no ad-hoc margins.
- **Radius and elevation:** three radii (6 / 10 / 16 px) and three elevations (flat, raised, overlay), replacing per-component shadows.
- **Type scale:** five steps (caption 12, body 14, label 13 medium, title 18 semibold, KPI value 28 semibold); tabular figures (`font-variant-numeric: tabular-nums`) for every number.
- **Motion:** 150 ms ease-out for state changes only; none when `prefers-reduced-motion` is set.

#### 6.5.2 Component set (new, `frontend/src/components/reportsUi/`)

Small, documented, tested components that the report pages compose; the existing `components/endOfDay/*` are rebuilt on them:

| Component | Purpose |
|---|---|
| `KpiTile` | Value, label, delta versus yesterday with direction text, optional hint |
| `StatusBadge` | Icon + text + color for the four labels and for outcomes |
| `Sparkline` | Seven points, snapshot/recalculated/unavailable styles, policy boundary |
| `ScoreBar` | Score 0–100 with its four weighted components as segments and an accessible text equivalent |
| `ManagerCard` | Selectable card composed of the above; keyboard and screen-reader ready |
| `DataTable` | Sortable, sticky header, tabular numbers; stacks into labelled rows on phones |
| `SectionHeader` | Title, subtitle, actions slot, last-updated time |
| `EmptyState`, `Skeleton`, `ErrorState` | Standard empty, loading and error presentations (error shows request ID and retry) |

Each component has a unit test for rendering, labels and keyboard behavior, and is reviewed in Arabic RTL and English LTR.

#### 6.5.3 Page rules

- **Typography:** "Tajawal" for Arabic and the existing Latin stack, on the type scale above; labels in `--r-text-muted`.
- **Hierarchy:** one primary question per band: "how did the day go" (KPI tiles), "who needs attention" (manager cards ordered by label, then score), "what happens tomorrow" (decisions and carry-forward).
- **Status meaning:** every label pairs an icon and text with its color (`on_track`, `watch`, `intervention_required`, `insufficient_data`); color is never the only carrier.
- **Sparkline:** inline SVG, about 96×28 px, no axes; solid dots for snapshot points, hollow for recalculated, a gap for unavailable; the direction label sits beside it in text.
- **Layout:** a 12-column grid on desktop (KPI tiles four across, manager cards three across), two columns on tablet, one column on phones with a 16 px side gutter and no horizontal page scroll; tables become stacked rows on phones.
- **States:** skeleton placeholders while loading; explicit empty states ("No work recorded for this day"); errors with a retry action and the request ID; "insufficient history" shown as text, never as a blank chart.
- **Direction:** RTL for Arabic and LTR for English, mirrored correctly, including sparkline direction (time runs in the reading direction).
- **Accessibility:** native buttons and inputs; visible focus rings; cards selectable with Enter and Space; WCAG AA contrast for text and status labels.
- **Print:** a dedicated print stylesheet, A4, no navigation, page breaks between layers, selectable text.

## 7. Errors and concurrency

- History recalculation fails or times out: today's score is still returned; affected points are `unavailable`.
- Two users close the same action: the second receives `409` with the current state.
- A stale browser tab sends a status change without a reason: `422` with an Arabic message; nothing changes.
- Snapshots of policy version 1 are shown with their version and never joined to version-2 points without a boundary.
- A permission error is never reported as an empty list or as missing storage.

## 8. Verification

- **Unit (Worker):** `dailyOrderFacts` cases (emergency completed same day vs next day, canceled with and without a reason, backlog, unclassified, Riyadh day boundaries); engine scores unchanged under policy 1 and correct under policy 2; `dailyHistory` (closed day, unclosed day, failed day, policy boundary); action-item service (close, double close, roles).
- **Migrations:** follow-up items created once per snapshot, none on replay; explicit grants; no browser access; the snapshot function body unchanged except the insert (diff test).
- **Frontend:** each `reportsUi` component (rendering, labels, keyboard, RTL and LTR); token contrast pairs at WCAG AA in light and dark; sparkline points and labels, action closing, reason dialog (keyboard included), monitoring route and menu link, PDF contains actions, Excel `Action Items` sheet; pages outside `.reports-ui` render unchanged (snapshot of computed styles on one existing page).
- **Staging gate** (`tests/staging-end-of-day-report.spec.js`, extended): history present with sources; an action created at closing appears on the next report and can be closed; a status change without a reason is refused; the monitoring page opens from the menu link; monitoring and end-of-day totals match for the same date; full keyboard path through manager selection and action fields.
- **Measurement:** daily-report response time and the read model's query plan on Staging, before and after history recalculation.
- **Reconciliation:** the screen, the saved snapshot, both PDFs and the Excel workbook show the same totals and scores for the gate fixture.

## 9. Rollout

Separate pull requests, each with a Staging gate run before merging:

1. `dailyOrderFacts` and the engine on top of it (policy version 2).
2. History, action items and their migrations.
3. Required reason in the Worker and the reason dialog.
4. Report visual system: `reports-tokens.css` and `components/reportsUi/*` with their tests, scoped to `.reports-ui` (no page changes yet).
5. Interface: end-of-day page and the monitoring page and route rebuilt on the new system, printing and Excel.

Then a Staging trial window for the owner. Production is out of scope; it follows only a planned release from `main` with separate approval. The Android app adopts the reason rule in its own repository.

## 10. Success criteria

- The monitoring report and the end-of-day report show the same numbers for the same date.
- Gaps 1–7, 10 and 11 are closed and proven on the Staging gate; gaps 8 and 9 remain recorded as deferred.
- No order without a recorded reason is counted as "unknown"; it is visible as "awaiting reason".
- The owner accepts the report after a Staging trial.

## 11. Out of scope

- Production release.
- Operations dashboard changes (sub-project 3).
- Close reminder, sent summary, and week/month views (gaps 8 and 9).
- The Android field app.
