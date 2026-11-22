# Assignment post-upgrade rehearsal — 2026-11-05

Scope: synthetic Staging only (`vujcasxqmzltfmstijwu`). The owner reported Auth 2.197.0 and PostgREST 14.18 after the database upgrade. A fresh SQL query directly confirmed PostgreSQL **17.11**. The PostgREST/Auth versions are owner-reported, not inferred from database version. No Production action, migration, key rotation, commit or push is authorized by this rehearsal.

## Bounded diagnostic change

The assignment automation service now recognizes `PGRST303` as an allowlisted protocol code. Only exact recognized JWT message suffixes map to fixed labels: `ISSUED_IN_FUTURE`, `EXPIRED`, `NOT_YET_VALID`, `AUDIENCE_INVALID`; other messages map to `UNCLASSIFIED`. It never saves raw upstream messages, JWTs, API keys, payloads or arbitrary caller text. Other codes cannot populate this JWT classification. Public responses, scheduling, capacity rules and reconciliation are unchanged; unknown/authentication failures remain unavailable and are not blindly retried or classified as RUN_BUSY.

A regression test first failed against the previous implementation, then passed after classification was added. A second test prevents claim classification from being inferred for other protocol codes. Focused service checks: **25/25**. Full workspace Worker: **1364/1364**. Isolated Worker: **1346/1346**. Lint, configuration gate and dry-run passed in both locations. No frontend code was changed.

Baseline database checks passed: zero operational fixtures, disabled guard/identity/settings, full migration parity, eight pinned SQL/history fragments, backend-only city functions and RLS on all 15 assignment tables. A read-only Data API probe returned **30/30 HTTP 200** at concurrency ten. The first remote safety gate failed on local Wrangler authentication; the retry passed before any fixture or availability activation. This management-tool failure is separate from the earlier Supabase JWT rejection.

Evidence directory: `.superpowers/assignment-post-upgrade-2026-11-05/`. Isolated candidate: `.superpowers/release-2026-11-05-r6/`; prior sealed candidates remain untouched. Existing dependency links were reused; no dependency installation occurred.

## Authenticated concurrency outcome

API open version `ab58ff54-a209-492e-8d1b-d861f187d801`: ten simultaneous VPS clients completed/deferred/skipped correctly; **29 HTTP 200, no 401 or 503**. Authoritative SQL reconciled exactly one completed run, two pages scanning **500 + 1**, the exact owned assignment set and one audit/notification/outbox per assigned order. Synthetic capacity totals were **251/250** under hard caps of 251. The historical shadow capacity ledger remained unused. No real policies were activated.

A bounded telemetry query for this test window found no `assignment_automation_failed` events. Since no JWT rejection recurred, the new failure classifier was exercised by unit tests, not by a real gateway error in this rehearsal. Raw upstream responses and credentials were not persisted.

## Final closure

Final API version `76013eb6-7cb4-40f4-b9e4-27591d344ff1`, unchanged frontend `9ab5ab44-d84a-42ef-bb64-8480aa14b420`, bound only to the Staging API. APP/HTTP/writes flags and SQL guard/identity/settings are false; schedules are empty. Queue delivery was restored to its original unpaused settings with zero backlog. All 501 outboxes were actually consumed as `no_recipients` before deleting owned effects; no messages were purged or manually acknowledged. The controller verified cleanup and restored baseline state; the VPS temporary directory was removed.

Fresh read-only database checks confirm zero orders, Auth users, active users, notifications, outboxes, runs, policies and imports. Immutable audit history and inactive non-login audit anchors remain intentionally. Full migration parity, the eight pinned files/history fragments, backend-only city functions and RLS on 15 assignment tables still pass. Five closed-state probes, final remote safety gate and frontend asset hashes passed. The separate 30-request closed-gate burst is not assignment throughput evidence.

## Interpretation and next gate

This is **one successful bounded rehearsal after the owner upgrade**, not proof that the upgrade caused the improvement or eliminated every intermittent failure. Earlier clean rehearsals also occurred before the upgrade. The original PGRST303 claim failure is still not retrospectively explained. Postgres 17.11 is directly verified; the older PostgREST build at the time of failure remains unknown. Preserve the improved diagnostics for repeated/idle-window testing before making any permanent-resolution claim. Production activation, city-repair and owner policy rollout gates remain separate and unapproved.

[Machine-readable evidence](2026-11-05-assignment-post-upgrade-rehearsal.json).
