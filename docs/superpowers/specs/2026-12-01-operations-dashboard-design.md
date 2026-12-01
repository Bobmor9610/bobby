# Operations dashboard (sub-project 3) — design spec

Status: FINAL, owner-approved 2026-12-01. Base design = the Codex proposal `2026-12-01-operations-dashboard-proposal-ar.md` (layout, mobile targets, executive card, ranking formula, read contract), with the adjustments in this file. Where they differ, this file wins.

## 1. Purpose

The operations manager opens the system and, within 5 seconds and without scrolling, knows the 3 most important things to do now. Rule: decide → act → understand. Exceptions first; analysis below.

The dashboard runs live operations. It does not repeat the end-of-day report, which is for accountability.

## 2. Users (owner decision)

- **Operations manager:** the full dashboard. It becomes the home page of `/operations-manager`.
- **Owner / system owner (admin):** a short executive view on the admin home page:
  - day status, team score, the top 3 risks, and the day-close status;
  - a link into the full dashboard.

## 3. The owner's top problems

These drive the priority order of the action queue:

1. **Technicians late for the appointment.**
2. **Orders forgotten for days.**
3. **Zamil returns.**

## 4. Definitions (data verified on Production 2026-12-01)

- **At risk today (owner rule):** an order of today that is not completed and **not picked up from the warehouse by 13:00 Riyadh**.
  - Picked up means any of:
    - `warehouse_received_at` is set;
    - Zamil status is `Shipped`, `Installed` or `Completed`;
    - `work_started_at` is set.
  - Note: `warehouse_received_at` was set on only 14 of 336 orders in the last 30 days. For Zamil orders the Zamil status carries the signal (Scheduled → Ready To Pickup → Pick Up Requested → Shipped → Installed → Completed).
  - Recording the receipt is NOT mandatory (owner decision). Non-Zamil orders without a signal are labelled "بلا إشارة استلام" (no pickup signal), never "لم يُستلم" (not picked up). Revisit after two weeks of use.
  - Before 13:00 the same orders show as "not yet picked up" (amber), not at risk.
- **Late in execution (replaces "late for appointment"):** an order of today that is still not completed at 17:00 Riyadh.
  - Why: on Production every `scheduled_time` is the default `09:00`, and 191 of 309 completed orders in the last 30 days never recorded `work_started_at`. So appointment-based lateness would flag nearly everything.
  - The day is measured by milestones instead: pickup signal by 13:00 (at risk), completion by 17:00 (late in execution), close by 22:00 (late closure, already scored).
  - Real appointment times are a separate operational decision for later.
- **Forgotten:** an open order with no change for 3 or more days, or scheduled before today and still open.
  - "No change" means none of: `updated_at`, a status change, or an internal message.
  - It is listed with its age in days.
- **Zamil returns:** `return_phase` is open, or the status/Zamil status is a return request.
  - Overdue when `return_deadline` is before today.
  - Due soon when the deadline is today or tomorrow.
- **Unassigned today:** an order of today, or a same-day emergency, with no technician.
- **Awaiting reason:** the same as the end-of-day report (shared facts module).
- All counts skip archived orders.

## 5. Layout (top to bottom)

1. **Command bar (sticky)**
   - Global search (the existing `OperationsGlobalSearch`): order no., Zamil no., customer phone, technician.
   - A countdown to the 22:00 day close.
   - System health: minutes since the last successful Zamil sync (green < 30, amber < 90, red otherwise).
2. **"Now" strip:** 5–6 critical counters. Each is clickable and opens the filtered list behind it. A zero is grey or hidden; severity is shown by colour.
   - At risk today (not picked up by 13:00).
   - Late for appointment.
   - Forgotten orders.
   - Zamil returns overdue or due soon.
   - Unassigned today.
   - Open emergencies.
3. **"Do now" action queue**
   - Up to 10 items, ranked by explicit rules (no AI):
     - Use the Codex proposal's formula (section 4 of that file): the owner's top problems first; within a group, points = severity × (1 + completed age units, capped at 6).
     - Ties are broken by category order, then the oldest reliable event time, then the order id.
     - Each order appears once, under its highest-ranked reason.
     - Category order: late in execution, forgotten, Zamil return, at risk, open emergency, unassigned.
   - Each item is one plain sentence plus a link to the order or a filtered list.
   - Owner decision: links, not inline actions.
4. **Today's flow**
   - Planned vs actual by hour, for the whole team.
   - One card per team manager: orders, done, at risk, not picked up, late.
5. **Analytics (below the fold)**
   - 7- and 30-day trends: completion and carry-forward rate.
   - Carry-forward reasons.
   - Cities with the most delays.
   - Zamil returns trend.
   - Links to the weekly/monthly performance view and the end-of-day report.
6. **Day-close readiness**
   - Awaiting-reason count, open follow-ups, and whether the day is closed.
   - A button to the end-of-day report.

## 6. Engineering constraints

- **One read endpoint:** reuse the EXISTING `GET /api/operations/dashboard` (operationsReadService.js) with an explicit `view=operations|executive` and `date=`.
  - Requests without `view` keep today's contract unchanged.
  - The response shape follows the Codex proposal, section 5: schemaVersion, asOf, sectionStatus, command, counters with target, actionQueue, flow, teams, trends, dayClose, executive.
  - It is built from bounded queries, reusing the facts module where possible.
  - Target < 1 s at Production scale (~11k orders).
  - The page refreshes every 60 s and on `operations-updated`, silently, with no skeleton flash.
- **No new tables expected.** If a read needs an index, measure first (EXPLAIN on Production read-only).
- **Roles:**
  - operations_manager and admin get the full view;
  - the executive view is admin-only;
  - workspace authorisation goes through securityGateway.
- **Existing tools move into tabs on the same page:** all-orders workspace, assignment panels, teams, site issues, Zamil reconcile and analytics. Nothing is removed.
- **UI:**
  - the `.reports-ui` visual system;
  - Arabic first, RTL, with English copy;
  - works on tablet and phone;
  - keyboard reachable;
  - colour is never the only signal.
- **Every number is clickable** and leads to the list behind it. No number without a list.

## 7. Owner decisions

Resolved 2026-12-01 (the owner asked for the most logical choice):
1. Appointment lateness is replaced by the 13:00 and 17:00 milestones (see section 4).
2. Forgotten = no change for 3 or more days, or scheduled before today and still open.
3. The warehouse receipt is not mandatory; use the "بلا إشارة استلام" label and revisit after two weeks.

## 8. Out of scope

- Inline actions (assign, reschedule, call).
- Customer-facing anything.
- AI ranking.
- New notification channels.
