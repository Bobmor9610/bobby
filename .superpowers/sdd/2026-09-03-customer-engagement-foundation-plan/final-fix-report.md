# Customer Engagement Foundation Final-Fix Report

Date: 2026-09-06

## Scope and inherited draft

This final-review wave started at `41e1adbdefb26af30ad7cf9e521d1d0522069d5f` with 11 uncommitted draft files left by an interrupted agent. The draft was treated as untrusted: the approved design, implementation plan, progress ledger, complete diff, legacy replacement RPC, adapter boundary, service composition, and every added test were reviewed before acceptance. The wave remained local-only; it did not migrate or deploy Staging or Production and did not alter either remote environment.

## Decisions and completed findings

- Client command timestamps and database-returned timestamps now use separate paths. Client instants are normalized to UTC while preserving supported microsecond precision; database `timestamptz` strings accept zero through six fractional digits and valid offsets without rewriting the value. The exact `occurred_at` text therefore survives DTO mapping, cursor encoding/decoding, and the next PostgREST keyset filter.
- The restrictive engagement foreign keys remain unchanged. A new ordered forward migration redefines the existing `replace_service_orders_for_date(date, text[])` RPC with its original signature, JSON return contract, row locking, search path, invoker security, privileges, and unreferenced-row behavior. It raises `SERVICE_ORDER_REPLACEMENT_ENGAGEMENT_CONFLICT` with SQLSTATE `23503` before any delete when an omitted order is referenced by an interaction, follow-up, or feedback row.
- The redundant all-nullable-subject interaction/follow-up indexes are removed in the forward migration. The useful service-order history index is retained under the required stable name `customer_interactions_subject_history`; subject-specific history indexes and all foreign-key access indexes remain.
- Customer-engagement POST and PUT routes own a conservative 16 KiB actual UTF-8 JSON limit. They reject an oversized declared `Content-Length` early, still count streamed bytes when the header is absent, invalid, or understated, cancel an oversized stream, decode UTF-8 strictly, parse once, return `413` for size violations, and return a safe `400` for malformed JSON without calling persistence.
- Removing the generic `readJson` dependency from this service is intentional. That shared helper performs an unbounded `request.json()` and converts malformed JSON to `{}`, so it cannot enforce the new byte contract. The focused reader owns the one body read and keeps JSON parsing injectable through `parseJson`; repository search confirmed that only `applicationService.js` and the focused tests compose this service.
- The Supabase adapter now rejects every non-array successful interaction-list body. The service maps this provider-contract failure to a safe `500` without leaking the body or provider detail.
- Focused positive/error coverage now includes malformed JSON, oversized POST and PUT bodies, actual streamed bytes, ordinary-admin read/record/update access, successful follow-up updates, one database resolution per operation, non-array provider bodies, exact microsecond cursor reuse, all PostgreSQL fractional precisions and offsets, live RPC privileges, restrictive foreign keys, retained indexes, atomic conflict rollback, and successful deletion of unreferenced rows.

## Changed files

- `API.md`
- `DATABASE.md`
- `edge-api/src/db/supabaseAdapter.js`
- `edge-api/src/services/applicationService.js`
- `edge-api/src/services/customerInteractionPolicy.js`
- `edge-api/src/services/customerInteractionService.js`
- `edge-api/test/customerInteractionPolicy.test.js`
- `edge-api/test/customerInteractionService.test.js`
- `edge-api/test/supabaseAdapter.test.js`
- `edge-api/test/serviceOrderReplacementEngagementMigration.test.js`
- `supabase/migrations/20260905173818_guard_service_order_replacement_engagement.sql`
- `.superpowers/sdd/2026-09-03-customer-engagement-foundation-plan/final-fix-report.md`

No historical migration was edited.

## Verification evidence

All commands used Node `v24.18.1` through `PATH=/home/bob/.nvm/versions/node/v24.18.1/bin:$PATH` where Node was involved.

1. Focused final-review suite:
   `node --test edge-api/test/customerInteractionPolicy.test.js edge-api/test/customerInteractionService.test.js edge-api/test/supabaseAdapter.test.js edge-api/test/customerEngagementMigration.test.js edge-api/test/customerEngagementCommandsMigration.test.js edge-api/test/serviceOrderReplacementEngagementMigration.test.js`
   Result: exit 0; 109 tests passed, 0 failed. The replacement test initialized an isolated local PostgreSQL 18 cluster and stopped/removed it in `finally`.
2. Complete Worker suite:
   `npm --prefix edge-api test`
   Result: exit 0; 938 tests passed across 95 suites, 0 failed, 0 skipped, 0 canceled.
3. Worker lint:
   `npm --prefix edge-api run lint`
   Result: exit 0; ESLint reported no findings.
4. Local Staging configuration gate:
   `npm --prefix edge-api run staging:gate`
   Result: exit 0 with `ok: true`, `mode: config-only`; it resolved only the expected Staging Worker, Supabase ref `dfxmvsydcjabmlkzmsru`, KV, Queue, R2, and other isolated declarations.
5. Local Staging Worker dry-run:
   `npm --prefix edge-api run staging:dry-run`
   Result: exit 0; the embedded config gate passed, Wrangler 4.118.0 built the bundle with `APP_ENABLED=false`, reported 2987.18 KiB upload / 582.19 KiB gzip, and exited with `--dry-run` without upload or deployment.
6. Whitespace and patch validation:
   `git diff --check` before staging and `git diff --cached --check` after staging.
   Result: exit 0 with no output.

## Remaining concerns

- The new migration was executed against an isolated PostgreSQL fixture, but this local-only wave did not apply the complete migration history to the linked Staging database, run remote migration parity, or run Supabase advisors. Those remain required before any later Staging release.
- The PostgreSQL test proves all-or-nothing conflict behavior for each engagement table and the unchanged success path, but it is not a concurrent load test. The retained `FOR UPDATE` order lock and restrictive foreign keys provide the database serialization boundary; Staging concurrency/load evidence remains a release concern.
- No remote Supabase or Cloudflare mutation was performed. Production ref `ebpdlfweiojtqwrragzc` was not targeted.
