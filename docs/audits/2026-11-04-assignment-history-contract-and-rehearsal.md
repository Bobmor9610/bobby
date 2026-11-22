# Assignment release: historical contracts and append-only rehearsal

Date: 2026-11-04. Production `ebpdlfweiojtqwrragzc` was queried only for schema/migration metadata. Neither remote database, migration history, configuration, deployment nor operational rows were changed.

## Decision

Use the explicit seven-migration assignment/city allowlist, in order, while preserving historical migration identities. Do not rewrite Production history to match Staging timestamps, rename Staging versions, replay old migrations, or run blanket db push. This narrows the assignment release without pretending the entire legacy history is equivalent.

This supersedes the earlier proposal to require historical version rewriting before the assignment release: source recovery and local replay show that such rewriting is unnecessary for this bounded installation. Historical provenance differences remain documented separately. This is a proposed execution strategy, not permission to execute on Production.

## Historical contract inspection

`scripts/sql/inspect-legacy-migration-contract.sql` reads catalog metadata only. `scripts/test-legacy-migration-contract.mjs` creates and removes a disposable local PostgreSQL database, applies all four historical files, and records the expected metadata under ignored .superpowers. Synthetic prerequisite tables follow relevant core types/nullability and inherited function permissions. check_function_bodies=false is used for missing prerequisite runtime tables; this is definition comparison, not a runtime test of the six legacy RPCs.

Live comparison results are recorded in `docs/migration-provenance/production-2026-11-04/legacy-contract-comparison.json`:

- All six expected function signatures match body MD5, return type, defaults, language, security mode, search_path/config, volatility, strictness and selected public/API/backend-role ACLs.
- Both customer-submission tables match every inspected column/default/nullability/identity, constraint, index, RLS flag, policy and selected role grant.
- The other four tables match their inspected structural definitions, with the following classified differences: two later sync indexes from 20260717042000; WhatsApp RLS enabled by 20260803002000; broader live grants described below.
- Of 25 modified-column definitions, 23 match. preferred_date and scheduled_date are NOT NULL in Production but nullable in the historical replay. Their type and CURRENT_DATE default match. No local ALTER SET NOT NULL provenance was found. These stricter live constraints were preserved and included in the new release rehearsal.
- An existing seven-argument assign_project_site_technician overload is additional to the six expected signatures; its presence does not invalidate the matching eight-argument function.

Remaining historical differences are real, not silently normalized: sync tables have broader service_role grants, and whatsapp_messages has anon/authenticated table privileges while RLS is enabled and no policies exist. This audit does not claim that RLS controls every table privilege, or that those grants are the desired final security state. No permission was changed during assignment work. Full historical data-update effects, sequence grants, column ACLs, ownership, policy role/permissiveness details and every unrelated index/constraint were not proven equivalent; empty history is not repaired on this evidence.

## Local installation/history rehearsal

`node scripts/test-assignment-release-history.mjs` uses only the fixed local Docker Postgres container and a random disposable database. It loads 130 Production version/name metadata records as **synthetic local history rows**, not a clone of stored Production SQL arrays or operational data. All seven actual SQL files are SHA-256 checked against the review package. The base fixture includes the live stricter date constraints.

Six checks passed:

1. Injected failure after DDL/history registration rolls back both; all 130 historical rows remain intact.
2. Successful installation appends exactly seven history entries with exact SQL digests and preserves every prior synthetic history row.
3. Existing synthetic assigned order and legacy writer definition remain unchanged. The isolated fixture's legacy writer is a stub; real-writer behavior is covered separately by the existing atomic integration test below.
4. Guard and automation delegation remain disabled; no policies or automation runs are created.
5. New known-city writes obtain a canonical city code; historical city-null orders are not silently backfilled.
6. Unrelated school migrations and alternative timestamp aliases are not installed or added to history.

The script deletes its own database in finally. It does not connect to Staging or Production. Per-migration DDL/history atomicity is proven locally; this does not promise that a future seven-step remote deployment is one indivisible transaction. A failure after an earlier committed migration requires stopping at the recorded boundary and following the reviewed recovery procedure.

## Additional fresh verification

- `node --test tests/assignment-release-artifacts.test.mjs`: 6/6 passed.
- `node edge-api/scripts/test-assignment-atomic-commit.mjs`: passed, including real legacy writer, concurrency/last slot, replay, audit/outbox rollback, policy administration, guard races, identity delegation and durable scheduler checks.
- `node scripts/test-legacy-migration-contract.mjs`: four historical SQL files replayed; metadata captured; disposable database removed.
- No Worker/frontend application implementation changed. Their full required release suites and remote gates must be rerun for the final exact release candidate; these focused tests do not replace release gates.

## Next bounded phase

Prepare the exact release candidate and recovery/backup runbook around this append-only allowlist. Recheck live target/config/schema preconditions, fresh production capacity aggregates, the expiry/date window and the proposed optional-Excel setting. Obtain exact owner approval and a verified backup before Production schema changes or city repair. Account for the nine previously observed missing city codes using the guarded repair RPC only after schema installation, with freshly verified versions; do not reuse stale row expectations. Deployments and activation require their own explicit scope. readyForActivation and productionMutationApproved remain false.

Reference: Supabase documents migration repair as a history operation, distinct from applying SQL: https://supabase.com/docs/reference/cli/supabase-migration-repair . No CLI repair command was run.
