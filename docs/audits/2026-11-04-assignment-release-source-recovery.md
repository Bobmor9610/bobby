# Assignment release source recovery and offline artifacts

Date: 2026-11-04. Production access was read-only migration/schema metadata. No schema/history/operational rows/flags changed and no deployment occurred.

## Completed

Recovered all seven formerly missing Production migration sources into `docs/migration-provenance/production-2026-11-04/`, outside executable migration history. Five were found in Git and matched the live stored SQL MD5 exactly. Two exact bodies were recovered from migration metadata after reviewing their DDL structure: personal-platform foundation and report timestamp compatibility. No operational tables were queried for row content. SHA-256 and provenance are recorded in manifest.json.

The timestamp report's historical Git body differs in layout/comments; reviewed diff showed no behavioral alteration. Exact Production bytes were archived. The personal-platform migration belongs to a separate subsystem and remains excluded from the assignment release.

For the four records whose stored SQL is empty, a live metadata inventory confirmed all six expected core tables, six named functions, and nine service-order compatibility columns exist. This is **partial schema evidence**, not proof that functions, policies, grants, indexes, constraints, or historical data updates match every local statement. No record was marked repaired/applied on this evidence.

Added an offline artifact preparer: `node scripts/prepare-assignment-release-artifacts.mjs <new-directory>`. It accepts only the exact seven reviewed assignment/city versions and matching SHA-256 values, checks the inactive/unapproved review-package state and Production target, rejects output inside executable migration history, and refuses existing output. It contains no database client, credential reads or deployment operations. Its output is a review artifact, not a runnable deployment workflow.

Prepared `.superpowers/assignment-release-review-2026-11-04` locally with seven SQL files and an inactive manifest. Original supabase/migrations filenames and both remote migration histories were preserved.

## Verification

- All seven recovered SQL bodies match live Production metadata MD5; SHA-256 recorded independently for artifact integrity.
- `node --test tests/assignment-release-artifacts.test.mjs`: 6/6 pass, including altered SQL, unexpected migration, wrong target/approval state, existing output and migration-directory output rejection.
- Offline preparer successfully produced exactly seven reviewed SQL files plus manifest.
- No Worker/frontend source changed; their test suites were not rerun.

## Remaining gate

Source recovery is complete. History alignment is not complete: verify effective definitions behind four empty-history entries and rehearse the cross-environment alignment strategy before any Production history repair. Do not add fake markers, rename existing Staging versions, or run blanket db push. The unrelated unapplied school migrations remain excluded. Production execution additionally requires an exact owner-approved action and verified backup. The release package remains readyForActivation=false and productionMutationApproved=false.
