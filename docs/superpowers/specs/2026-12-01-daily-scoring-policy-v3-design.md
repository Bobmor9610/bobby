# Daily scoring policy v3 (owner-approved 2026-11-30)

Builds on docs/superpowers/specs/2026-11-29-daily-operations-report-completion-design.md (policy v2).
Times are Asia/Riyadh. Day D = the operational date.

## 1. Carry-forward component (team managers), weight 20
For each order of the manager on D that is not completed on D (outcome not completed and not
other terminal such as returned/refunded/canceled-with-customer-reason; canceled follows its reason):
- customer reason (customer asked to defer / reschedule / cancel, customer unreachable): 0 points,
  and the order is excluded from the daily_commitment_execution and backlog_recovery denominators.
- operational reason: 0.5
- no reason (awaiting_reason): 1
- additionally, +0.5 when the order is prior backlog (scheduled before D) and still not completed.
Score = clamp(100 x (1 - sum / manager_order_count)). not_applicable when the manager has no orders.
Component key: `carry_forward_discipline`. Expose per-manager evidence (order id, reason category,
points) for the UI.

## 2. Late order closure (team managers)
An order completed on D with completedAt Riyadh time in [22:00, 24:00) counts as completed but
carries risk `late_closure`, penalty rate 30 in closure_quality. Completed after midnight = not
completed on D (already a carry-forward on D).
Remove `awaiting_reason` from closure_quality penalties (it is now scored by component 1) to avoid
double counting.

## 2a. Emergency response with a customer reason (owner decision 2026-12-01)
A same-day emergency that is not completed on D and whose recorded reason is a customer reason
(customer asked to defer / reschedule / cancel, customer unreachable) is excluded from the
emergency_response denominator: it counts neither as handled nor as unhandled. If no emergency is
left, the component is not_applicable as usual. An emergency not completed with no reason or with
an operational reason still counts as unhandled.

## 3. Weights (team managers)
daily_commitment_execution 30, backlog_recovery 20, emergency_response 15,
carry_forward_discipline 20, closure_quality 15. Policy version 3. The existing redistribution of
weights for not_applicable components stays.

## 4. Day-close punctuality (operations managers, separate score)
- For day D, the day close is the FIRST end-of-day snapshot of D (operations_day_snapshots:
  created_at, created_by_user_id). On time if created_at < D 22:00 Riyadh; late otherwise
  (record the Riyadh time); `not_closed` if no snapshot exists and D is in the past.
  D = today with no snapshot yet: `pending` (not counted).
- Report payload gains `dayClose`: { status: on_time|late|not_closed|pending, closedAt, closedBy {id,name} }
  for D, and `closePunctuality`: per operations manager who closed any of the last 7 days
  (D-6..D, excluding pending), { userId, name, onTime, late, score = on-time share x 100 }, plus
  `notClosedDays` count (not_closed days are counted late for the team: show them separately
  since no person closed them).
- Owner decision 2026-12-01: punctuality scores operations managers only (role
  `operations_manager`). A day closed by an admin still sets that day's `dayClose` badge
  (on_time / late with the time and the closer's name and role), but the admin gets no punctuality
  row and the day counts for or against no operations manager; such days are reported as
  `otherClosedDays`.
- This score never enters team manager scores. It is excluded from the report fingerprint.
- Read cost: one snapshot range query (reuse listPerformanceSnapshotsInRange or add a narrow
  read of id, operational_date, created_at, created_by_user_id + user name).

## 5. UI
- Manager detail: carry-forward component with its evidence table (reason category, points);
  late closures listed in closure quality.
- Executive layer: a "إغلاق اليوم" status badge (أُغلق في الوقت / أُغلق متأخراً HH:MM / لم يُغلق / لم يُغلق بعد)
  and a "انضباط إغلاق اليوم" card listing operations managers with their 7-day score.
- PDF and Excel carry the same new fields.
- History sparkline already draws a boundary between policy versions; v2 snapshots stay v2.

## 6. Tests (hand-computed fixtures, exact numbers)
- manager whose only carries have customer reasons -> carry 100, execution excludes them.
- manager with 10 orders, 2 carried without reason -> carry 80.
- operational carry 0.5, prior-backlog carry +0.5.
- completion at 21:59 Riyadh (18:59Z) no late_closure; at 22:00 (19:00Z) late_closure; at 00:01 next day -> not completed on D.
- weights sum 100 and a full manager score computed by hand.
- dayClose on_time / late / not_closed / pending; punctuality over 7 days with two closers.
- 3 emergencies: 1 completed, 1 customer unreachable, 1 no reason -> emergency_response 1/2 = 50;
  all emergencies with customer reasons -> not_applicable.
- punctuality with two operations managers and one admin closing within the 7 days.
