# Weekly and monthly performance view (gap 9) — design (owner-approved 2026-12-01)

Builds on the daily report specs:
- `2026-11-29-daily-operations-report-completion-design.md`
- `2026-12-01-daily-scoring-policy-v3-design.md`

Times are Asia/Riyadh.

## 1. Source of truth
- **Saved snapshots only.** The source is the saved end-of-day snapshots in `operations_day_snapshots`. Use the latest version per operational date. Their `performance_json` holds the managerPerformance and workload at close.
- **No recalculation.** The period view never recalculates unclosed days.
  - A day with no snapshot is a gap labelled "لم يُغلق" (past) or "لم يُغلق بعد" (today or future).
- **Never mix policy versions.**
  - Aggregates use only days of one policy version (`policy.version`; v3 from 2026-12-01).
  - A period that spans versions shows the latest version's aggregate, plus a note "N days on the previous scoring policy, shown separately". Those days are listed but not mixed in.
- No migration. A bounded read of snapshots for the range is enough (`listPerformanceSnapshotsInRange` or a narrow variant). It must not be capped below the number of days in the period: fetch the latest version per date.

## 2. Periods
- **Week:** Sunday to Saturday (the Saudi work week).
- **Month:** the calendar month.
- **Navigation:** previous / next period, and a date picker that snaps to its period.
- **URL:** `?period=week|month&start=YYYY-MM-DD`. Invalid input returns 400.

## 3. Aggregation (per team manager)
- **Sum, don't average.** For each component, sum the numerators and denominators across the scored days, then compute the ratio.
  - The carry-forward component sums its points and its order counts.
  - Closure quality uses the sum of penalty points and order counts. Mirror the engine's formula and reuse its helpers where possible.
  - Then apply the policy weights, with the engine's redistribution when a component is not applicable over the whole period.
- **Ranking needs enough days.**
  - A manager is ranked only with at least 3 scored days in a week, or at least 10 in a month.
  - Below that, show "بيانات غير كافية" and keep the manager out of the ranking (still listed).
- **Delta vs the previous period** of the same type: the score difference (one decimal), shown with a direction arrow and text. Show none when either side is insufficient.
- **Per manager:**
  - the overall score and the 5 components;
  - orders and completion %;
  - carried forward, split by reason (customer / operational / no reason);
  - late closures;
  - awaiting reason;
  - emergency handled %;
  - best and worst day (by daily score);
  - number of scored days.
- **Operations managers:**
  - day-close punctuality for the period: on time, late and not closed;
  - only role `operations_manager` is scored, as in the daily rule. Admin closes are counted separately.
- **Team totals:**
  - the team score (aggregated the same way over all managers' sums);
  - orders and completion %;
  - closed days out of the days in the period.

## 4. API
- **Endpoint:** `GET /api/operations/performance-periods?period=&start=`.
- **Access:** roles operations_manager and admin, through securityGateway and requireRoles, with the usual request limits, rate limit and request id.
- **Response:**
  - `{ period, start, end, policyVersion, days: [{date, status: closed|not_closed|pending, snapshotId, policyVersion}], team, managers: [...], dayClose, previous: { start, end, teamScore }, otherPolicyDays }`.
- **Pure aggregation module** (`edge-api/src/services/performancePeriods.js`) with unit tests. It must use hand-computed fixtures:
  - a 2-day example where averaging daily scores gives a different number than summing;
  - insufficient days;
  - a period spanning v2 and v3;
  - gaps;
  - punctuality.

## 5. UI (`.reports-ui` system, Arabic first, English copy, RTL, phone/tablet, keyboard)
- **Route:** a new page "الأداء الأسبوعي والشهري" at `/operations-manager/performance` and `/admin/performance`.
  - Link it from the workspace navigation and from the daily report page.
- **Layout, top to bottom:**
  1. Period switch (week/month), prev/next and a date picker.
  2. KPI tiles:
     - team score with delta;
     - orders;
     - completion %;
     - day-close punctuality;
     - closed days X/Y.
  3. Ranking table (the sortable `DataTable`), one row per manager:
     - score with ScoreBar;
     - delta;
     - a Sparkline of daily scores, with gaps for unclosed days;
     - orders, completion %, carried, late closures, awaiting reason;
     - "بيانات غير كافية" where relevant.
  4. Month heat calendar: managers × days.
     - Colour by thresholds: green ≥ 80, amber 60–79.99, red < 60, grey = not closed or no orders.
     - Each cell also shows the number, so colour is never the only signal.
     - Clicking a day opens the end-of-day report for that date.
     - In week mode the same grid shows 7 columns.
  5. Carry-forward reasons per manager: stacked horizontal bars (customer / operational / no reason) with a text table equivalent.
  6. Day-close punctuality table.
  7. Exports: PDF (print) and Excel, following the end-of-day export utilities, with escaping kept.
- **States:**
  - a skeleton on first load only;
  - errors keep the last data with a retry;
  - the empty state explains that only closed days count.

## 6. Tests
- **Worker:** the aggregation fixtures above; the route (400 on a bad period/start, 403 for other roles); latest version per date; no cap truncation.
- **Frontend:** page render, period navigation, sorting, heat calendar cell labels, insufficient-data rows, export content.
- **Staging gate:** a read-only assertion that the endpoint returns 200 with the expected shape for the current week.
