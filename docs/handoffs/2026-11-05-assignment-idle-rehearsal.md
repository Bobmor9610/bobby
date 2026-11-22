# Assignment rehearsal after a bounded idle window — 2026-11-05

Scope: synthetic Staging only (`vujcasxqmzltfmstijwu`), using the same sealed R6 runtime as [the post-upgrade rehearsal](2026-11-05-assignment-post-upgrade-rehearsal.md). No application runtime source, migration, key, real policy or Production resource is changed in this phase. Staging availability changes deploy the same sealed R6 source. No commit or push is made.

## Verification contract

1. Confirm closed Staging flags, no cron schedules, original empty Queue and zero operational fixtures. Check full migration parity, pinned history, backend-only city functions and RLS.
2. Run thirty read-only Data API requests, concurrency ten, as a short warm-up.
3. Prepare only an owned synthetic fixture through the direct SQL controller. Keep application/policy HTTP/policy writes closed and Queue consumption paused while waiting.
4. After fixture preparation, record an explicit quiet-window start and make no test Data API requests for at least 300 seconds. Then activate the Staging Worker and run the normal authenticated VPS scenario: 501 owned orders, ten concurrent clients. The VPS wrapper records the actual first request time, last response time and HTTP call count, without headers or body retention.
5. Reconcile SQL independently: exact owned candidate/assignment sets, pages 500 + 1, no duplicate audits/notifications/outboxes and capacity totals 251/250 under hard limits of 251.
6. Disable SQL eligibility, close Staging, consume all outboxes normally, verify Queue empty, clean owned fixture, restore baseline and remove the owned VPS temporary directory.

The intended quiet window applies to this test client's Data API traffic. Direct SQL preparation and provider management-plane checks are separate; this experiment does not prove that every Supabase service or cache was idle. A clean bounded run cannot prove permanent elimination of the earlier PGRST303.

Evidence directory: `.superpowers/assignment-idle-rehearsal-2026-11-05/`. Original sealed R6 remains unchanged. Harness-only copies add timestamps; source syntax is checked. All 39 local controller/client/pilot checks passed using local fixtures and mock transports. Historical full application tests are not presented as rerun in this no-runtime-change phase.

## Observed quiet interval and outcome

Read-only warm-up: **30/30 HTTP 200**, concurrency ten, completed at **20:35:17.443 UTC**. The explicit client quiet window began at **20:36:21.014 UTC** after SQL fixture preparation. A local time fence prevented activation before 300 seconds; it passed after **319.868 seconds**. The first VPS HTTP request was recorded at **20:42:56.098 UTC**, approximately **395.084 seconds (6 minutes 35 seconds)** after the marked quiet start. The last response was at **20:43:08.071 UTC**. These are observed wall-clock timestamps, not proof that provider caches or all background services were idle.

Open API version `4c3a7f2f-87bb-4444-98b5-06bd12795e56`: **29 HTTP 200**, no received 401/503, ten clients completed/deferred/skipped correctly. SQL independently reconciled one complete run and pages scanning **500 + 1**, exact owned assignments, one audit/notification/outbox per order, capacity **251/250** under hard caps of 251, and no shadow capacity ledger use. HTTP receipts arrived in a different order; SQL page ordering, not receipt array order, is the correctness authority.

A delayed bounded Worker telemetry query for **20:42:30–20:43:40 UTC** found no `assignment_automation_failed` events. No raw response bodies or JWTs were recorded. The improved PGRST303 classifier was not exercised by a real rejection in this run because none recurred.

## Closure and evidence

Final API version: `404d3684-9815-4dd9-8fd3-bad0b4fe7bb4`; frontend remains `9ab5ab44-d84a-42ef-bb64-8480aa14b420`, bound only to the Staging API. APP/HTTP/writes and SQL guard/identity/settings are false; schedules are empty. All 501 outboxes were normally consumed as `no_recipients` before owned records were removed. Queue backlog is zero and original unpaused settings are restored. The controller passed reconciliation, cleanup and baseline restoration, and the temporary VPS directory was removed without changing any VPS service.

Read-only final checks confirm zero operational orders, Auth users, active users, notifications, outboxes, runs, policies and imports. Immutable audit/event history and inactive non-login anchors remain intentionally. Migration parity, eight pinned SQL/history fragments, backend-only city functions and RLS on all 15 assignment tables pass. PostgreSQL **17.11** was directly reconfirmed. Five closed-state probes, final remote safety gate, frontend asset hashes and a separate closed-gate burst passed. The closed-gate burst is not authenticated assignment capacity evidence.

The sealed R6 manifest/source hashes still match; no new runtime revision or dependency installation was needed. The 39 local harness tests passed freshly. The earlier 1364 workspace / 1346 isolated Worker test totals remain historical evidence and were not rerun in this no-runtime-change phase.

## Interpretation and next gate

Together with the preceding post-upgrade rehearsal, there are now **two consecutive successful authenticated runs**, one after the bounded quiet window. This improves the evidence for bounded Staging stability. It neither explains the original JWT claim failure retrospectively nor proves permanent elimination or arbitrary-scale readiness.

The next logical phase is preparing the limited activation review package, including a fresh historical-city assessment and a version-checked repair proposal for separate owner approval before execution, plus owner policy choices. Production deployment/repair/activation remain unapproved. Do not guess unknown Qassim cities or silently activate dates/Excel settings. No Production data was exported or changed in this phase.

[Machine-readable evidence](2026-11-05-assignment-idle-rehearsal.json).
