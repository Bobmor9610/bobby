# Task 3 report — national, source-neutral school project creation

## Chronology

### Initial implementation

The initial Task 3 implementation replaced the hard-coded western school allocation template with national (`SA`) and explicit regional scope, canonical active-region areas, stable uppercase area codes, `regionCode`, and zero `window`/`split` placeholders. It also added Worker normalization and the first additive replacement RPC in `20260909150000_national_project_creation.sql`, while preserving `20260818120000_create_project_workspace_rpc.sql`.

Initial TDD evidence:

- RED: the template still returned legacy quantities and no scope fields; the setup form rendered 6,899 units and 1,426 allocations; the service dropped scope/region fields and accepted nonzero quantities; and the replacement migration was absent.
- GREEN: focused frontend tests passed 4/4; focused Edge tests passed 15/15 across three suites.
- Initial full verification passed 447/447 frontend tests and 996/996 Edge tests, plus lint, build, and migration smoke checks.

### Fix round 1 — superseded final-state claims

Review found that the actual `/projects/new` route did not load canonical reference data, project creation was missing the established request/idempotency conventions, and the original RPC needed a later corrective migration. These findings supersede the initial implementation's final-state wording: the setup form is not considered integrated until its page-level reference-data fetch succeeds, and the original creation RPC is not the final persistence contract.

Fix round 1 added:

- The real ProjectWorkspace route now calls `GET /api/projects/geography/reference-data` through the frontend service/repository layer, passes canonical regions to the form, displays bounded loading/error states, and fails closed on reference-data failure.
- Creation now requires `Idempotency-Key`, enforces a 256 KiB declared/actual body bound before parsing, normalizes and fingerprints the command, and forwards actor/request metadata.
- Additive corrective migration `20260909151000_national_project_creation_idempotency.sql` adds backend-only receipts, actor-scoped advisory locking, exact replay, fingerprint conflict handling, active-role verification, atomic project/area/target/audit/receipt writes, and service-role-only execution. The original `20260909150000_national_project_creation.sql` and earlier history remain unchanged.

Fix round 1 evidence:

- RED: focused frontend tests initially failed because the reference-data client/page integration was absent; service tests initially failed the missing-key and oversized-body cases; the first PostgreSQL runtime fixture reused a successful receipt key for invalid-region cases and was corrected.
- GREEN: focused frontend tests passed 28/28; focused Edge/RPC tests passed 74/74.
- Full frontend tests passed 450/450 across 100 suites; full Edge tests passed 1,001/1,001 across 104 suites; frontend Worker tests passed 10/10; frontend and Edge lint passed; the optimized frontend build passed with only the pre-existing third-party source-map warnings.
- Disposable PostgreSQL 18 runtime tests passed zero-target success, exact replay, fingerprint conflict, unknown/inactive region rejection, regional mismatch rejection, and rollback atomicity.

### Fix round 2 — request-body boundary and API contract

Review also found stale API wording and a null-body dereference before normalization. The API contract now documents the required idempotency key, bounded body, source-neutral national default from active canonical Saudi regions, zero target placeholders, regional ownership rules, exact replay/conflict behavior, and fail-closed reference loading. The service now accepts only plain JSON objects and rejects `null`, arrays, strings, numbers, booleans, and other non-plain-object bodies with bounded `400 PROJECT_CREATION_PAYLOAD_INVALID` responses before normalization.

Fix round 2 TDD evidence:

- RED: the new null/array/scalar regression failed with `TypeError: Cannot read properties of null (reading 'projectCode')` before the guard was added.
- GREEN: the bounded non-plain-object regression passed 14/14 total projects-service tests.
- Full Edge verification passed 1,002/1,002 tests across 104 suites; Edge lint passed.
- `git diff --check` passed after the documentation, report, and service changes.

## Final self-review and residual risks

- `API.md` now describes the final route and does not claim the old nine-area 6,899-unit/1,426-allocation setup flow.
- No remote environment, migration push, deployment, seed, reset, source workbook, or parent checkout was accessed.
- The corrective migration is committed but not applied to a remote environment; release still requires the normal migration and staging gates.
- The build retains only the known third-party missing source-map warnings; there are no functional test, lint, or build failures.

Previous commit before this fix round: `e6fe9d9` (`feat(projects): default new school projects to national scope`).
