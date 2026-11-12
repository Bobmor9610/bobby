# Assignment release migration reconciliation — 2026-11-04

Scope: Production `ebpdlfweiojtqwrragzc`, read-only metadata queries. No schema, operational rows, migration history, deployment, or flags changed. No SQL bodies or operational data exported from Production.

## Confirmed version aliases

| Local version | Production version | Exact SQL MD5 |
| --- | --- | --- |
| 20260919225313 | 20260919230554 | f7384494c771c01e1c10664468d34bed |
| 20260919231838 | 20260919232943 | cc535f45eefdb66d7b0236106d3dbf1d |

Both Production records contain exactly one statement. MD5 of its complete stored SQL matches the complete local file, including whitespace; names also match. This is content comparison, not authorization to rewrite history. MD5 is used here for non-adversarial drift comparison, not artifact signing.

## Genuinely absent changes outside assignment

`20260921125344_school_operations_foundation.sql`: all four school_operation_* tables and projects.school_operations_enabled are absent.

`20260921193000_system_owner_project_baseline_adjustment.sql`: project_site_baseline_adjustments and adjust_project_site_baseline are absent.

Do not include either silently in the assignment release. These changes require their own dependency/scope review.

## Unresolved provenance

Seven Production-applied versions have no local file and require reviewed source recovery:

- 20260923213514 project_manual_school_entry
- 20260923213606 project_site_import_additive_commit
- 20261011082224 kumeel_personal_platform
- 20261012204910 daily_manager_performance_report
- 20261012204918 versioned_end_of_day_performance_snapshots
- 20261013090000 daily_manager_performance_text_timestamp_compatibility
- 20261022225854 expire_stale_push_outbox

Four history records have no SQL stored: 20260704040610, 20260704080000, 20260715214748, 20260919233514. Their version presence alone does not prove effective schema equivalence. These are pre-existing findings; no history repair was attempted.

## Release disposition

Seven assignment/city migrations remain the proposed release allowlist, not an approved Production execution list. The two confirmed aliases reduce unexplained older local-only migrations from four to two, but do not remove cross-environment history drift. Existing Staging versions must remain intact until an alignment strategy has been rehearsed.

The release package now carries explicit aliases, actual absent objects, unrecovered sources, empty-history records, and blocking steps. readyForActivation remains false; blanket db push is prohibited for this package. Do not rename files, add empty compatibility markers, mark unapplied SQL as applied, or run migration repair based on matching names.

Next bounded phase: recover/review seven missing SQL sources, compare effective objects for empty-history records, then prepare and rehearse an isolated migration-history alignment and exact allowlist. Production mutation still requires exact owner approval and a verified backup.

Validation: live read-only metadata; exact local file digest assertions; JSON parsing and seven required-migration SHA-256 assertions. No application source changed, so application tests were not rerun.
