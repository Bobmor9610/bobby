# Task 8 report — guarded Eastern conversion and release journey

## Implementation

- Added `npm run project:scope-eastern -- --target staging|production --project-code SCHOOL-AC-2026 [--apply]` with a dry-run default.
- The command accepts only the two known Supabase refs, verifies the local linked ref before creating a client or reading data, requires the exact project code, and checks pinned project ID, configuration, geography, and catalog versions before either mutation.
- Its plan preserves all catalog identities, marks exactly `JED,TIF,MED,YNB,MAH,ULA,MKK,QNF,LTH` as `canceled`, maps `EST` to `eastern`, and enables only the eight approved Eastern cities.
- Apply mode calls only `save_project_configuration_catalog` followed by `save_project_geography`. Each call receives a separate deterministic SHA-256 fingerprint and idempotency key. The script has no direct project/catalog/geography SQL update or delete path and reports only sanitized ref suffix/version/code evidence.
- Production apply adds exact candidate-SHA, Staging-gate-SHA, and verified-backup-checksum guards. Those mechanical checks do not constitute owner authorization.
- Extended guarded E2E specifications with explicit national/Eastern fixture codes, no first-project fallback, canonical-city scope assertions, city-derived registry checks, and deliberately blocking Jazan/unknown preview coverage. The protected workflow's existing `always()` relock remains the mandatory release harness boundary.
- Review round: the guarded seed now provisions exact, deterministic national and Eastern fixtures before the enabled E2E step. Creation, geography, catalog cancellation, registry preview, and registry commit use the audited project RPC boundaries with deterministic keys/fingerprints. The workflow supplies `E2E_GEOGRAPHY_FIXTURE_ENABLED=true` only after that seed succeeds; the final `always()` relock is unchanged.
- Review round E2E now asserts the exact committed two-school KPI/configuration totals, exclusion of every historical Western canceled code from active views, and Dammam/education-office agreement across execution, customer tracking, and the report output.
- Updated canonical architecture, API, database, and E2E documentation with geography ownership, RPC routes, derived-count invariants, Data API grants, safe conversion ordering, and the distinction between city, project area, education office, and technician coverage.

## TDD and local verification

- RED recorded: `node --test tests/scope-school-project-to-eastern.test.js` initially failed with `ERR_MODULE_NOT_FOUND` because the command did not exist.
- GREEN: focused conversion, registry, and documentation tests pass: 14/14.
- Edge API: `npm --prefix edge-api test` passed 1,037/1,037; lint passed; `staging:gate` and `staging:dry-run` passed locally.
- Frontend: `test:ci` passed 101 suites / 465 tests; `worker:test` passed 10/10; lint, production build, `staging:gate`, and `staging:build:verify` passed. The Staging build validator reported no Production findings and confirmed Staging markers.
- `git diff --check` passed.

## Release boundary and residual risk

- No remote Staging or Production command, migration, seed, conversion, browser E2E run, or data mutation was performed.
- The protected release workflow must run the enabled authenticated E2E journey, verify migration parity/advisors, and retain the mandatory `always()` relock evidence; this local task did not invoke it.
- The two audited RPCs are intentionally separate because the existing database contract exposes separate ownership commands. If the process is interrupted after the catalog receipt and before geography, exact replay safely reuses the catalog receipt and attempts the remaining geography command; rollback remains a separately approved audited operation, never deletion.

## Fix round 2 — deterministic replay and fixture convergence

- Corrected conversion replay semantics: a snapshot showing the catalog receipt/version and all nine cancellations now invokes only `save_project_geography`; a fully completed exact replay invokes neither RPC; and an impossible geography-before-catalog state fails before any RPC. The snapshot read now includes scope fields needed to validate a completed geography receipt.
- Hardened the Eastern fixture repair so it adds only missing canceled rows, reloads audited catalog state after a repair, requires exactly one active `EST`, exactly the nine historical canceled Western rows, and no other active area. National and Eastern geography writes now reread and prove convergence before registry/configuration setup continues.
- E2E now checks every canceled code individually, rather than only proving that not all nine appear together, and compares the same Dammam/education-office tuple across execution, customer, and report responses. Fixture tests cover convergence and the no-duplicate catalog guard.

### Fresh local evidence

- Root focused tests passed: 61 tests across registry, guarded conversion, documentation, seed, and release-workflow contracts; `git diff --check` passed.
- Canonical Edge invocation from `edge-api/` passed 1,037/1,037; the earlier one-failure invocation from the worktree root was only that test's known relative-path assumption, not a product failure. Edge lint passed.
- Frontend local binaries passed `react-scripts test --watchAll=false` (101 suites / 465 tests), ESLint, Staging build, hardening, and Staging build validation; Worker tests passed 10/10. Both local Staging configuration gates passed.
- `npm` itself is absent from this local image, so the same installed package binaries were invoked directly. No `wrangler deploy --dry-run`, remote gate, seed, migration, conversion, or browser E2E command was run, preserving the no-remote boundary.

## Fix round 3 — self-validating Eastern fixture replay

- Eastern fixture provisioning now validates the exact committed import receipt on every run: one expected hash, two school rows, `window=2`, and `split=4`; then it rereads both canonical Dammam schools, their education offices, source revision/import identity, and all four baseline equipment facts.
- The configuration step no longer treats any version as success. It accepts only a single current draft (`version_number=1`) with the exact EST-only active snapshot, registry-derived totals (`window 2/1 school`, `split 4/2 schools`), and four source-import-linked site targets. A stale current draft is reconciled through the audited draft RPC; published/mismatched/multiple state fails closed.
- Catalog reconciliation uses the audited catalog command to ensure only the expected window/split types are active, while unexpected non-removable catalog geography fails closed. The final seed result is gated by a complete reread of catalog, geography, receipt, registry, configuration, customer access, team membership, assigned execution, events, evidence, and equipment execution facts.
- Exact fixture-owned execution rows can be conflict-safely restored only to the initial assigned state. Any progressed execution, evidence, event, equipment fact, duplicate/foreign project state, or other unsafe reset condition aborts provisioning; no direct cleanup/delete path was added.
- The authenticated geography E2E now makes an active command-center planning request and confirms every one of the nine canceled Western codes is absent from its selectable/result area rows as well as the configuration and geography responses. The release workflow still exports the geography E2E flag only after its dedicated seed command exits successfully and preserves the unconditional `always()` relock.

### Fresh local evidence

- Focused registry/conversion/documentation/seed/workflow contracts: 62/62 passed; replay validator coverage includes exact convergence and stale partial configuration/evidence rejection.
- Canonical Edge invocation from `edge-api/`: 1,037/1,037 passed; ESLint and local `validate-staging-config.mjs` passed.
- Frontend local binaries: 101 suites / 465 tests passed; ESLint, local staging-config validation, 10/10 Worker tests, production build, build hardening, and staging-build validation passed.
- `git diff --check` passed. No remote command, browser E2E, seed, migration, conversion, workbook action, or deployment was executed.
