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
