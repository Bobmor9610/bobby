# Task 8 report — guarded Eastern conversion and release journey

## Implementation

- Added `npm run project:scope-eastern -- --target staging|production --project-code SCHOOL-AC-2026 [--apply]` with a dry-run default.
- The command accepts only the two known Supabase refs, verifies the local linked ref before creating a client or reading data, requires the exact project code, and checks pinned project ID, configuration, geography, and catalog versions before either mutation.
- Its plan preserves all catalog identities, marks exactly `JED,TIF,MED,YNB,MAH,ULA,MKK,QNF,LTH` as `canceled`, maps `EST` to `eastern`, and enables only the eight approved Eastern cities.
- Apply mode calls only `save_project_configuration_catalog` followed by `save_project_geography`. Each call receives a separate deterministic SHA-256 fingerprint and idempotency key. The script has no direct project/catalog/geography SQL update or delete path and reports only sanitized ref suffix/version/code evidence.
- Production apply adds exact candidate-SHA, Staging-gate-SHA, and verified-backup-checksum guards. Those mechanical checks do not constitute owner authorization.
- Extended guarded E2E specifications with explicit national/Eastern fixture codes, no first-project fallback, canonical-city scope assertions, city-derived registry checks, and deliberately blocking Jazan/unknown preview coverage. The protected workflow's existing `always()` relock remains the mandatory release harness boundary.
- Updated canonical architecture, API, database, and E2E documentation with geography ownership, RPC routes, derived-count invariants, Data API grants, safe conversion ordering, and the distinction between city, project area, education office, and technician coverage.

## TDD and local verification

- RED recorded: `node --test tests/scope-school-project-to-eastern.test.js` initially failed with `ERR_MODULE_NOT_FOUND` because the command did not exist.
- GREEN: focused conversion, registry, and documentation tests pass: 14/14.
- Edge API: `npm --prefix edge-api test` passed 1,037/1,037; lint passed; `staging:gate` and `staging:dry-run` passed locally.
- Frontend: `test:ci` passed 101 suites / 465 tests; `worker:test` passed 10/10; lint, production build, `staging:gate`, and `staging:build:verify` passed. The Staging build validator reported no Production findings and confirmed Staging markers.
- `git diff --check` passed.

## Release boundary and residual risk

- No remote Staging or Production command, migration, seed, conversion, browser E2E run, or data mutation was performed.
- Task 9 must provision the two explicit geography fixtures, run the enabled authenticated E2E journey, verify migration parity/advisors, and retain the mandatory `always()` relock evidence.
- The two audited RPCs are intentionally separate because the existing database contract exposes separate ownership commands. If the process is interrupted after the catalog receipt and before geography, exact replay safely reuses the catalog receipt and attempts the remaining geography command; rollback remains a separately approved audited operation, never deletion.
