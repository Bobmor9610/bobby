# Assignment Remediation Task 4 Brief

## Scope

Implement only Task 4 from `assignment-remediation-plan.md` on base `589893a`.

- Add a focused assignment operations helper for cursor parsing, the 501-to-500 split/query, deterministic review fingerprints, and named role policies.
- Make auto-assignment one bounded page with `id > afterOrderId`, `ORDER BY id ASC`, `LIMIT 501`.
- Require the transactional assignment RPC for every non-preview mutation and fail closed with HTTP 503/code `ASSIGNMENT_TRANSACTION_RPC_REQUIRED`.
- Count RPC `duplicate_review` results as skipped mutations without claiming duplicate reviews/audits.
- Merge the durable outbox dispatcher result into the public response.
- Persist honest VPS continuation using the exact saved date range, mode, and cursor; process only one page per invocation.
- Preserve the existing VPS token check before route dispatch and the existing role matrix.

## Exclusions

- No Task 5 auto-unassign implementation.
- No Excel-rematch batching.
- No frontend continuation UI.
- No remote resources, Staging, or Production changes.

## Verification

Use strict red-green TDD, then run the focused assignment/auth tests, the full Worker suite, lint, staging gate, and staging dry-run. Produce one commit and record evidence in `task-assignment-4-report.md`.
