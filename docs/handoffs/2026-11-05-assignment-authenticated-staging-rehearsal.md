# Authenticated Staging rehearsal and claim contention correction — 2026-11-05

Scope: synthetic-only Staging UI and automatic assignment verification. No Production deployment, migration, data repair, backup/export, seed or setting change; no commit or push. No schema migration or frontend change was introduced in this phase. The eight reviewed SQL migrations remain unchanged.

## Real UI and access evidence

Frontend `9ab5ab44-d84a-42ef-bb64-8480aa14b420`, API UI-window version `b49ee0ad-5413-453d-a221-d8a15f236fd3`, same isolated candidate source as the preceding closed release, with application-only availability temporarily enabled. Assignment HTTP/writes and SQL assignment eligibility stayed closed during UI checks.

Two temporary Auth accounts, manager/member operational profiles and six synthetic orders exercised normal browser sign-in against the actual deployed API. No request interception or response mocks were used. All eight role/language/viewport scenarios passed: **588 checks**, Arabic/English, manager/member, desktop/Pixel 7 viewport emulation. Checks include distinct overview/today/tomorrow/week titles and dates; exact SO-ID presence/absence per range; real request date parameters; board visibility; reload/back/forward; order opening/back; guide placement/open/close; completed-order search; overflow and page exceptions. One Arabic Android-viewport screenshot was inspected visually. This is not a physical-device test; actual Android push receipt was not repeated.

Six additional negative/positive access checks passed: anonymous orders API denial; both roles denied administrative policy reads; both roles allowed their own orders; member denied a direct manager-only order link. Anonymous denial is 403 under the current API contract, not the initial test harness assumption of 401.

UI fixture cleanup removed the six orders, team/workspace edges, Auth accounts/sessions and temporary credential file. Only inactive non-login operational user anchors needed by immutable audit evidence remain. The SQL settings/guard/identity baseline was preserved.

Evidence: `.superpowers/release-ui-smoke-2026-11-05/`.

## Concurrency failure, correction and limits

Three separately owned 501-order fixtures were tested through the real authenticated VPS automation endpoint from a temporary isolated directory on the already-authorized VPS. Ten concurrent clients shared an expiring signed ownership manifest; the Staging token travelled through SSH stdin into process memory and was not written on the server. No service was restarted or reconfigured on the VPS. Temporary directories were removed after each invocation.

| Rehearsal | API version | Received HTTP statuses | Outcome |
| --- | --- | --- | --- |
| Initial candidate | `bf5b2b61-2c53-4ff2-b226-b3f18f99ae46` | 22 × 200, 7 × 503 | Failed availability check; authoritative SQL reconciled both pages and all effects |
| Claim classification correction | `5e14a299-e500-4c67-b2b1-95e3d8b65846` | 26 × 200, 1 × 503 | Still failed; one isolated 503 remained unexplained |
| Correction plus bounded diagnostic telemetry | `f437255e-5f79-4e30-910d-13f2d90e4c61` | 29 × 200, no 503 | Ten clients completed/deferred/skipped as expected; SQL reconciliation passed |

A controlled lock on the real Staging coordinator row caused the claim RPC to return PostgreSQL `55P03` after its configured lock wait; the measured HTTP round trip was 4308 ms. The held-lock experiment changed no rows. Before correction, a regression test reproduced HTTP 503 for this claim error. The corrected Worker returns the existing HTTP-200 `RUN_BUSY` skip only for `55P03` during the claim phase, before a lease has been returned. The failed claim RPC transaction has rolled back. No planning, dispatch or lease release is attempted for that case.

Unknown claim errors and errors after claiming still take the unavailable/reconciliation path. Additional tests prove those errors are not hidden as harmless busy claims. Internal telemetry now records only `assignment_automation_failed`, a fixed phase and an allowlisted database/protocol code, with `UNKNOWN` for other codes. No raw error messages, credentials, order payloads or caller-provided text are logged; logger failure does not change recovery. This telemetry does not change scheduling decisions.

**Residual uncertainty:** the single 503 in the second rehearsal was not captured with a backend error code before this telemetry existed. Its cause is not established. It did not recur in the latest bounded run; that does not prove every infrastructure failure has been eliminated. The first two runs remain failed evidence and were not overwritten. No Production-readiness or arbitrary-scale claim is made.

## Database and Queue assertions

Every rehearsal reconciled exactly one run and two committed pages scanning **500 + 1** orders, a continuous cursor and the precise owned candidate/decision/assignment sets. Each assigned order had exactly one assignment audit, notification and push outbox link. The live capacity snapshot agreed with authoritative orders: **251 and 250 orders/devices** across the two synthetic managers, each with a hard cap of 251. The historical shadow capacity ledger remained unused (zero rows), as designed. These synthetic caps test mechanics; they do not activate or substitute the owner's real city/manager limits.

Queue delivery was paused only during the fixture/fence phase. After SQL eligibility was disabled and all leases ended, normal Staging consumption resumed. All outboxes must reach `no_recipients`, and both Queue backlog and owned pending effects must reach zero before cleanup. No queued message was purged or manually acknowledged, and no dependency was deleted while queued work remained unresolved. No real recipient subscriptions were provisioned.

Evidence directories: `.superpowers/release-http-smoke-2026-11-05/`, `...-r2/`, `...-r3/` (each keeps its own ownership ledger, receipts, VPS evidence and result).

## Source and verification

Changed runtime: `edge-api/src/services/assignmentAutomationService.js`; focused regression tests: `edge-api/test/assignmentAutomationService.test.js`; canonical behavior/telemetry note: root `API.md`.

- Final isolated Worker: **1341/1341** tests passed; lint, Staging configuration gate and dry-run passed.
- Full workspace Worker: **1359/1359** tests passed. Existing unrelated workspace work was retained.
- Fixture harness: 6 checks; HTTP controller/client harness: 31 checks; HTTP pilot harness: 8 checks, all passed.
- Regressions were observed red before the relevant claim/telemetry correction and green afterward.
- Frontend code/assets did not change; its actual deployed browser evidence above is used. The preceding frontend 614 tests and six checks are historical evidence, not falsely presented as rerun in this phase.
- Revised isolated source/manifest: `.superpowers/release-2026-11-05-r3/`; original candidate and failed trial revisions are preserved. Dependencies are existing local symlinks, not a new clean install.

## Final closure verification

Final corrected API version: `136e668e-fcd6-48cd-8634-4af490e096f8` at 100%; unchanged frontend: `9ab5ab44-d84a-42ef-bb64-8480aa14b420`. Application/policy HTTP/policy writes are false. SQL write guard, automation identity and assignment settings are false. Cron schedules are empty. Queue delivery is restored to its original unpaused settings, with zero backlog.

The final controller result is passed; all 501 outboxes were actually consumed as `no_recipients`, then the owned fixture was cleaned. The `verification.queueCleanupSafe: false` in the earlier SQL-reconciliation snapshot deliberately predates queue draining; the later ownership ledger has `queueSafe: true`, `cleaned: true` and 501 verified consumed outboxes. These are separate stages, not a false completion claim.

The final read-only database check confirms zero orders, Auth users, active operational users, notifications, outboxes, runs, area policies and import jobs. Only immutable audit/event history and inactive non-login audit anchors are retained. Migration parity, eight pinned SQL files/recorded fragments, backend-only city functions and RLS on all 15 assignment tables still pass. No schema history was rewritten.

Five consecutive closed-state probes passed (direct API 503, same-origin API 503, frontend 200). A final bounded closed-gate burst also passed; it is separate from the authenticated assignment rehearsal. Deployed JS/CSS/empty Excel asset still match the sealed Staging frontend by SHA-256. The frontend service binding still targets only `tarkeeb-pro-edge-api-staging`.

[Machine-readable final evidence](2026-11-05-assignment-authenticated-staging-rehearsal.json).

## Remaining release gates

Production activation remains unapproved and blocked by the historical city facts described in the preceding release review, plus the need to review current operational readiness. The earlier 1562 missing-city snapshot is not a fresh Production count from this phase. Unknown Qassim city labels must not be guessed. Recompute facts and prepare a version-checked, separately approved repair before any Production write. Preserve the strict guard and backup/rollback requirements. Actual policy dates/Excel choice also remain separate owner decisions.

## Subsequent diagnostic follow-up

Additional runs reproduced one claim-phase UNKNOWN failure, followed by two clean repeats with refined diagnostics. This report above is the earlier point-in-time record; see [the follow-up](2026-11-05-assignment-claim-diagnostic-followup.md) for current versions, checks and remaining uncertainty.
