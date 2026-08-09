# Assignment Remediation Task 4 Report

Status: complete

Base: `589893a`

## TDD evidence

- RED 1: focused run failed because `assignmentOperationsService.js` did not exist and the saved VPS summary discarded `mode`, `nextAfterOrderId`, and `hasMoreCandidates`.
- GREEN 1: cursor, fingerprint, signed-session role matrix, 501-to-500 split, and continuation normalization tests passed.
- RED 2: `assignmentBatchService.test.js` failed because `applyAutoAssignmentMutationPage` was not exported.
- GREEN 2: one transactional RPC, duplicate-review accounting, RPC-required fail-closed behavior, and dispatcher merge passed.
- RED 3: VPS page/outcome tests failed because the continuation helpers were absent.
- GREEN 3: the saved exact range/mode/cursor is used for one page and continuation/failures report `partial`.
- RED 4: committed-assignment test failed when dispatch bookkeeping threw after Queue acceptance.
- GREEN 4: committed assignment now returns explicit `unavailable` push state with durable pending work instead of a false mutation failure.
- RED 5: a failed final page lost its saved range/mode and restarted from changing defaults because it had no next cursor.
- GREEN 5: failed pages now retry the exact saved page cursor/range/mode; pages with a 501st candidate advance to `nextAfterOrderId`.

## Implementation

- Added `assignmentOperationsService.js` with strict cursor parsing, deterministic semantic fingerprints, named role policies, and the bounded candidate query/page contract.
- Auto-assignment selects only `id > afterOrderId ORDER BY id ASC LIMIT 501`, processes at most 500, and exposes the stable completion/cursor fields.
- Removed Worker-side assignment/review writes. Every non-preview page requires one `applyAutoAssignmentBatch` RPC and returns HTTP 503/code `ASSIGNMENT_TRANSACTION_RPC_REQUIRED` when unavailable.
- RPC review results determine `reviewCount`; `duplicate_review` contributes to `skippedMutationCount` and `duplicateReviewCount` without claiming another review/audit.
- Durable outbox dispatch fields are merged as `pushDispatchStatus`, `pushQueuedCount`, and `pushPendingCount`; post-commit handoff trouble does not convert the assignment into an error.
- VPS continuation saves and reuses the exact date range, mode, and cursor for one page only. `hasMoreCandidates` makes the run `partial` even with no row failures.
- Existing VPS token rejection remains in `workerFetch` before route dispatch and is covered with an invalid-cursor body.
- Auto-unassign/rematch logic was not changed beyond routing their existing authorization through the named role matrix.

## Verification

- Focused: 67/67 passed.
- Full Worker suite: 291/291 passed.
- Worker lint: passed.
- `staging:gate`: passed; config resolves to isolated Staging ref `dfxmvsydcjabmlkzmsru` with `APP_ENABLED=false`.
- `staging:dry-run`: passed; no deployment performed.
- No Task 5 source behavior and no remote resource were changed.

## Review fix round on `be15266`

- RED: an HTTP 503 changed VPS status to `failed`, causing the next invocation to discard the saved page; a missing bookkeeping RPC threw after Queue acceptance and the wrapper replaced the accepted count with zero.
- GREEN: failed HTTP pages persist `retryPending` with the exact `afterOrderId`, `dateFrom`, `dateTo`, and `mode`; the next VPS request retries that same page even while status is `failed`.
- GREEN: assignment 503 bodies now carry the bounded page retry contract, and the VPS stores it through the same normalized settings path.
- GREEN: bookkeeping failure returns structured `partial` dispatch accounting. Queue-accepted messages remain in `pushQueuedCount`, while durable unrecorded work remains in `pushPendingCount`; no lossy wrapper remains.
- Review-round verification: focused 69/69; full Worker 296/296; lint, `staging:gate`, and `staging:dry-run` passed.
- Task 3, Task 5, remote resources, and deployment remain untouched.
