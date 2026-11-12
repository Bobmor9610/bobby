# Site issues Staging release — 2026-11-12

Owner-authorized scope: execute the Android repository handoff, Staging only. Production was inspected through Cloudflare configuration reads only; no Production application traffic, deployment or database mutation. No real Zamil requests and no retired-domain calls.

## Database

Project: `vujcasxqmzltfmstijwu`. Preflight: 146 migrations, site issues table absent, existing notification helper present and security invoker, all eight dependency tables have RLS.

Applied the corrected `20261112160000_order_site_issues.sql` only via project-scoped Supabase MCP. MCP generated history version `20261112203301`; after checking the unique name/version and absence of the canonical version, reconciled only that history row to `20261112160000`. History now 147. No db push or unrelated migration application.

Migration SHA-256: `a8549f1b6dfabe846f288f5510ed126e9c248f304567f2f3783d8da8919ed1cd`.

Corrections before application:
- Serialize reporter/idempotency-key retries with a transaction advisory lock; lock the order for current assignment/status checks.
- Persist management inbox notification and existing push outbox intent in the report transaction. Deduplicate recipients across primary/workspace roles. Dispatch only persisted handles; keep pending intent recoverable on queue failure/replay. Never expose internal handles in public response.

Postflight: RLS true; authenticated table SELECT false and report function EXECUTE false; report/resolve/delivery helper security invoker and empty search_path. Security advisor: backend-only no-policy INFO is expected; existing leaked-password-protection WARN remains. Performance advisor: two unindexed site-issue foreign keys INFO (technician, resolver); unused newly created indexes INFO; existing duplicate customer-followup index WARN. No speculative index changes.

## Deployments

Isolated worktree `/tmp/rentit-site-issues-release`, based on `9c0eff9` plus focused site-issue fixes. Owner's wrangler/editor/skill/import edits excluded. Existing live Staging APP_ENABLED and three assignment flags preserved as true using explicit deploy overrides; Additional Works remains off. No crons enabled. Staging simulator binding retained.

- API `tarkeeb-pro-edge-api-staging`: `dd23f52f-dfbd-4041-ab1a-b78242bd95b7` (final; initial deployment `00796c08-08b1-45f9-800e-8742dfaca117`, intermediate `dd1ddcc1-8b55-4bc3-8202-3089bbe2757d`).
- Frontend `tarkeeb-pro-frontend-staging`: `a84e8df8-bc8f-4df6-b339-d0ac08dcc156`.
- Health on api-staging.trkeebpro.app returns 200/ok.

## Verification so far

- Worker 1,560 passed, zero failed/cancelled, from isolated snapshot and correct edge-api working directory. Initial over-parallel run cancelled two runtime files; a subsequent wrong-cwd invocation was discarded; final serial run passed all.
- Frontend 703 passed; frontend Worker tests and lint passed; Staging build verification passed. API lint, dry-run and remote safety gate passed; frontend remote gate passed. Root 207 passed.
- Local SQL tests rolled back, including notification failure -> report/chat rollback and replay -> same durable handles / one inbox row per management user.
- Staging HTTP: missing order 404 SITE_ISSUE_ORDER_NOT_FOUND; closed order 409 SITE_ISSUE_ORDER_CLOSED; technician reschedule 403 TECHNICIAN_RESCHEDULE_FORBIDDEN. Concurrent same-key requests returned 201 and 200, same issue; changed body with same key returned 409. Exactly one report/chat/audit; no duplicate recipient notification. Queue reached no_recipients because no Staging management device subscriptions/tokens were present.

## Customer-service integration fix

Actual browser testing found that the customer-service manual-orders page requested operations-only references (403), preventing list rendering. The same reference route now returns only existing intake catalogs for customer service, without technicians/internal areas; admin/operations keep their existing response. Customer service can read the order detail used by its drawer. Analytics and operations summary remain restricted; focused authorization tests cover this boundary. No securityGateway bypass.

## Operational boundaries

Phone and web checks completed successfully; see `/home/bob/kumeelTech/docs/engineering/site-issues-staging-e2e-2026-11-12.md`. The real app passed online report, airplane-mode queue/process restart, and final closed-order refusal. Operations and customer service resolved reports through their actual web UI; dates/technicians remained unchanged. All three synthetic Auth users and five fixture orders, their reports/notifications/outbox/chat/audits, one technician and role rows were removed. Temporary fixture session signed out; no preexisting saved phone session was present. Protected synthetic cleanup used transaction-local replica mode with ownership checks, restored to origin; runtime grants and guards were not changed. Do not mistake no_recipients delivery for physical notification receipt.

Production frontend routing read-only: trkeebpro.app -> tarkeeb-pro-frontend, EDGE_API -> tarkeeb-pro-edge-api; deployed API fallback api.trkeebpro.app. Local frontend/wrangler.toml retains retired routes; not changed or deployed to Production. Android production base URL corrected in code only and ENABLE_LIVE_API=false retained.

Rollback: use the previous Staging Worker versions recorded by Cloudflare deployments if required. The migration is additive; prefer leaving the protected audit table and disabling feature callers over deleting reports. Any destructive schema rollback requires a separate reviewed plan. No commits/pushes performed by this task.
