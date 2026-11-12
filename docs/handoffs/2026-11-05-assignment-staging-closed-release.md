# Assignment candidate: closed Staging deployment — 2026-11-05

The isolated candidate from [source review](2026-11-05-assignment-release-candidate.md) is deployed to **Staging only**, with the application and assignment switches closed. No Production operation, migration, seed, repair, credential rotation, commit or push was performed. No Staging database mutation or synthetic seed was needed for this bootstrap phase.

## Deployed artifacts and isolation

- Supabase: `vujcasxqmzltfmstijwu`.
- API `tarkeeb-pro-edge-api-staging`: `318899e4-f3d5-475e-979c-e5e8c699de80` at 100%.
- Frontend `tarkeeb-pro-frontend-staging`: `9ab5ab44-d84a-42ef-bb64-8480aa14b420` at 100%.
- Previous closed versions: API `dbb3d3a3-0872-41cc-ac82-f694814f1bdf`, frontend `6b533163-dec2-41d2-bc16-66ec5db90453`.
- Source manifest and sealed review bundles remain in `.superpowers/release-2026-11-05/`. Deployment logs/evidence are in `.superpowers/staging-candidate-2026-11-05/`.
- Both remote safety gates passed before deployment. The frontend binds only to the Staging API; the API binds to the Staging Supabase project and isolated Queue/KV/R2. Required deployed secret names remain present; no values were printed or rotated.
- `APP_ENABLED`, policy HTTP, policy writes, database write guard, automation delegation and assignment settings remain false. Cron schedules are empty; queue backlog is zero.

## Verification and diagnostic corrections

An initial additional migration hash check incorrectly expected the first six history rows to contain the original SQL as a single array element. They were stored as 13–23 separate statements. A strict read-only comparison proved every statement is an exact, ordered substring of the pinned source, with only whitespace/statement separators between them; no SQL body is normalized or ignored. The two newer city migrations match their original bytes directly. No history row was repaired or rewritten.

The first local frontend assembly merged Staging artifacts onto a Production-target build directory and left an obsolete JS chunk. The existing Staging build validator rejected the Production marker before upload. Replacing the owned generated directory completely with the sealed Staging artifact fixed the preparation error. The clean build passed the validator with zero Production markers. No mixed bundle was uploaded.

After deployment:

- The deployed HTML references the expected hashed JS/CSS. Downloaded JS, CSS and the empty public Excel asset match the sealed Staging artifacts by SHA-256.
- The frontend responds 200 and sets security headers plus no-store HTML caching.
- Five consecutive checks returned direct API 503, same-origin API 503 and frontend sign-in 200, as expected with the application closed.
- A bounded 30-request burst at concurrency 10 against direct/same-origin footer and the real assignment-policies read route consistently returned 503. This verifies the closed gate, **not assignment throughput or authenticated behavior**.
- Post-deployment read-only checks confirm full local/Staging migration-version parity, pinned eight assignment migration files and exact recorded SQL fragments, backend-only city RPCs and RLS on 15 assignment tables.
- Orders, Auth users, active operational users, notifications, assignment outbox, automation runs, area policies and import jobs remain zero.

Machine-readable evidence: [deployment state](2026-11-05-assignment-staging-closed-release.json).

## Next controlled verification

The next phase is a temporary synthetic Staging window for authenticated HTTP, role-specific UI and scheduler/concurrency tests on these exact deployed versions, followed by cleanup and verified closure. Previous test success on older versions is not transferred to this release. Keep assignment writes closed until the specific test fixture, ownership fence, safety checks and cleanup ledger are prepared; use only synthetic orders and accounts. Real Android receipt remains a distinct claim requiring a physical phone.

## Historical city repair plan — no Production mutation authorized

The earlier 2026-11-05 read-only Production snapshot reported 1562 assigned rows without city codes across all dates: 1542 unique active-city matches and 20 Qassim labels requiring actual city precision. These are a historical aggregate, not a current repair instruction. The strict activation guard remains unchanged, including completed historical orders.

Before any eventual Production repair:

1. Recompute the full assigned/non-cancelled guard population and all missing facts in a read-only transaction; compare the actual current catalog and reviewed resolver aliases.
2. Prepare a narrowly scoped, version-checked preview for unique active-city matches. Preserve raw city labels, assignments, dates, quantities and statuses. Do not overwrite a non-null code or resolve ambiguous/inactive/unknown labels automatically.
3. For Qassim, obtain the actual city from a trustworthy original order source or owner review. Qassim is a region; it must not be guessed as Buraidah. Keep unresolved records in review, with activation blocked.
4. Rehearse the exact approved repair operation on synthetic Staging equivalents, including stale versions, simultaneous repair, replay, closed-guard enforcement and audit rollback. Existing local city tests cover these mechanisms but do not authorize Production writes.
5. Obtain exact owner approval for the bounded repair and a completed, verified Production backup/recovery procedure before writing. Do not export Production rows to a developer machine without separately approved sanitized-export scope.
6. Use the reviewed backend-only repair RPC with explicit operation IDs, actor/reason, expected versions and per-row evidence. Preserve audit/replay records. Recheck the entire guard population after the repair and stop on unresolved facts or unexpected counts.
7. Treat schema/application release and policy activation separately. Fresh policy dates, versions and Excel option require owner confirmation; no expired or merely proposed settings become active automatically.
