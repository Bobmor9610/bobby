# Assignment upstream authentication diagnosis — 2026-11-05

This supersedes the UNKNOWN-only diagnosis in [the preceding follow-up](2026-11-05-assignment-claim-diagnostic-followup.md). No Production action, migration, credential rotation, commit or push occurred. Runtime code is unchanged from the sealed R4 source; this phase adds one regression test and operational evidence.

## New observed failure

A fresh synthetic-only Staging experiment, round 7, used 501 orders and ten simultaneous authenticated VPS clients. Received responses: **26 HTTP 200 and one HTTP 503**. The run remains failed availability evidence; successful SQL reconciliation does not turn it into a pass.

The failed request ID is `763836f4-20c2-4fc8-aa04-0c7fc227f055`. The public response was `ASSIGNMENT_AUTOMATION_UNAVAILABLE`. Worker telemetry recorded:

```json
{"event":"assignment_automation_failed","phase":"claim","code":"UNKNOWN","kind":"UPSTREAM_HTTP_ERROR","upstreamStatus":401}
```

The failure is therefore an upstream HTTP authentication rejection during claim, not a classified PostgreSQL lock timeout, a malformed claim response, or a client-side connection exception. The gateway response did not yield a recognized database code. This establishes the failure boundary, **not the reason for that HTTP 401**, nor the cause of every older 503.

Other requests completed through the same deployed configuration. A separate read-only Data API probe with the existing local Staging secret key returned **30 HTTP 200 out of 30**, at concurrency ten. The probe queried only the singleton policy state ID; it saved no key, returned records, raw error messages or gateway bodies. This rules out a continuously invalid local key during that probe. It does not prove that all gateway instances or the deployed secret always behaved identically; no secret was extracted from Cloudflare for comparison.

## Code review and regression protection

The backend transport sends modern `sb_secret_` keys in `apikey` only and adds Bearer authorization only for legacy JWT keys. Existing selection prefers the secret key. No headers, keys, authorization checks or fallback behavior were changed in this phase.

A new test reproduces the observed claim exception (HTTP 401, no database code) and asserts HTTP 503, safe bounded telemetry, exactly one claim call, no planning/prepare/commit/dispatch/release, no fabricated run ID and no private-message disclosure. It passes against the existing runtime; this is regression coverage, not a claimed root-cause repair. Unknown authentication failures are not reclassified as RUN_BUSY or blindly retried.

Fresh checks: **1362/1362** full workspace Worker tests; **1344/1344** isolated candidate Worker tests; lint, Staging configuration gate and dry-run passed in both. Focused service tests: **23/23**. No frontend source changed or browser test was repeated in this phase.

## Ownership, effects and cleanup

Authoritative SQL reconciled one completed run, pages scanning 500 + 1 orders, exactly one assignment audit/notification/outbox per order and synthetic manager capacity totals 251/250 under hard caps of 251. No real operational limits were activated. SQL eligibility was disabled before closing the API. All 501 outboxes were actually consumed to `no_recipients` before removing owned records; Queue messages were not purged or manually acknowledged. The owned VPS `/tmp` directory was removed without changing or restarting any VPS service.

Final API version: `f16ea804-c3a1-4701-a39f-67d465771850`. APP/HTTP/writes flags are false; SQL guard/identity/settings are false; schedules are empty. Queue delivery is restored to its original unpaused baseline with zero backlog. Final read-only checks confirm zero operational fixtures, unchanged full migration parity and eight pinned SQL/history fragments, backend-only city functions and RLS on all 15 assignment tables. Five closed-state probes and the remote safety gate passed. Deployed frontend assets match the sealed hashes; the separate closed-gate burst remains closed.

Evidence: `.superpowers/assignment-503-round7-2026-11-05/`. Candidate R5 preserves the sealed R4 source and changes only the regression test and reports. Runtime files are byte-identical to the deployed R4 runtime.

## Remaining provider investigation

The connected Supabase `query_logs` tool returned **You do not have permission to perform this action**. No attempt was made to bypass that denial or rotate credentials. Request access to the Staging gateway/API logs, or have an authorized owner inspect them:

- Project: `vujcasxqmzltfmstijwu` only.
- UTC window: **2026-11-05 19:15:50–19:16:50** (Riyadh **22:15:50–22:16:50**).
- Path: `/rest/v1/rpc/claim_assignment_automation_run`; filter HTTP status 401.
- Inspect the gateway reason/code, request correlation, and key-verification service behavior. Do not export authorization headers, API keys or raw operational payloads.
- Worker request ID above is caller-side correlation; do not assume it equals Supabase's own gateway request ID.

[Open Staging logs](https://supabase.com/dashboard/project/vujcasxqmzltfmstijwu/logs/explorer). This packet is prepared for investigation; no message was sent to any provider or person.

Production activation remains blocked. The newly observed 401 needs provider-side diagnosis; older city-repair/owner-activation gates remain separate and unapproved. Do not rotate a working credential or add a blind retry solely because this rejection was intermittent.
