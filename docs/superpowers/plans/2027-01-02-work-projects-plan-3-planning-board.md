# Work Projects, Plan 3 of 6: Planning board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The operations manager plans sites onto technician-manager teams and days on a board: manual drafts, a "suggest plan" that ports Tarkeeb Pro's allocation, and "approve plan" that notifies each technician manager. Approved items move or withdraw with a notification, a site with approved future work shows `planned`, and cancelling a site withdraws its plan. All behind `WORK_PROJECTS_HTTP_ENABLED`.

**Architecture:** As in Plans 1–2: a new `work_plan_items` table and `security definer` RPCs hold every rule: quantity, dates, states, warnings, site-cancel withdrawal and notifications. Notifications go through `public.create_operational_notification` in the same transaction, so the push outbox delivers them. The suggestion is a pure JS module in the Worker, ported from Tarkeeb Pro (`/home/bob/school/app/src/domain/planning.ts`, `planningAllocation.ts`, `capacity.ts`, `distance.ts`). It reads one RPC and writes drafts through another. The frontend adds the «لوحة التخطيط» tab.

**Tech Stack:** Supabase Postgres (plpgsql), Cloudflare Worker (JS, `node:test`), CRA React 18 (Jest + RTL), Playwright (Staging E2E).

**Spec:** `docs/superpowers/specs/2026-12-31-installation-projects-module-design.md`, sections §6 (`work_plan_items`, site status), §7.4, §7.5, §7.7, §8, §12.2, §12.3 and §13.5. Plans 1–2 are in `docs/superpowers/plans/2026-12-31-work-projects-plan-1-foundation.md` and `2027-01-01-work-projects-plan-2-readiness-teams-deliveries.md`; their Global Constraints still bind. The mockup is `/home/bob/rentit-projects-design/mockups-v1.html`, screen 2 («لوحة التخطيط»).

## Global Constraints

**Carried over and setup**
- The Global Constraints of Plans 1 and 2 apply unchanged: Staging only, the `work_` prefix, RLS with service_role-only grants, no `delete` grant, the RPC pattern with receipts, the error codes, reasons of 1–500 chars, Arabic RTL, Asia/Riyadh, and the commit trailer.
- No Production action of any kind. `WORK_PROJECTS_HTTP_ENABLED` stays unchanged.
- Migrations:
  - `supabase/migrations/20270103120000_work_plan_items.sql`: table, indexes, grants.
  - `supabase/migrations/20270103121000_work_plan_commands.sql`: RPCs and the replaced functions.
  - Add both to `supabase/tests/run_work_projects_checks.sh`. The checks go in a new `supabase/tests/work_projects_plan3.sql`, which runs after `work_projects_plan2.sql`.

**Project day and dates**
- "Project today" = `(now() at time zone p.timezone)::date`. Helper: `work_project_today(p_project_id) returns date`.
- New or changed drafts need `work_date` between project today and project today + 180. Otherwise `WORK_INPUT_INVALID`.

**Plan item statuses**
- Statuses and labels: `draft` «مسودة», `approved` «معتمد», `withdrawn` «مسحوب».
- Allowed moves:
  - draft → approved (approve);
  - draft → withdrawn (discard, no reason, no notice);
  - approved → withdrawn (reason 1–500, notice).
- Withdrawn is final. Any other move → `WORK_PLAN_STATUS_INVALID` (409).
- Only drafts can be edited in place: team, date, qty. An approved item changes only by **move**: a new approved item with `replaces_item_id` = old id, and the old item withdrawn with the move reason, in one transaction.

**Plannable quantity**
- Per (site, type): `unplanned = greatest(0, planned_qty − cancelled_qty − installed_qty − Σ qty of draft and approved items with work_date ≥ project today)`. Past items do not hold quantity.
- Creating or editing a draft, or moving an item, above `unplanned` (the item's own qty excluded) → `WORK_PLAN_QTY_EXCEEDED` (409).
- Approval re-checks this per (site, type); any excess fails the whole call with the same code.

**Capacity and warnings**
- Team-days of an item = `qty / effective capacity of (team, type)`. Effective capacity = team override, else the type's `default_daily_capacity` (Plan 2).
- Manager load on a date = Σ team-days of approved items of **every active project** where the same `manager_technician_id` has a team (§12.3), plus this project's drafts on the board.
- Warnings are codes, never blocks:
  - `over_capacity`: load > 1;
  - `not_ready`: the site's readiness is not `ready`;
  - `blocked`: readiness `blocked`;
  - `over_remaining`: an approved future item now exceeds what is left, after a quantity cut or an install.
- Arabic labels:
  - `over_capacity` «فوق طاقة الفريق»;
  - `not_ready` «الموقع غير جاهز»;
  - `blocked` «ينقص الموقع شرط إلزامي»;
  - `over_remaining` «الكمية أكبر من المتبقي».

**Who may plan, and what the site shows**
- Plan routes are for admin and operations manager only (§8). Every other role → `WORK_ACTOR_INVALID`. Teams see approved items in Plan 4.
- The team must be active and belong to the project. Otherwise `WORK_INPUT_INVALID`.
- Site status order: lifecycle → `installed` → `in_progress` → `planned` (an approved item with work_date ≥ project today exists) → `ready` → `new`. Label: `planned` «مخطط».

**Parts of a split site**
- Parts are derived at read, never stored. For a site, non-withdrawn items are ordered by (work_date, team_id, id). When there are 2 or more, each gets `part: {no, count}`, shown as «(no/count)».
- Reason: stored part numbers go stale after a move or withdraw (my call; spec §6 lists the columns, and §11 leaves column types open).

**Notifications** (`create_operational_notification(user_id, title, body, 'work_plan', null, 'technician')`)
- Recipient: the manager technician's `users` row, when `status = 'active'`. A manager without a login gets none, and the write still succeeds.
- Approve: one notice per manager per call.
  - Title «خطة عمل جديدة».
  - Body «<project name>: <n> مهمة من <first date> إلى <last date>».
- Withdraw of an approved item (direct, by site cancel, or the old side of a move to another team):
  - Title «سحب مهمة».
  - Body «<project>: <site name> يوم <date> — <reason>».
- Move:
  - same team: one notice, title «تعديل مهمة»;
  - other team: «سحب مهمة» to the old manager and «خطة عمل جديدة» to the new one.
- Dates in bodies are `YYYY-MM-DD`.

**History and site cancel**
- History actions, site-level: `plan_approved` (one per site per approve call, after = the items), `plan_withdrawn`, `plan_moved`. Drafts write no history.
- Site cancel and close (the Plan 1 `work_cancel_site`, which project cancel also uses) withdraw every draft and every approved item with work_date ≥ project today. The reason is «إلغاء الموقع: <reason>» and approved items get a notice (§7.4). Restore does not bring them back.
- Deactivating a team that has draft or approved items with work_date ≥ project today → `WORK_TEAM_HAS_PLAN` (409). Withdraw or move them first.

**Suggestion**
- Drafts only, `source = 'suggested'`.
- A new suggestion over a date range first withdraws the earlier `suggested` drafts in that range. Manual drafts and approved items are kept, and they count toward load and quantity.
- Range: `fromDate` (≥ project today), `days` 1–14, default 7. Work days are Saturday–Thursday; Friday is skipped by default, and `includeFriday: true` allows it.

## Review Focus

1. Two operations managers approve overlapping drafts of the same site at once. The second approval must fail `WORK_PLAN_QTY_EXCEEDED` or find the items already approved (receipt or status check). It must never produce approved quantity above what is left (Task 2).
2. A technician manager with teams in two active projects: an approved item in project A must count toward the `over_capacity` warning in project B, on the board and in the suggestion (Tasks 2 and 3).
3. A site cancelled while it has approved future items, past approved items and drafts: only the future approved items and the drafts are withdrawn. The past items stay approved for history, each affected manager gets exactly one notice, and restore brings nothing back (Task 2).
4. Moving an approved item twice quickly with the same `clientRequestId` returns the first result; with a stale `expectedVersion` it fails `WORK_REQUEST_CONFLICT`. It must never leave two approved successors (Task 2).
5. A site without coordinates, with a work window the parser cannot read, or with a capacity override of 1 must still plan: no crash, no grouping, the full day (Task 3).

---

## File Structure

**Database**
- `supabase/migrations/20270103120000_work_plan_items.sql`: table, checks, indexes, grants.
- `supabase/migrations/20270103121000_work_plan_commands.sql`: plan RPCs. It replaces `work_site_status_with`, `work_cancel_site`, `set_work_team_active`, `read_work_sites` and `read_work_site`.
- `supabase/tests/work_projects_plan3.sql` (new) and `supabase/tests/run_work_projects_checks.sh` (modify).

**Worker**
- `edge-api/src/services/workPlanSuggest.js` (new): the pure suggestion, with `edge-api/test/workPlanSuggest.test.js`.
- Modify `edge-api/src/services/workProjectsInput.js`, `workProjectsService.js`, `edge-api/src/db/supabaseAdapter.js`, `routeMatcher.js` and `routeHandlers.js`. Their tests are in `workProjectsInput.test.js` and `workProjectsService.test.js`.

**Frontend**
- Modify `frontend/src/services/workProjectsApi.js` (+ test).
- New `frontend/src/pages/workProjects/WorkPlanBoard.jsx` (+ test): the board grid, the unplanned list, drag and drop, and the toolbar.
- New `WorkPlanItemDialog.jsx` (+ test): create, edit, move and withdraw one item.
- Modify `WorkProjectShell.jsx`, `WorkSitePage.jsx`, `labels.js` and `workProjects.css`.

**E2E and docs**
- Extend `tests/staging-work-projects.spec.js`; update `API.md` and `DATABASE.md`.

---

### Task 1: Plan items table

**Files:**
- Create: `supabase/migrations/20270103120000_work_plan_items.sql`, `supabase/tests/work_projects_plan3.sql`
- Modify: `supabase/tests/run_work_projects_checks.sh`

**Interfaces:**
- Produces `work_plan_items` with these columns:
  - `id` identity pk;
  - `project_id` fk;
  - `site_id`, with composite fk `(site_id, project_id)`;
  - `team_id`, with composite fk `(team_id, project_id)` → `work_project_teams(id, project_id)`;
  - `equipment_type_id`, with composite fk `(equipment_type_id, project_id)`;
  - `work_date date not null`;
  - `qty int` check 1–10000;
  - `status text not null default 'draft'`, check in the three statuses;
  - `source text not null default 'manual'`, check `manual`/`suggested`;
  - `replaces_item_id bigint null fk work_plan_items`;
  - `version int default 1`;
  - `created_by`, `created_at`;
  - `approved_by`, `approved_at`;
  - `withdrawn_by`, `withdrawn_at`, `withdraw_reason` (1–500);
  - `updated_by`, `updated_at`.
- Table checks:
  - `approved_*` set iff the status is `approved`, or the status is `withdrawn` and `approved_at` is not null;
  - `withdrawn_*` set iff `withdrawn`;
  - `withdraw_reason` required when `withdrawn` and `approved_at is not null`.
- Partial unique index on `replaces_item_id where replaces_item_id is not null`: one successor per item.
- Indexes:
  - `(project_id, work_date) where status <> 'withdrawn'`;
  - `(team_id, work_date) where status <> 'withdrawn'`;
  - `(site_id) where status <> 'withdrawn'`.
- Grants: select, insert and update to `service_role`; RLS on; no delete.

- [ ] **Step 1: Write failing checks** in `work_projects_plan3.sql`, reusing the project, site, team and types from the earlier check files or making fresh ones in a `do` block:
  - qty 0 → check violation;
  - status `done` → check violation;
  - `withdrawn` without `withdrawn_at` → check violation;
  - approved → withdrawn without a reason → check violation;
  - a team from another project → FK violation;
  - two successors of the same item → unique violation;
  - delete as service_role → permission denied;
  - RLS is true.
- [ ] **Step 2: Add both migrations and the checks file to the runner.** Run `sh supabase/tests/run_work_projects_checks.sh`. Expected: FAIL (relation `work_plan_items` does not exist).
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run** the runner. Expected: exit 0.
- [ ] **Step 5: Commit** `feat(work-projects): plan items table`.

### Task 2: Plan RPCs, site status, cancel and team guard

**Files:**
- Create: `supabase/migrations/20270103121000_work_plan_commands.sql`
- Modify: `supabase/tests/work_projects_plan3.sql`

**Interfaces:**
- Consumes these Plan 1–2 helpers:
  - `work_actor_is_manager`, `work_receipt`, `work_lock_site`, `work_site_readiness_json`, `work_line_installed_qty`, `work_team_json`;
  - the effective-capacity rule;
  - `create_operational_notification`.
- Produces helpers (internal; grant nothing to API roles):
  - `work_project_today(p_project_id) returns date`;
  - `work_plan_unplanned_qty(p_site_id, p_equipment_type_id, p_exclude_item_id bigint) returns int`;
  - `work_manager_load(p_manager_technician_id, p_work_date, p_project_id) returns numeric`: approved items of all active projects, plus drafts of `p_project_id`;
  - `work_plan_item_json(p_item_id) returns jsonb`. Shape: `{id, siteId, siteCode, siteName, teamId, managerName, code, labelAr, workDate, qty, status, source, version, part|null, warnings[], replacesItemId, withdrawReason}`;
  - `work_plan_notify(p_team_id, p_title, p_body)`: looks up the manager user and does nothing when there is none;
  - `work_plan_withdraw(p_item_id, p_actor, p_reason, p_notify boolean)`.
- Produces commands. Every one takes `p_actor_user_id` first and `p_request_id` last, is for managers only, and writes a receipt.
  - `create_work_plan_item(…, p_project_id, p_item jsonb, …) → {item}`.
    - `p_item` keys: `siteId, teamId, equipmentTypeCode, workDate, qty`.
    - It locks the site, checks that the site is open and the project active, and checks `unplanned`.
  - `create_work_plan_drafts(…, p_project_id, p_from date, p_to date, p_items jsonb, …) → {items, withdrawnCount}`.
    - It withdraws the earlier `suggested` drafts in `[p_from, p_to]`, then inserts up to 500 items with `source='suggested'` and the same checks.
    - Sites are locked in id order, so there are no deadlocks.
  - `update_work_plan_item(…, p_item_id, p_expected_version, p_changes jsonb, …) → {item}`. Drafts only (else `WORK_PLAN_STATUS_INVALID`). Keys: `teamId, workDate, qty`.
  - `approve_work_plan(…, p_project_id, p_item_ids bigint[] | null, p_from date | null, p_to date | null, …) → {items, warnings:{<itemId>: [codes]}, notified: n}`.
    - Null ids means every draft of the project in the range.
    - It locks the items `for update` in id order and skips none. A non-draft id → `WORK_PLAN_STATUS_INVALID`.
    - It re-checks quantity, then writes one `plan_approved` event per site and one notice per manager.
  - `move_work_plan_item(…, p_item_id, p_expected_version, p_changes jsonb, p_reason, …) → {item, withdrawn}`. Approved items only. It writes the `plan_moved` event and the notices per Global Constraints.
  - `withdraw_work_plan_item(…, p_item_id, p_expected_version, p_reason text | null, …) → {item}`.
    - A draft needs no reason.
    - An approved item needs a reason, writes `plan_withdrawn` and sends a notice.
  - `read_work_plan(p_actor_user_id, p_project_id, p_from date, p_days int) → {…}`. Shape:
    - `{today, days:[date], teams:[{id, managerName, active, capacities, days:{<date>:{load, otherProjectsLoad, items:[item]}}}], unplanned:[{siteId, siteCode, siteName, areaId, areaName, latitude, longitude, workWindow, readiness:{ready, blocked, missing, override:boolean}, lines:[{code, labelAr, unplanned}]}], counts:{draft, approved}}`.
    - `p_days` is 1–14; `unplanned` lists open sites with some `unplanned > 0`, ordered ready first, then by area and site code.
  - `read_work_plan_inputs(p_actor_user_id, p_project_id, p_from date, p_days int) → {…}`. Shape:
    - `{today, targetDate, sites:[{id, areaId, latitude, longitude, workWindow, ready, blocked, lines:[{code, unplanned}]}], teams:[{id, managerTechnicianId, capacities:{<code>: n}, load:{<date>: n}}]}`.
    - `load` is `work_manager_load` of existing items.
    - Only open sites with `blocked = false` and some `unplanned > 0`, and only active teams.
- Replaces these functions:
  - `work_site_status_with`: adds `planned`.
  - `work_cancel_site`: adds the withdrawal with notices.
  - `set_work_team_active`: raises `WORK_TEAM_HAS_PLAN` on deactivate.
  - `read_work_sites` and `read_work_site`: add `plan:{approvedFuture:n, nextDate}` per site, and `planItems` (non-withdrawn, newest first) on the site read.
  - Re-run the revoke/grant `do` block for every name, as Plan 2 did.

- [ ] **Step 1: Add failing checks:**
  - **Creating drafts:**
    - A draft of 4 split on a site with 12 works, and the site stays `new`/`ready`.
    - A second draft of 9 → `WORK_PLAN_QTY_EXCEEDED`.
    - A draft dated yesterday → `WORK_INPUT_INVALID`.
    - An inactive team → `WORK_INPUT_INVALID`.
    - A technician caller → `WORK_ACTOR_INVALID`.
  - **Approving:**
    - Approve → status `approved`, site status `planned`, one `plan_approved` event, and one notification row for the manager user (`kind='work_plan'`).
    - The same request id again → the same result and no second notification.
    - Approving an approved id → `WORK_PLAN_STATUS_INVALID`.
  - **Capacity across projects:** the same manager in a second active project with an approved 4 split on the same day gives load 2 → warning `over_capacity` on the board item.
  - **Moving:**
    - Move to another team → the old item is withdrawn with the reason, the new one is approved with `replaces_item_id`, and each manager gets one notice.
    - A stale version → `WORK_REQUEST_CONFLICT`.
  - **Editing:**
    - Editing a draft works; editing an approved item → `WORK_PLAN_STATUS_INVALID`.
    - A draft discarded without a reason works; an approved item withdrawn without a reason → `WORK_INPUT_INVALID`.
  - **Suggested drafts:** `create_work_plan_drafts` twice over the same range leaves only the second set of suggested drafts, and the manual drafts stay.
  - **Parts:** three items on one site → `part` 1/3, 2/3, 3/3 in date order.
  - **Site cancel:**
    - Cancelling the site withdraws the future approved items and the drafts and keeps a past approved item. To make the past item, insert it as service_role with a past date, bypassing the command.
    - The cancel sends one notice per manager.
    - Restore leaves them withdrawn.
  - **Team guard:** deactivating a team with a future draft → `WORK_TEAM_HAS_PLAN`.
  - **Over remaining:** lowering the site line below the approved future qty → `over_remaining` on that item in `read_work_plan`.
  - **Reads:** `read_work_plan_inputs` omits a blocked site and includes a `not_checked` one with `ready=false`.
- [ ] **Step 2: Run** the runner. Expected: FAIL.
- [ ] **Step 3: Implement** the functions and grants.
- [ ] **Step 4: Run** the runner. Expected: exit 0.
- [ ] **Step 5: Commit** `feat(work-projects): plan RPCs, planned status and site-cancel withdrawal`.

### Task 3: Suggestion module

**Files:**
- Create: `edge-api/src/services/workPlanSuggest.js`, `edge-api/test/workPlanSuggest.test.js`

**Interfaces:**
- Consumes the `read_work_plan_inputs` shape from Task 2.
- Produces these exports:
  - `haversineKm(a, b)`;
  - `parseWorkWindow(text) → {fraction}`. It reads `HH:MM–HH:MM`, `HH:MM-HH:MM` or Arabic-Indic digits, and returns fraction = minutes / 600 capped at 1. Unreadable text or an empty value gives `{fraction: 1}`;
  - `planDays(fromDate, days, includeFriday) → [date]`;
  - `suggestWorkPlan(input, { fromDate, days, includeFriday }) → { items:[{siteId, teamId, equipmentTypeCode, workDate, qty}], unplacedSiteIds:[], forecast:{remainingTeamDays, workDaysToTarget, onTrack} }`.
- The algorithm is ported from `planning.ts`: it scores with ready before not ready, then proximity, and uses `fitWorkload` generalised to N types. Write the body from this:

```
for each date in planDays:
  for each team (ordered by id):
    budget = 1 − team.load[date]            (skip when ≤ 0)
    anchor = null
    loop:
      candidates = sites with some unplanned qty that this team can do (capacity > 0 for that type)
      order: ready first; then, if anchor, distance to anchor (unknown coords last);
             else by areaId, then site id
      if anchor: drop candidates farther than 10 km (group nearby sites, §7.5)
      pick first; none → break
      siteBudget = min(budget, parseWorkWindow(site.workWindow).fraction)
      for each line of the site (in line order): qty = min(line.unplanned, floor(capacity × siteBudget + 1e-9));
        if qty > 0: push item, line.unplanned −= qty, siteBudget −= qty / capacity, budget −= qty / capacity
      nothing placed → mark site skipped for this team-day and continue
      anchor = anchor ?? site
      budget ≤ 1e-9 → break
forecast.remainingTeamDays = Σ over sites/lines left of unplanned / mean effective capacity of that type
```

- [ ] **Step 1: Write failing tests:**
  - **Basics:**
    - One ready site with 12 split, one team at 4/day, 7 days from a Saturday → 3 items of 4 on Sat, Sun and Mon.
    - Friday is skipped, and included with `includeFriday`.
    - A team with `load 0.5` on day 1 gets 2 split that day.
  - **Readiness:** a not-ready site is planned after the ready ones. A blocked site never appears (the input already omits it, so assert the module does not add sites).
  - **Grouping:** of two small sites, the one 3 km from the day's first site is chosen before one 40 km away on the same team-day; a site without coordinates comes after the located ones.
  - **Big sites and capacity:** a 35-split site with two teams is split across both teams on the same day (4 + 4).
  - **Work window:** `14:00–20:00` (360 min) caps a day at floor(4 × 0.6) = 2 split; `'بعد الظهر'` → the full day.
  - **Mixed types:** a split-and-window site on one team-day uses the fraction left: 2 split (0.5) then floor(7 × 0.5) = 3 window.
  - **Forecast:** `onTrack` is false when the remaining team-days are more than the teams × work days to the target.
  - **Edge cases:** an empty input → no items; a capacity of 1 still places 1 unit.
- [ ] **Step 2: Run** `npm --prefix edge-api test -- --test-name-pattern="work plan suggest"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(work-projects): plan suggestion ported from Tarkeeb Pro`.

### Task 4: Worker routes

**Files:**
- Modify: `edge-api/src/services/workProjectsInput.js`, `workProjectsService.js`, `edge-api/src/db/supabaseAdapter.js`, `routeMatcher.js`, `routeHandlers.js`, `edge-api/test/workProjectsInput.test.js`, `edge-api/test/workProjectsService.test.js`

**Interfaces:**
- Consumes the Task 2 RPCs and the Task 3 `suggestWorkPlan`.
- Produces these routes (admin and operations manager only; ids `^[1-9]\d{0,17}$`):
  - **Board reads:**
    - `workPlanRead` GET `/api/work-projects/:projectId/plan?from=YYYY-MM-DD&days=n`. `from` defaults to the project today, `days` to 7.
  - **Item writes:**
    - `workPlanItemCreate` POST `/api/work-projects/:projectId/plan/items`. Body: `{siteId, teamId, equipmentTypeCode, workDate, qty, clientRequestId}`.
    - `workPlanItemUpdate` PATCH `/api/work-plan-items/:itemId`. Body: `{expectedVersion, changes:{teamId?, workDate?, qty?}, clientRequestId}`.
    - `workPlanItemMove` POST `/api/work-plan-items/:itemId/move`. Body: `{expectedVersion, changes, reason, clientRequestId}`.
    - `workPlanItemWithdraw` POST `/api/work-plan-items/:itemId/withdraw`. Body: `{expectedVersion, reason?, clientRequestId}`.
  - **Whole-plan commands:**
    - `workPlanSuggest` POST `/api/work-projects/:projectId/plan/suggest`. Body: `{fromDate, days?, includeFriday?, clientRequestId}`. The service reads the inputs, runs `suggestWorkPlan` and calls `create_work_plan_drafts` with the same request id. It returns `{items, withdrawnCount, unplacedSiteIds, forecast}`. `forecast` is not stored; a replay returns the stored receipt without it.
    - `workPlanApprove` POST `/api/work-projects/:projectId/plan/approve`. Body: `{itemIds?, from?, to?, clientRequestId}`. It takes 1–500 ids, or a range of at most 31 days.
- Status mapping adds `WORK_PLAN_QTY_EXCEEDED` 409, `WORK_PLAN_STATUS_INVALID` 409 and `WORK_TEAM_HAS_PLAN` 409.
- Produces these normalizers, with exported `PLAN_STATUSES` and `PLAN_WARNINGS`:
  - `normalizePlanItemBody`;
  - `normalizePlanChanges`: at least one key, no unknown keys;
  - `normalizePlanSuggestBody`;
  - `normalizePlanApproveBody`;
  - `normalizePlanQuery`.
- Arabic-Indic digits are accepted in numbers.

- [ ] **Step 1: Write failing tests:**
  - **Routing and roles:** every path matches; a technician role → 403 on every plan route.
  - **Board query:** `days=15` → 400; `from=2027-02-30` → 400.
  - **Body checks:**
    - `qty: '٤'` → 4; `qty: 0` → 400.
    - Changes `{}` → 400; an unknown change key `status` → 400.
    - Move without a reason → 400.
    - Approve with both `itemIds` and a range → 400; 501 ids → 400.
  - **Suggest:** the service calls the inputs store, then the drafts store with the module's items and the same `clientRequestId`, and returns the forecast.
  - **Error mapping:** the store error `WORK_PLAN_QTY_EXCEEDED` → 409 with that code, and `WORK_TEAM_HAS_PLAN` → 409.
- [ ] **Step 2: Run** `npm --prefix edge-api test -- --test-name-pattern="work projects|work plan"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full checks. Expected: pass, except the two known ZATCA BR-KSA-98 date failures in the full run (note them in the report).
  - `npm --prefix edge-api test`
  - `npm --prefix edge-api run lint`
  - `npm --prefix edge-api run staging:gate`
  - `npm --prefix edge-api run staging:dry-run`
- [ ] **Step 5: Commit** `feat(work-projects): planning routes`.

### Task 5: Planning board UI

**Files:**
- Create: `frontend/src/pages/workProjects/WorkPlanBoard.jsx` and `WorkPlanItemDialog.jsx` (+ tests)
- Modify: `frontend/src/services/workProjectsApi.js` (+ test), `WorkProjectShell.jsx` (+ test), `WorkSitePage.jsx` (+ test), `labels.js`, `workProjects.css`

**Interfaces:**
- `workProjectsApi.js` methods:
  - `readPlan(projectId, from, days)`;
  - `createPlanItem(projectId, body, options)`;
  - `updatePlanItem(itemId, body, options)`;
  - `movePlanItem(itemId, body, options)`;
  - `withdrawPlanItem(itemId, body, options)`;
  - `suggestPlan(projectId, body, options)`;
  - `approvePlan(projectId, body, options)`.
- Labels and messages in `workProjectsApi.js`:
  - `PLAN_STATUS_LABELS`, `PLAN_WARNING_LABELS`, and `SITE_STATUS_LABELS.planned = 'مخطط'`;
  - `WORK_PLAN_QTY_EXCEEDED` «الكمية أكبر من المتبقي للتخطيط في هذا الموقع.»;
  - `WORK_PLAN_STATUS_INVALID` «لا يمكن تنفيذ هذا على المهمة بحالتها الحالية.»;
  - `WORK_TEAM_HAS_PLAN` «للفريق مهام قادمة؛ اسحبها أو انقلها أولاً.».
- `<WorkPlanBoard project equipmentTypes />`, route `plan`; the shell makes «لوحة التخطيط» a link and the default tab.
  - **Header:** the mockup's intro line. Buttons «اقترح خطة الأيام القادمة» and «اعتماد الخطة (n مسودة)» (disabled at 0), the muted note «لا يغيّر النظام خطة معتمدة دون موافقتك», and a date pager (previous and next 7 days, «اليوم»).
  - **Unplanned list** «مواقع لم تُخطط بعد (n)»: one card per site with its name, unplanned qty per type and readiness colour. Green is ready, yellow is missing something or not checked, red is blocked. An override shows as green with «تجاوز».
  - **Grid:** teams as rows («<managerName> · سبليت 4/يوم …»), days as columns. Each cell shows its items: the site name, «(no/count)» when split, qty and type. Drafts have a dashed border, approved items a solid one. Warning chips use the labels above, and the load shows as «75%», with red over 100%.
  - **Drag and drop:** dragging a site card onto a cell opens `WorkPlanItemDialog` in create mode, prefilled with the team, the date and, per type, `min(unplanned, floor(capacity × (1 − load)))`. Dragging a draft onto another cell calls `updatePlanItem`. Dragging an approved item opens the dialog in move mode, which asks for a reason.
  - **Keyboard and phone path:** each site card and item has a «تخطيط…» / «تعديل…» button that opens the same dialog with team and date selects.
  - **Suggest:** asks for nothing and uses the visible range. It shows «أضيفت n مسودة» and, when `forecast.onTrack` is false, «الخطة الحالية لا تكفي لإنهاء المشروع قبل <targetDate>». Then it reloads.
  - **Approve:** a confirm dialog lists the warnings per item and asks «اعتماد n مهمة وإشعار مدراء الفنيين؟». On success it shows «اعتُمدت n مهمة، وأُشعر m مدير». A 409 shows the Arabic message and reloads.
- `<WorkPlanItemDialog mode="create|edit|move|withdraw" … />`:
  - one qty field per type (create), or one qty (edit/move), with Arabic-Indic digits accepted;
  - withdrawing an approved item uses `ReasonDialog`; discarding a draft asks «حذف المسودة؟».
- `WorkSitePage.jsx` adds a «الخطة» section listing `planItems`: date, team, qty, type, status and part.

- [ ] **Step 1: Write failing tests:**
  - **Board rendering:**
    - Two teams by five days render the names and day headers in Arabic date format.
    - A draft has the class `work-plan-item--draft`.
    - A load of 1.25 shows «125%» in the over style.
    - The `over_capacity` chip shows «فوق طاقة الفريق».
  - **Drag and drop:**
    - A drop on team 2 on 2027-01-05 opens the dialog with qty 4 for split. Confirming calls `createPlanItem(projectId, {siteId, teamId: 2, equipmentTypeCode: 'split', workDate: '2027-01-05', qty: 4, …})`.
    - Dropping an approved item opens move mode, and confirming without a reason is refused.
  - **Toolbar:**
    - Approve is disabled with 0 drafts; approving sends the range of the visible days and shows the notified count.
    - Suggest shows the off-track message.
  - **Other views:** the «لوحة التخطيط» nav entry is a link; the site page lists plan items with «(2/3)».
  - **API client:** a table test checks each path and body exactly.
- [ ] **Step 2: Run** `npm --prefix frontend run test:ci -- workProjects`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use native HTML5 drag events (`draggable`, `onDragStart`, `onDragOver`, `onDrop`) with a `dataTransfer` payload `{kind: 'site'|'item', id}`, and add no new dependency.
- [ ] **Step 4: Run** the full checks. Expected: all pass. Delete `frontend/public/pdf/*` build output if the build creates it, and never commit it.
  - `npm --prefix frontend run test:ci`
  - `npm --prefix frontend run worker:test`
  - `npm --prefix frontend run lint`
  - `npm --prefix frontend run build`
  - `npm --prefix frontend run staging:gate`
  - `npm --prefix frontend run staging:build:verify`
- [ ] **Step 5: Commit** `feat(work-projects): planning board`.

### Task 6: Docs and Staging E2E

**Files:**
- Modify: `API.md`, `DATABASE.md`, `tests/staging-work-projects.spec.js`

**Interfaces:**
- Consumes everything above, plus the E2E helpers `signInAs`, `api` and ROLES.

- [ ] **Step 1: Document:**
  - in `API.md`, the plan routes, the new codes, the warnings and the notification rule;
  - in `DATABASE.md`, `work_plan_items`, the `planned` status, the site-cancel withdrawal and `WORK_TEAM_HAS_PLAN`.
- [ ] **Step 2: Extend the E2E spec.** It runs in the same serial describe, after the teams test and before cancel.
  - **Browser, as the operations manager:**
    - Open «لوحة التخطيط» and plan the test site for the E2E team tomorrow with «تخطيط…».
    - See the dashed draft, approve it and see «اعتُمدت 1 مهمة».
    - See the site status «مخطط» on the sites page.
  - **API, as `technicianManager`:** `/api/notifications` contains a «خطة عمل جديدة» entry naming the project.
  - **API, as the operations manager:**
    - Move the item to the day after, and its old id reads `withdrawn`.
    - Deactivating the team → 409 `WORK_TEAM_HAS_PLAN`.
    - Withdraw the item with a reason, then suggest over 3 days → 200 with `items` as an array.
  - **Skips and cleanup:** when no team exists (Plan 2 skip), skip with a `[E2E] SKIP` log line. Cleanup stays the project cancel, which now also withdraws the plan.
- [ ] **Step 3: Run** `npx playwright test tests/staging-work-projects.spec.js --list`. Expected: the new tests are listed, with no syntax error. The real run happens inside the Staging Release Gate after merge.
- [ ] **Step 4: Commit** `docs(work-projects): planning board; extend Staging E2E`.
