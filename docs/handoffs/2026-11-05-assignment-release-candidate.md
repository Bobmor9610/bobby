# Assignment release candidate — 2026-11-05

Status: local review candidate only. No commit, push, deployment, Production backup, data repair, migration or activation was performed in this phase. Production deployment and activation are not approved.

## Source and scope

Baseline: `47f8cacbb2a0dbba0a84e969975e02e941e2870f`.
Isolated source: `.superpowers/release-2026-11-05/source`.
Manifest: `.superpowers/release-2026-11-05/candidate-manifest.json`.
Bundles and checksums: `.superpowers/release-2026-11-05/artifacts/`.
Logs: `.superpowers/release-2026-11-05/logs/`.

The candidate includes assignment policy/city resolution, operational notification and closure dependencies, technician/manager workspace separation and the user guide. Eighteen unrelated school/project-baseline workspace paths were excluded; existing baseline implementations are retained where applicable. Shared route/service/test files were pruned only in the isolated copy. The manifest records these transformations. School operations and project baseline-adjustment routes are absent; assignment and closure-monitor routes remain present. Historical outbox SQL is included as source provenance, not as a newly executable migration.

The frontend build previously read a private local workbook even though its public asset was always empty. `scripts/generate-excel-import-asset.mjs` now generates that same empty placeholder without a workbook or backend Excel parser. Two regression tests cover a missing workbook and an invalid workbook containing a synthetic private sentinel. Authenticated Excel intake remains separate.

## Verification

- Isolated Worker: 1337 tests; lint, Staging configuration gate and dry-run passed.
- Isolated frontend: 614 tests; Worker 10 tests, lint, build, Staging gate and build verification passed.
- Counts differ from the workspace audit because the unrelated school/baseline feature and its tests are excluded, not skipped.
- Root release/placeholder checks: 8 passed.
- Disposable local PostgreSQL: 55 city checks; atomic assignment/concurrency/outbox integration passed; six release/history checks passed for exactly eight migrations.
- Separate Production-target frontend build and Worker **dry-run** passed. These are local artifacts, not deployments. Installed dependencies were reused through local symlinks; no clean dependency installation is claimed.
- Browser and synthetic backup/restore results are recorded in the final verification addendum below.

## Activation blocker: all-date city facts

Fresh read-only Production aggregate on 2026-11-05: 2868 assigned orders across all dates; 1562 lack `city_code` (1516 completed, 46 other statuses). Date/status/quantity/manager facts had no missing/invalid values in this aggregate. The current activation guard checks all assigned non-cancelled orders, including completed history. The older figure of 18 was a single-day observation, not a global readiness result.

With the reviewed active-city aliases, 1542 missing codes have a unique match. Another 20 say Qassim, a region requiring an actual city; do not guess Buraidah. These are time-bound aggregate observations, not an approved repair list. No historical repair or guard relaxation is authorized or performed. Recheck counts before any future action.

## Review and execution sequence

1. Review this exact source/manifest and the eight SHA-256-pinned migrations in `2026-11-04-assignment-release-package.json`. Do not run blanket `supabase db push`: two unrelated school migrations and historical aliases must stay out. Append only reviewed migrations transactionally with their history entries; do not rewrite old history.
2. Treat closed-flag schema/application release and policy activation as separate decisions. Obtain exact owner approval before any Production operation. Current artifacts do not supply this approval.
3. Before an approved database mutation, take a completed, verified provider-side Production backup and verify an authorized recovery procedure. The local synthetic rehearsal is not a Production backup. Exporting Production data to a developer machine is not authorized.
4. Revalidate target refs, migration history/hashes, deployed versions, current flags, queue/leases and backup evidence. Stop on unexpected drift. Production ref: `ebpdlfweiojtqwrragzc`; Staging: `vujcasxqmzltfmstijwu`.
5. Run the exact isolated artifact on Staging only after the remote Staging safety gate. Keep activation closed until smoke, authenticated HTTP/concurrency/load evidence and cleanup agree. Existing earlier Staging evidence does not prove this new artifact was deployed.
6. Prepare a narrowly scoped, separately approved historical-city repair: fresh version-checked plan for unique matches, real-city clarification for Qassim, dry-run and audit/rollback evidence. Keep the guard strict. Recheck all-date readiness afterward.
7. Fresh-read policy versions and dates before saving. Preserve the owner's nine-city/15-link priority order and shared device caps; sums of area order limits provide manager order caps. Earlier proposed dates and Excel-disabled choice are not owner-approved activation settings. Never reuse expired proposals.
8. Activate only with explicit owner approval for the exact policies, date range, Excel option and switches. Observe actual decisions, capacity consumption, retries and handset notification separately.

## Rollback order

Before reverting application code: disable assignment settings to stop scheduling and prevent accidental legacy auto-assignment fallback; close policy writes, revoke automation delegation, wait for in-flight leases to finish or expire, then close the database assignment write guard. Verify each state before rolling back to an older Worker. Do not merely switch off policy HTTP while the legacy engine remains enabled: legacy capacity rules differ from the approved policy caps.

Preserve committed orders, audits, outbox and migration history; do not purge queues or erase canonical city codes. Additive schema generally remains installed during an application rollback. A full database restore is a separate last-resort owner-approved operation with explicit handling of orders written after the backup.

Read-only version snapshot (revalidate at execution): Production API `912c6fa2-0eee-4f6e-a99a-a491449e0bab`, frontend `6024d0dc-ad63-4fc7-a14e-311b6319c99c`; Staging API `dbb3d3a3-0872-41cc-ac82-f694814f1bdf`, frontend `6b533163-dec2-41d2-bc16-66ec5db90453`. Staging application/policy HTTP/writes remain closed in this snapshot.

## Final verification addendum

- Candidate Production-target browser build: 568 checks passed, zero failures. Local mocked API only; Arabic/English, manager/technician, desktop/Android viewport emulation and empty states. Screenshots/results: `.superpowers/release-2026-11-05/out-final/`. An Android-size screenshot was also inspected visually. This is not a physical-device or remote Staging test.
- Synthetic local PostgreSQL backup/restore passed, preserving order rows, migration history, table RLS, function definitions/ACLs and disabled guard/automation flags. The custom-format dump stayed in process memory; temporary databases were removed. No Production backup or recovery claim.
- All eight reviewed migration SHA-256 values match the workspace and isolated source. Source/artifact checksums are in `artifacts/checksums.json`; neither archive nor source manifest includes dependency symlinks, generated caches or private Excel/CSV inputs.
- The next required operational phase is the guarded Staging rollout of this exact candidate and a separately approved historical-city repair plan. Production activation remains blocked.
