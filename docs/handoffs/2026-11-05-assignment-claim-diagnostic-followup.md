# Assignment claim diagnostic follow-up — 2026-11-05

This follows [the authenticated Staging rehearsal](2026-11-05-assignment-authenticated-staging-rehearsal.md). Earlier reports and failed-run artifacts remain historical evidence. No Production mutation, deployment, migration, export, activation, commit or push occurred. No frontend or schema change was introduced.

## Findings

Three additional, separately owned fixtures each contained 501 synthetic orders and ran through the authenticated Staging HTTP endpoint from ten simultaneous clients on the authorized VPS. Tokens travelled through SSH stdin into memory; no VPS service was modified or restarted.

| Round | API version during load | Received responses | Availability outcome |
| --- | --- | --- | --- |
| 4: reproduce with request correlation | `1c2cac05-5bc8-4413-82cd-b0f2789c9af2` | 26 × 200; 1 × 503 | Failed, retained as failed evidence |
| 5: refined safe diagnostics | `f898d785-d978-4780-890f-5278d3a3f02a` | 29 × 200 | Passed |
| 6: repeat same source | `147010cb-4f5f-4bba-a5b8-7e356ce9da5a` | 29 × 200 | Passed |

Round 4 correlates the public `ASSIGNMENT_AUTOMATION_UNAVAILABLE` response with request ID `6d1e4393-264f-47d8-9f6e-6e7f6c7a168c` and a Worker `assignment_automation_failed` event at phase `claim`, code `UNKNOWN`. The diagnostic receipt and ordinary received receipt share one request ID: they are **one** HTTP 503, not two requests.

This establishes the phase, **not the root cause**. The earlier claim-only `55P03` busy mapping remains narrowly scoped. Unknown errors retain HTTP 503 and reconciliation; no generic error is converted into success or blindly replayed. Local/provider management commands also had transient network failures, but those are not proof of the Worker's failure mechanism.

## Engineering change

`edge-api/src/services/assignmentAutomationService.js` now classifies failures using fixed validation/error categories, allowlisted database/protocol codes, and an optional valid numeric upstream HTTP status. Raw exception messages, gateway bodies, order data, caller text and credentials remain excluded. Public responses, claim/commit behavior and recovery decisions are unchanged. Logger failure cannot alter recovery.

Two new regression tests were observed failing before implementation and passing afterward. They cover fixed categories, unknown-code suppression, private-message exclusion and upstream status-only reporting. The canonical contract note is in `API.md`.

## Verified behavior

In every additional round, authoritative SQL confirmed exactly one completed run, pages scanning 500 + 1 orders, the precise owned assignment set, one audit/notification/outbox per assigned order, and capacity totals 251/250 under hard caps of 251. The historical shadow capacity ledger stayed unused. These synthetic limits do not activate the owner's real policies.

Rounds 5 and 6 passed all ten clients without a 5xx response. These are bounded positive results; two clean repeats do not establish that the intermittent failure has been eliminated. Production readiness remains blocked pending adequate diagnosis and the separate operational city/activation gates.

## Verification and evidence

- Final remote Staging safety gate passed on retry; the first attempt failed while listing R2 due to a network fetch error and is retained in the evidence logs.
- Full workspace Worker: 1361/1361 tests; lint, Staging configuration gate and dry-run passed.
- Isolated candidate Worker: 1343/1343 tests; lint, Staging configuration gate and dry-run passed.
- Candidate revision: `.superpowers/release-2026-11-05-r4/`; unrelated workspace changes remain excluded and untouched. Existing local dependencies were reused.
- Per-round ledgers, receipts, reconciliation, queue consumption, cleanup and VPS directory removal: `.superpowers/assignment-503-round4-2026-11-05/`, `...round5.../`, `...round6.../`.
- Aggregate follow-up evidence: `.superpowers/assignment-503-investigation-2026-11-05/`.

## Final closure

The final API version is `f4732f7b-c028-4823-9db5-44c08634d52a` at 100%; the unchanged frontend remains `9ab5ab44-d84a-42ef-bb64-8480aa14b420`, bound only to the Staging API. APP/HTTP/writes flags and SQL guard/identity/settings are false; cron schedules are empty. Queue delivery is restored to its original unpaused settings with zero backlog. All 501 outboxes in each round were actually consumed as `no_recipients` before owned data deletion. All temporary VPS directories were removed.

Read-only final checks confirm zero orders, Auth users, active users, notifications, outboxes, runs, policies and imports. Immutable audit/event history and inactive non-login anchors remain intentionally. Full migration version parity, all eight pinned assignment SQL files/history fragments, backend-only city functions and RLS on all 15 assignment tables pass. No migration history was edited.

Five consecutive closed-state probes passed: direct API 503, same-origin API 503, frontend 200. Deployed JS/CSS/empty Excel asset hashes match the sealed frontend, and a separate 30-request closed-gate burst at concurrency 10 stayed closed. This burst is not assignment capacity evidence.

[Machine-readable follow-up evidence](2026-11-05-assignment-claim-diagnostic-followup.json). Production activation remains unapproved and blocked; no migration or operational data repair is part of this follow-up.
