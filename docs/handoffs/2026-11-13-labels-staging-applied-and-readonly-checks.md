# Arabic site-issue labels applied to Staging — 2026-11-13 (Riyadh)

## Scope and access

This Codex session has working connectors, unlike the reported Claude session. Project-scoped Supabase MCP was verified as vujcasxqmzltfmstijwu before Staging operations. The separate Supabase app listed and verified ebpdlfweiojtqwrragzc for Production. Production received one read-only footer SQL query; Cloudflare received Management API GET requests only. No Production application test requests, mutations, migrations, deployment, token fallback or retired-domain/Zamil requests.

## Verified read-only results

- Cloudflare account 507f6fe5b3957bfe68fcc7f91534c3c3: api.trkeebpro.app enabled as a custom domain for tarkeeb-pro-edge-api.
- Production API cron: */5 * * * * (returned by the Worker schedules endpoint).
- Production footer_settings: 1 row; 0 rows with retired-domain text; no matching retired tokens. No content dump or edit.
- Staging footer_settings: 0 rows; no matching retired tokens. Source/default text remains a separate concern; an empty table is not evidence that every rendered page is clean.
- Local RentIT commits verified through f4c5761; Android commits verified through cb96468. No new commit/push was created by this execution.

## Migration preflight and application

Before: history 147; 20261112160000 present; 20261113090000 and label function absent. Existing report function body MD5 f24ec60a5202e1b683bc0e546e5b91c6 matched the original local migration. Compared replacement function body: only the category-label call changes. Existing report was invoker, empty search_path, browser execute denied, service_role execute allowed.

Fresh local run of supabase/tests/run_order_site_issue_checks.sh passed, rolled back. It includes both original and label migrations plus behavioral checks.

Applied only supabase/migrations/20261113090000_site_issue_notification_labels.sql to Staging, with a transaction precondition checking the old body hash and absent label migration. File SHA256: e715a6e3cc8cad5ac45c3982b41363a46ad5879dcba270574f4696b4e701d9d7. No db push. MCP assigned version 20261112215320; reconciled only that uniquely matched name/version history row to canonical local version 20261113090000 after confirming no collision. History now 148. No original migration file changed and no existing notification body was rewritten.

## Postflight

Both functions match committed local bodies:
- report_order_site_issue: body MD5 29cc95776337b135cb744b44ed7d31c7, invoker, volatile, empty search_path.
- site_issue_category_label: body MD5 facd431f85fbe362664e55739402ddaa, invoker, immutable, empty search_path.

Both deny execute to anon/authenticated and allow service_role. The report calls the label helper. All eight labels returned the expected Arabic wording, including site_not_ready -> الموقع غير جاهز. Existing site_issue notifications: zero, so existing-row duplicate count zero does not prove a hosted report/replay test.

Security/performance advisors were run against Staging after application. Existing findings remain: backend-only RLS/no-policy INFO; two site-issue FK-index INFO; leaked-password-protection WARN and duplicate customer_follow_ups index WARN. No broad configuration/grant/index changes made. Remediation references:
- https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy
- https://supabase.com/docs/guides/database/database-linter?lint=0009_duplicate_index
- https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection

Prepared but did not execute docs/verification/site-issue-labels-2026-11-13/rollback-report-function.sql. If required, review it as a new forward migration restoring only the old wording; retain history and all durability/idempotency fixes. No Worker/frontend redeployment was performed.

## Approved hosted test and cleanup

The owner explicitly approved synthetic Staging report/account creation, text/replay verification and cleanup. Created three tagged synthetic Auth/application accounts and one synthetic order 920261113121 through the existing guarded manual-assignment RPC. Management Push subscriptions and enabled FCM tokens were verified absent before the test, avoiding physical test alerts to other users.

Two concurrent HTTP submissions via staging.trkeebpro.app returned 201 and 200 with issue id 5; another identical retry returned 200, same issue. Changed payload/same UUID returned 409. Exactly one report, one chat event and one audit event; four notification inbox rows, one per recipient, and zero duplicate recipient rows. All notification bodies contain `الموقع غير جاهز`; durable outbox payloads match those bodies and issue id. Order status/date/technician remained unchanged. Four delivery intents ended as no_recipients; physical Push receipt was not verified.

The synthetic mobile session logged out (200). Deleted all three tagged synthetic Auth users and credentials file after removing the synthetic order, technician, workspace roles, issue, chat/audit and notification/outbox rows. Cleanup of the protected synthetic rows used transaction-local replica mode with ownership and lease guards, restored to origin; application guards/grants remained unchanged. Post-cleanup fixture counts zero and migration history remains 148. No phone action occurred.

## Approved local email-domain replacement

The owner answered `trkeebpro.app` for the replacement email domain. Preserved the four local parts: info@trkeebpro.app, customerservice@trkeebpro.app, bookings@trkeebpro.app, hashimaldrweish@trkeebpro.app. Updated only local defaults in applicationService.js, Footer.jsx, legalInfo.js and architecture documentation. No email was sent; no provider routing, mailbox or Production data/config was changed. These mailboxes and delivery have not been verified. Historical documents and account identities were not rewritten.

Production deployment remains separately approved and backup/rollback gated. No new commit, push or Worker/frontend deployment was performed. Validation on the current worktree: Worker 1,563 passed / 1 skipped / 0 failures (1,564 total); React 703 passed; root 207 passed; frontend Worker 11 passed. Both lints, API Staging gate/dry-run, frontend Staging gate and build verification passed. No mail was actually sent by these mocked/local tests. Existing unrelated school-import/editor/skill changes remain outside this execution.
