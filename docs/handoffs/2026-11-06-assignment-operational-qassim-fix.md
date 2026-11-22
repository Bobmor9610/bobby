# Operational Qassim identity and no-code intake correction — 2026-11-06

The owner confirmed that Qassim and Buraidah are distinct operational cities and QAS denotes Qassim. A read-only Production catalog query confirmed both `qassim` and `buraidah` already exist and are active. The previous special Qassim precision-review rule was an application assumption inconsistent with that catalog and owner contract. It is superseded here; this does not infer Qassim means Buraidah.

No Production migration, deployment, repair, setting mutation, key rotation, commit or push occurred. Production observations were configuration and sanitized aggregates only; no customer/order rows were exported.

## Implementation

- `assignmentGeographyService.js`: active Qassim resolves normally; QAS is a compatibility alias. Buraidah remains independent. Unknown/inactive/ambiguous names and explicit code/name conflicts still require review.
- Forward migration `20261105210334_assignment_operational_qassim_city.sql`: replaces only the SQL city resolver, statement-level assignment guard and atomic preview commit core to remove their exceptional Qassim rejection. It adds QAS compatibility without adding/activating a catalog city, rewriting labels, repairing historical orders, enabling policies or changing flags. Existing permissions, policy matching, coverage, quantity/date validation, hard capacities, actor/identity/lease/version fencing, audits and outbox transactions remain intact. The prior eight migration files/history entries are unchanged.
- New tests cover independent QAS/Qassim/Buraidah identities, catalog absence/inactivity/ambiguity/conflict, and actual assignment only through an enabled covered policy. No caller-supplied canonical city code or Excel technician code is required. Disabled Excel matching follows city policy priority and actual capacity.

Both JavaScript and full PostgreSQL checks reproduced the old rejection before implementation. The full atomic PostgreSQL harness now applies all nine migrations, then verifies QAS derivation, explicit version-checked historical repair, atomic assignment, statement-guard last-slot assignment, rejected over-cap assignment and independent Buraidah policy requirements. The smaller canonicalization fixture applies the latest resolver definition while the full harness verifies the entire forward migration.

## Fresh local evidence

- Workspace Worker: **1366/1366**; isolated R7 Worker: **1348/1348**. Lint, Staging configuration gate and dry-run passed in both.
- Focused geography/engine/import/desktop/Android no-code checks: **40/40**.
- Canonical-city PostgreSQL checks: **56 passed**; full atomic/lease/concurrency suite passed, including **10 new operational-Qassim checks**. All run in owned disposable local databases that were dropped afterward.
- Dammam review package: nine inactive policy templates validated with synthetic date/version values in memory only, and **8 operational scenarios passed** using the actual policy engine. Production payloads remain intentionally unready: date/version/execution approval are not fabricated.
- Production-target Worker bundle built locally with `--dry-run`, policy HTTP/writes closed; no Production deployment occurred. Frontend source did not change; no browser or handset test is claimed as repeated.

## Staging migration and real database proof

The forward migration was read from its ordered file and atomically registered as the single new Staging history entry. Preflight asserted exact Staging ref, closed flags/guard/identity/settings, no live lease, empty operational fixture state, pinned original migration hashes and exactly one pending version. No old history was rewritten and no historical order was repaired.

A real Staging transaction with a synthetic non-login actor/manager ran under `service_role`: orders containing QAS/القصيم/بريدة and no Excel/city-code field persisted distinct internal codes; an enabled Qassim policy committed an assignment; the statement guard allowed the last device and rejected over-cap and unconfigured-Buraidah assignments. The transaction was deliberately rolled back, and operational counts/settings/policy version matched baseline afterward. Sequences may reserve values despite rollback. An initial harness attempt hit a reserved SQL alias and rolled back; the corrected harness passed. This was a fixture-script error, not a product error.

Provider security/performance advisor tools both denied access with the connected permissions. The existing hash-pinned official Supabase Splinter SQL was run read-only instead: **390 findings**, comprising 389 INFO and one pre-existing performance warning for duplicate indexes on `customer_follow_ups`; no new WARN/ERROR compared with the 2026-11-04 baseline. Forty-six added INFO unused-index observations were recorded against that older baseline, not claimed to originate from this migration. No unrelated indexes or grants were changed. This is SQL advisor evidence, not a successful provider-advisor API call.

## Actual authenticated Worker concurrency

The exact R7 source was deployed to Staging after its remote safety gate, open API version `786d81d7-3c21-4ac8-b14e-021b5b952661`. Ten signed-manifest VPS clients exercised a separate owned 501-order synthetic fixture. Received responses: **29 HTTP 200**, no received 401/503. Authoritative SQL reconciled one complete run, two pages scanning 500 + 1, exact unique assignments, one audit/notification/outbox per order and manager totals 251/250 under hard caps of 251. This concurrency fixture verifies the generic runtime after the change; the separate real database rollback transaction above specifically exercises Qassim. No real subscriptions or Zamil data were used.

All 501 assignment outboxes were normally consumed as `no_recipients` before cleanup. No message was purged or manually acknowledged. The owned fixture was cleaned and baseline restored; the VPS temporary directory was removed. A final remote safety gate passed on retry; the earlier attempt failed on local Wrangler authentication while listing R2 and is retained separately.

Final API version `d057739c-93b6-4115-a39c-20aa53e2f43b`; frontend remains `9ab5ab44-d84a-42ef-bb64-8480aa14b420`, bound only to the Staging API. APP/HTTP/writes and SQL guard/identity/settings are false; schedules are empty. Queue delivery is restored to its original unpaused settings with zero backlog. Fresh read-only checks confirm zero orders, Auth users, active users, notifications, outboxes, runs, policies and import jobs. Immutable audit history and inactive non-login anchors remain intentionally. All original eight migration pins and the new ninth history/source hash match; RLS on 15 assignment tables and backend-only city functions pass. Five closed-state probes, frontend asset hashes and a separate closed-gate burst passed.

The nine-migration R7 source is sealed separately; previous candidates are preserved. Production deployment, historical-city repair and activation remain unapproved. The earlier all-date claim that Qassim required another city is superseded by the owner/catalog contract, not by guessing Buraidah. This correction is separate from the original intermittent PGRST303 investigation; a clean new run does not establish its historical cause.

[Machine-readable evidence](2026-11-06-assignment-operational-qassim-fix.json).

Evidence: `.superpowers/assignment-qassim-fix-2026-11-06/`, `.superpowers/assignment-qassim-http-2026-11-06/`, `.superpowers/release-2026-11-06-r7/`. Production rollout review: [Dammam package](2026-11-06-assignment-dammam-activation-review.md).
