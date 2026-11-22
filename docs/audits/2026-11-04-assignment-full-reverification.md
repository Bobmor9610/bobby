# Assignment and technician UI — full reverification, 2026-11-04

## Outcome and scope

Two reproducible defects were found and repaired. The final local checks pass. This is evidence for the current dirty workspace and the bounded Staging database change, not a guarantee about every future deployment or an approval to activate Production.

Reviewed the assignment planner/capacity/geography/workflow/admin/scheduler boundaries; eight release SQL migrations; city repair/trigger; release/history tools; technician scope query/cache/render behavior; and the previously integrated manager/member UI. Preserved unrelated work. No commit/push or Worker/frontend deployment occurred. Production access was restricted to metadata and sanitized aggregates; no Production schema, orders, history or flags were changed.

## Defect 1: previous-day rows under a new-day title

Before: switching Today -> Tomorrow immediately changed the title/range while retaining Today's orders and per-page counts. A delayed Tomorrow request reproduced the mismatch; a 503 left the same wrong-day rows visible with a refresh-error message. Existing 614 frontend tests and 568 happy-path browser checks had not detected this failure path.

Cause: useTechnicianOrderList retained data across query-key changes, and TechnicianWorkspace retained a separate editable payload without associating it with its route/query. Response-generation fencing prevented late network replacement but did not prevent stale cached rendering.

Fix: the hook tags results with their query key and hides unrelated data/pagination immediately, including the render before its effect starts. Same-query retries retain their own last successful results. The workspace tags its editable payload with query plus normalized route/operational day ownership, masks unrelated orders/selections, and shows a loading/error state instead. Normalized route identity handles equivalent URL parameter ordering. Detail payloads are not mistaken for list payloads when navigating back.

Proof: two new regression tests failed against the prior code for the expected mismatch. Four new checks now cover pending/failing scope switch and recovery, late previous-scope response, and equivalent query-string ordering. Existing same-scope error retention and order/back tests still pass. Built-browser replay confirms no old-day rows while pending or failed; retry shows SO-904/SO-905 belonging to Tomorrow. These are synthetic fixtures, not customer orders.

Files: frontend/src/hooks/useTechnicianOrderList.js; frontend/src/hooks/useTechnicianOrderList.test.js; frontend/src/pages/TechnicianWorkspace.jsx; frontend/src/pages/TechnicianWorkspace.sections.test.jsx.

## Defect 2: SQL and JavaScript disagreed on Al-hassa

A fresh Production aggregate found 18 assigned orders on 2026-11-04 lacking city_code, rather than the older snapshot of nine. Seventeen matched the original SQL resolver vocabulary. The remaining label was Al-hassa: the JavaScript compatibility vocabulary resolved it to ahsa, but the original SQL function returned null because the catalog's aliases did not include that spelling.

Fix: forward migration 20261104000200_assignment_city_resolver_compatibility.sql replaces only resolve_order_city_code, adding the same 19 compatibility spellings for existing active identities as JavaScript. No city is created or activated; provider labels remain intact; competing catalog aliases remain ambiguous. The already-applied 20261104000100 file was preserved unchanged. The release allowlist/preparer/history rehearsal now include eight SQL files: six policy foundations plus the two city migrations.

Regression protection: the real-Postgres city script reproduces the old Al-hassa discrepancy before the forward migration, compares the complete SQL and JavaScript vocabularies in both directions, checks all spellings under case/spacing/separator normalization, rejects inactive/ambiguous destinations, and explicitly repairs a synthetic historical Al-hassa row without rewriting its label. Importing the actual JavaScript vocabulary prevents a newly added alias from escaping the parity check. Total: 55 checks passed.

Staging: after the remote safety gate passed, applied this single forward migration to vujcasxqmzltfmstijwu through the existing ref-validated PostgreSQL connection (the Supabase connector previously lacked access to Staging). DDL and exact source/history registration ran in one transaction, with preconditions and locks. All previous version/name/SQL-digest records were preserved. Full local/Staging version parity and the migration hash were verified. Actual Supabase REST RPC returned ahsa for Al-hassa, AL_HASSA and Hofuf; Jeddah remained jeddah; an unknown label remained null (five checks).

No active account/Auth fixture, order, policy, run, notification or outbox was created. Staging APP/HTTP/writes flags, SQL guard, delegation and assignment settings remain disabled; cron is empty. Queue backlog was zero. No Queue setting was changed. Fifteen assignment tables retain RLS, and all four city functions remain backend-only.

## Fresh final evidence

| Verification | Final result |
| --- | --- |
| npm --prefix edge-api test | 1355/1355 |
| Worker lint, staging:gate, staging:dry-run | Passed |
| npm --prefix frontend run test:ci | 618/618 across 121 suites |
| Frontend worker:test | 10/10 |
| Frontend lint, build, staging:gate, staging:build:verify | Passed |
| Worker and frontend remote Staging gates | Passed |
| Built browser UI: manager/member, Arabic/English, desktop/Pixel 7 viewport, populated/empty, routing/back/role denial | 568/568 |
| Delayed scope request + 503 + successful retry in built browser | Passed after reproducing old defect |
| Owner's exact nine-city/seven-manager/15-link policies, independently computed first-eligible priority/cap decisions | 500/500; 94 assignments, 406 reviews, no cap breach |
| Real PostgreSQL city/repair/alias/security/race checks | 55 passed |
| Real PostgreSQL atomic policy workflow/admin/guard/delegation/scheduler integration | Passed |
| Real PostgreSQL eight-migration DDL/history installation and injected rollback | Six checks passed; historical rows preserved |
| Root assignment rehearsal/controller/client/release-artifact tests | 57/57 |
| Local four-file historical contract replay | Passed; previously classified historical differences remain documented |

The atomic integration uses the real legacy batch writer and verifies last-slot concurrency, stale policy/order/facts rejection, idempotence, all-or-nothing audit/outbox effects, mixed legacy/guard races, revocation and durable cursor recovery. The history fixture's 130 version/name records are synthetic local metadata rows; they are not a Production database clone.

Browser APIs were intercepted locally. Pixel 7 is viewport/device emulation, not a fresh physical Android handset test. No new physical push-delivery test, authenticated Staging application journey, Production smoke or Production load test was performed in this audit. Prior remote rehearsal/phone evidence must not be relabeled as a new run. One earlier browser pass was stopped before rebuilding the final UI artifact; the completed 568-check result belongs to the final rebuilt UI.

## Security and operational findings that remain separate

Official pinned Supabase Splinter SQL was rerun on Staging in READ ONLY mode after migration: 344 findings, zero additions versus the previous post-migration baseline, one INFO removed; 104 security INFO, 239 performance INFO and one existing performance WARN. No security WARN/ERROR was introduced. This SQL audit does not inspect hosted Auth configuration.

The Production provider advisor response is a timestamped provider observation, not a new penetration test. It includes pre-existing GraphQL table-exposure warnings (32 anon, 34 authenticated), two SECURITY DEFINER warnings for rls_auto_enable, and disabled leaked-password protection, plus 94 RLS-without-policy INFO findings. New assignment migrations are absent from Production, so these notices are not caused by the new SQL. Live metadata shows rls_auto_enable returns event_trigger with search_path=pg_catalog; the advisory alone is not proof that it behaves as an ordinary invocable RPC. No exploitability or row-exposure conclusion was inferred from a warning name.

Provider remediation references: [anonymous GraphQL exposure](https://supabase.com/docs/guides/database/database-linter?lint=0026_pg_graphql_anon_table_exposed), [authenticated GraphQL exposure](https://supabase.com/docs/guides/database/database-linter?lint=0027_pg_graphql_authenticated_table_exposed), [definer permissions](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable), [password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection). These settings/grants were not modified without Production authorization.

## Production release disposition

The currently deployed Production API remains version 912c6fa2-0eee-4f6e-a99a-a491449e0bab, with APP enabled and no explicit policy flags. All eight new migration versions are unapplied there. The final UI cache fix is local; the SQL compatibility fix is applied to Staging only.

Fresh aggregate capacity facts for 2026-11-04: 18 assigned facts, all 18 incomplete solely because city_code is absent; zero invalid manager, invalid quantity or missing task-date facts in that snapshot. A read-only preview using the forward compatibility vocabulary uniquely resolves all 18: ahsa 1, dammam 2, jeddah 3, jubail 1, khobar 4, makkah 3, qatif 1, riyadh 3. This is a proposal, not a repair. No order IDs/customer rows were exported and no Production orders were changed.

The published code alone will not fix historical rows. Before activation: prepare/test the exact isolated release candidate including its untracked dependencies; obtain the required exact Production approval and verified backup/recovery plan; install the eight approved migrations in order; run bounded audited city repair against freshly read versions/labels; recompute live capacities and prove incompleteCount=0 before enabling the guard/engine; verify HTTP, UI, scheduler and outbox on the actual deployed candidate. Do not reuse today's counts or expected versions as a future execution snapshot. Avoid a blanket db push or historical timestamp rewrite.

readyForActivation and productionMutationApproved remain false. Existing Production advisor findings need their own scoped assessment; no claim that the entire platform has no defects or that old problems can never recur is made.

Evidence: .superpowers/reverification-2026-11-04/ contains before/after regression logs, final required-check logs, browser screenshots/results, the independent owner-scope oracle, Staging schema/REST/advisor proofs and a SHA-256 source snapshot. The refreshed offline eight-file review bundle is .superpowers/assignment-release-review-2026-11-04-r2/.
