# Task 5 report — derive configuration targets from the committed registry

## Implementation

- Added `deriveConfigurationFromRegistry` to rebuild current present school × active equipment baselines from the authoritative validation context.
- Aggregate units and equipment-specific school counts are derived from those baselines; the unique-school count is counted once per school.
- Browser target/site quantities are ignored. Only `unitsPerTeamDay`, `riskBufferPercent`, and `scheduleConstraints` from a matching target are retained.
- `saveDraft` and `validateDraft` now fetch the bounded server context and operate on the derived draft. Adapter validation reads include source revision/import metadata and nested equipment baselines.
- Added `20260909161000_project_configuration_registry_derivation.sql` (the original `160000` slot is occupied by Task 4). The additive replacement locks the project, preserves authorization/idempotency/version behavior, recomputes site and aggregate rows in SQL, and delegates the established audit/atomic persistence path.

## Evidence

- Focused contract/service/RPC tests: 49 passing.
- Full Edge API suite: 1,020 passing.
- Edge API lint: passing under Node 24.
- Supabase adapter tests: 58 passing.
- PostgreSQL runtime coverage verifies tampered browser totals/site values resolve to registry values and stale source revision leaves the draft snapshot unchanged.
- `git diff --check`: clean.

## Residual risks

- No remote Staging or Production migration/deployment was performed. The migration still requires the repository's Staging gates, migration parity, and Supabase advisors before release.
- The legacy compatibility function is retained internally under a renamed name so existing snapshot/audit/idempotency semantics remain centralized; direct service-role execution is revoked.

## Fix round 1

- Corrected the authoritative boundary in JS, validation readiness, adapter reads, and SQL: a site is eligible only when it is an active/present school whose non-null `last_seen_import_id` resolves to a committed `project_site_imports` row.
- Added additive migration `20260909162000_project_configuration_registry_school_source_filter.sql`; the committed `20260909161000` migration was not edited. The corrective RPC and readiness check retain zero aggregate rows for areas/equipment when no committed school source exists and exclude legacy, preview, and non-school sites.
- Added contract, service parity, adapter query-contract, and PostgreSQL runtime coverage for null/noncommitted imports, non-school committed sites, committed schools, browser tampering, stale revision rollback, and persisted site-row/aggregate parity.
- Fix-round verification: focused contract/service tests 35 passing; runtime migration tests 17 passing; Supabase adapter tests 58 passing; full Edge API suite 1,023 passing; Edge API lint passing under Node 24; `git diff --check` clean.
- The focused fix is committed with the requested message; the final SHA is provided in the task handoff.
- No remotes, Staging/Production migrations, deployments, workbook changes, or unrelated files were touched.
