# Additional Works — Handoff to Codex (review + finish)

> Read `AGENTS.md` first and follow it exactly. Then read
> `docs/superpowers/plans/2026-11-11-additional-works-accounting-plan.md` (the plan, in Arabic).
> This handoff tells you what is done, how to verify it, what to review critically, and what is left.

## Your two jobs

1. **Review** everything listed under "Done" logically (business rules), as engineering (data model,
   transactions, security boundaries), and as code (correctness, edge cases, tests). Treat it as someone
   else's work: verify claims by running the checks, do not trust this document. Report findings ranked by
   severity with file:line and a concrete failure scenario. Fix real defects with tests; for judgment calls,
   list them for the owner instead of silently changing behaviour.
2. **Finish** the remaining tasks (Tasks 5–8 below). Task 9 (Staging/Production rollout) needs explicit
   owner approval for each remote action.

## Hard constraints (from AGENTS.md and the owner)

- Never touch Production (`ebpdlfweiojtqwrragzc`). Do not apply migrations, deploy, or change secrets on
  Staging (`vujcasxqmzltfmstijwu`) without asking the owner first.
- The worktree contains many unrelated uncommitted changes. Do not revert, reformat, or commit them.
  Do not commit at all unless the owner asks.
- Never read `.env` files wholesale or print secrets.
- Keep `ADDITIONAL_WORKS_HTTP_ENABLED` and `ADDITIONAL_WORKS_WRITES_ENABLED` `"false"` in `edge-api/wrangler.toml`.
- Local DB checks must run inside a rolled-back transaction (use the runner below).

## Owner decisions (fixed — do not re-open without asking)

| ID | Decision |
|---|---|
| D1 | New workspace role `accountant`. An account cannot hold both `accountant` and `technician`. |
| D2 | Three prices per line: **reference** (catalog, owned by the accountant), **proposed** (technician; may override with a mandatory reason, or add a custom line not in the catalog), **approved** (accountant; mandatory reason when it differs). The accountant never changes quantities or the work itself — they return the request for correction. No request-level discount. |
| D3 | All prices **exclude VAT**. VAT 15% is added on the subtotal; the rate is snapshotted per request. |
| D5 | Technician records `collectedAmount` (incl. VAT) at submission; accounting compares it to the approved total. Full settlement is a later phase. |
| D7 | Technician gets a **provisional receipt** ("غير معتمد") right after submission; the **final certificate** is issued only after approval, from approved data, with the sequential `AW-YYYY-NNNNNN` number. |
| D6 | **Open:** the 15 catalog items and prices from the Android app (`/home/bob/WorkOrdersAndroidApp/app/src/main/java/com/zamil/workorders/AdditionalInstallServiceFactory.java`) are not confirmed. Do not seed them; the accountant can enter the catalog from the UI. |

## Done (needs your review)

### Accountant role and workspace shell
- `supabase/migrations/20261111120000_accountant_workspace_role.sql` — redefines `update_managed_user_profile` with `accountant` and the accountant/technician exclusion.
- Worker: `edge-api/src/constants/userRoles.js`, `edge-api/src/services/applicationService.js` (`isAllowedManagedRole`, `hasConflictingManagedRoles`, `getWorkspacePathForRole`, `resolveRequestedWorkspaceRole`).
- Frontend: `frontend/src/utils/workspaceRoles.js` (incl. `toggleManagedRole`), `frontend/src/context/AuthContext.jsx`, `frontend/src/services/api.js`, `frontend/src/App.js`, `frontend/src/components/Navbar.jsx`, `frontend/src/components/WorkspaceSidebar.jsx`, `frontend/src/utils/workspaceNavigation.js`, `frontend/src/pages/ProgramControlWorkspace.jsx`, `frontend/src/data/workspaceGuides.js`, `frontend/public/service-worker.js`.
- `frontend/src/pages/AccountantWorkspace.jsx` — **placeholder only**: status tabs with a "not enabled yet" message; no data calls.

### Database
- `supabase/migrations/20261111130000_additional_works_foundation.sql` — tables, constraints, RLS, guards, deferred total checks, privileges.
- `supabase/migrations/20261111140000_additional_works_commands.sql` — submit / resubmit / decide / void / attach file / catalog read+save / scoped reads. Error codes are listed at the top of the file.
- Behavioural checks: `supabase/tests/additional_works_foundation.sql`, `supabase/tests/additional_works_commands.sql`.

### Worker
- `edge-api/src/services/additionalWorksService.js` — contract normalization, auth, flags, error mapping, R2 photo upload/view.
- `edge-api/src/db/supabaseAdapter.js` — `additionalWorks` boundary.
- `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js` — 12 routes (see `API.md`, section "Additional works and accounting approval").
- Tests: `edge-api/test/additionalWorksService.test.js`, `additionalWorksAdapterContract.test.js`, `additionalWorksFoundationMigration.test.js`, `additionalWorksCommandsMigration.test.js`, `accountantWorkspaceRoleMigration.test.js`; one case added to `securityHardening.test.js`.
- Docs updated: `API.md`, `DATABASE.md`, the plan.

## How to verify (run all before and after your changes)

```bash
# Local DB behaviour (applies both migrations inside a rolled-back transaction; local container only)
sh supabase/tests/run_additional_works_checks.sh supabase/tests/additional_works_foundation.sql
sh supabase/tests/run_additional_works_checks.sh supabase/tests/additional_works_commands.sql

# Worker
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run      # bundles the Worker; catches wiring/import errors

# Frontend
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
```

Baseline when handed off: both SQL check files pass, Worker 1528/1528, frontend 649/649, lint clean, gates pass.

Note: the local DB (`supabase_db_rentit`) only has migrations up to `20260809…` and lacks the hosted
default `SELECT` grants for `service_role` on `users`, `user_workspace_roles`, `technicians`; the command
checks grant them inside the rolled-back transaction. Existing service-role RPCs already read these tables,
so hosted Supabase is expected to have them — this must be confirmed on Staging.

## Review checklist — points the author is least sure about

Please give each an explicit verdict (OK / defect / owner decision):

1. **Line-insert guard heuristic** (`guard_additional_work_request_line`, foundation migration): inserts into a
   `submitted` request are allowed only when `parent.created_at = now()` (same transaction). Is this sound,
   or should creation use a different, explicit mechanism? Not testable in one transaction.
2. **Attaching a photo does not bump `version`** (the request guard forbids same-status updates). An accountant
   could approve without seeing a photo added seconds earlier. Should attach bump the version (needs a guard
   change) or should approval carry the expected file count?
3. **`requires_photo` is satisfied by any photo on the request**, not per line.
4. **Order eligibility** is `in_transit` or `completed` only (`submit_additional_work_request`). Confirm against
   real order statuses in `edge-api/src/services/ordersService.js`.
5. **Technician scope** = own technician record + direct members when the actor is a top-level manager
   (`team_role='manager' and manager_technician_id is null`). Compare with `canManageTechnicianTeam` in the
   frontend and closure authorization in the Worker (`authorizeClosureActor`).
6. **Resubmit re-prices against the current catalog** while keeping the original VAT rate. Intended, but confirm.
7. **Audit:** history is in `additional_work_request_events` / `additional_work_catalog_events` only, not in
   the central `audit_logs`. AGENTS.md requires audit logging — decide whether a central entry is needed.
8. **Indexes/perf:** the unfiltered accounting list sorts by `(submitted_at desc, id desc)` without a status
   filter, which `additional_work_requests_queue_idx (status, …)` cannot serve; per-row correlated subqueries
   compute `line_count`/flags. Fine at 100 rows/page, but check with `EXPLAIN` and advisors on Staging.
9. **Request numbers:** `AW-<Riyadh year>-<global sequence>`; the sequence is not reset yearly. Acceptable?
10. **`viewFile`** loads the full request detail (lines + events) just to find one file.
11. **VAT rate** can only be changed by manual SQL on `additional_work_catalog_state` (no RPC/UI).
12. **`update_managed_user_profile` replacement:** confirm no later migration in Staging redefines it with a
    different body (migration ordering vs. Staging history).
13. **Money validation in JS** uses `/^\d{1,10}(\.\d{1,2})?$/` on `String(number)`; check float edge cases.
14. Anything in the contract that lets the client influence a price, total, snapshot, or scope.

## Remaining work

### Task 5 — Documents (Worker)
- Final certificate PDF for `approved` requests only, built from stored approved rows (bilingual, number,
  approval date and approver, VAT breakdown, collected amount). Reference layout:
  `/home/bob/WorkOrdersAndroidApp/app/src/main/java/com/zamil/workorders/AdditionalWorksWarrantyPdfExporter.java`.
  Check which PDF tooling already exists in the repo (e.g. `frontend/src/utils/downloadTextPdf.js`,
  `frontend/public/pdf/`) before adding a library; verify Workers compatibility via Context7.
- Provisional receipt (D7), clearly marked "غير معتمد / Not approved", from proposed totals and collected amount.
- XLSX export of the accounting queue (`xlsx` is already a Worker dependency); route under
  `/api/accounting/additional-works/export` with the same filters; add it to the `excel` rate-limit policy in
  `edge-api/src/modules/securityGateway.js`.

### Task 6 — Frontend
- `frontend/src/repositories/additionalWorksRepository.js` (or the existing services pattern) for all routes.
- Technician / technician manager: "أعمال إضافية" action on `/technician/orders/:id`; form with catalog items
  (reference price prefilled, quantity, price override + mandatory reason, "بند غير مدرج" custom line),
  collected amount, note, live preview of subtotal + 15% VAT labelled as an estimate; convert Arabic-Indic
  digits explicitly before sending numbers; one `Idempotency-Key` per opened form, reused on retry; photo
  upload with `kind`; list page `/technician/additional-works` with status, return reason, and resubmit.
- Accountant: replace the placeholder in `AccountantWorkspace.jsx` with the real queue (status tabs,
  filters, keyset pagination), a review drawer (three prices per line coloured: green = catalog,
  orange = override with reason, red = custom or below reference; photos; events; approve with per-line
  approved price + reason; return/reject with reason; 409 reloads instead of overwriting), and a
  "قائمة الأسعار" tab using `expectedCatalogVersion`.
- Admin: decide whether `/admin` gets the accounting tab (the plan says admin may decide and void).
- Map every `ADDITIONAL_WORK_*` code to an Arabic/English message.
- Update `frontend/src/data/workspaceGuides.js` and its tests.

### Task 7 — Android (later; owner decides timing)
- Stop local price editing; read the catalog and submit through the same API. Until then, Android
  certificates are not accounting-approved — document this.

### Task 8 — Tests
- Frontend unit tests for the form, queue, decision dialog, and role visibility.
- Playwright E2E: technician submits → accountant returns → technician corrects → accountant approves with a
  price change → certificate download.
- Two-session concurrency checks (two decisions, two submissions on one order) — on Staging after approval.

### Task 9 — Rollout (owner approval required for each remote step)
- Apply the three migrations to Staging, verify migration parity, run Supabase security and performance
  advisors, confirm `service_role` grants, enable the flags on Staging only, smoke with technician /
  manager / accountant / admin accounts, then report. Production only with explicit approval and a verified backup.

## Deliverable back to the owner

A short report (Arabic is preferred by the owner) with: review verdicts for the checklist, defects fixed (with
tests), open owner decisions, what was completed, verification output, and remaining operational risks.
