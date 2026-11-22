# Local review, Production config reconciliation and retired-domain cleanup — 2026-11-13

Scope: review the Codex site-issue and customer-service fixes in RentIT and Android, reconcile the Production section of `edge-api/wrangler.toml` with the live Worker (read-only), and remove retired-domain defaults from source. **Local only.** No push, merge, commit, deployment, migration application, remote data change, Production application request, retired-domain request, Zamil request, secret change or phone action was performed.

## 1. State verified at start

- RentIT branch `recovery/production-source-2026-11` at `9c0eff9`; 23 tracked files modified, 118 untracked top-level entries (agent/editor folders, customer PDFs/DOCX/screenshots, handoff evidence). Android `/home/bob/kumeelTech` branch `work/phase-0-build-foundation` with **no commits**; everything is untracked.
- The local `20261112160000_order_site_issues.sql` SHA-256 is `a8549f1b…d1cd`, identical to the version recorded as applied to Staging in `2026-11-12-site-issues-staging-release.md`. Nothing was re-applied. Staging migration history could not be re-read this phase (no Supabase permission for the Staging project through the available connector); the recorded evidence stands.

## 2. Review of the Codex fixes

| Item | Verdict | Evidence |
|---|---|---|
| Report, inbox and push intent in one transaction | Correct | All writes happen inside one plpgsql call to `report_order_site_issue`. The local SQL test injects a notification failure and confirms the report and chat roll back. |
| No duplicate report under concurrent same-key requests | Correct | Transaction advisory lock on reporter+key before the lookup; order row `for update`. Replay returns the same issue. |
| Retry continues when the Queue enqueue fails | Correct | Worker returns 503 `SITE_ISSUES_DELIVERY_PENDING` unless dispatch is `complete`. `record_assignment_push_enqueued` only stamps `last_enqueued_at`, so rows stay `pending` and a replay re-dispatches them; the consumer's lease claim makes duplicate messages harmless. Android maps any 5xx to `WAITING` and resends with the same key. |
| Customer service: order detail + catalogs, no team data or management rights | Correct | `reference-data` returns `getOrderIntakeReferenceData` (catalogs only) for `customer_service`; technicians/areas are never read (test throws if they are). Order detail capabilities come from `listOrderCapabilities`, which grants control only to an admin system owner. Analytics and summary still use `requireOperationsAccess` (403). |
| Android rejects stale reschedule commands without sending | Correct | `rejectForbiddenReschedule` runs before backoff and attempt counting; `send()` has a second guard; no UI path creates `RESCHEDULE`. |

**Defect found and fixed:** moving notification creation into SQL dropped the Worker's Arabic category labels, so inbox and push text showed the raw code (for example `…: site_not_ready`). Because `20261112160000` is already applied on Staging, it is unchanged. New local migration `20261113090000_site_issue_notification_labels.sql` adds `site_issue_category_label(text)` (immutable, empty `search_path`, service_role only) and replaces `report_order_site_issue` with an identical body except for the label call. Two SQL assertions were added; they fail without the migration and pass with it. **Not applied anywhere.**

## 3. `edge-api/wrangler.toml` vs live Production

Live source: `wrangler versions view a6302045-9d65-4aea-b36f-fed76e7dcdb6` (the current deployment since 2026-11-09 15:56Z rollback), read-only; secret values are never returned.

| Key | Before (local) | Live | Now | Why |
|---|---|---|---|---|
| `routes` | `api.kumeelalnahab.com` | not readable this phase* | `api.trkeebpro.app` | Retired domain belongs to another account; the live API host is `api.trkeebpro.app` (frontend live `API_FALLBACK_ORIGIN`). |
| `CORS_ALLOWED_ORIGINS` | retired domain origins | `trkeebpro.app`, `www.trkeebpro.app` + 2 workers.dev | = live | Live is the reference. |
| `WEB_PUSH_PUBLIC_KEY` | `BJDe…` | `BAhf…` | = live | Must pair with the live private-key secret; the local key would break Web Push. |
| `ASSIGNMENT_POLICY_{HTTP,WRITES,QUEUE}_ENABLED` | owner edit `false` | `true` | `true` | Live behavior since the owner-approved 2026-11-06/07 activation; earlier releases passed these as `--var`. |
| `ADDITIONAL_WORKS_*` | `false` | absent | kept `false` | Same behavior (code requires `"true"`); explicit is safer. |
| `RATE_LIMIT_IP`, `SECURITY_IP_RATE_LIMITER` (ns `2026110605`) | owner edit | absent | kept, annotated | Intended new feature from committed `2c32cbd` (KV fallback exists). Goes live only with the next approved deploy. |
| Staging (`env.staging`) | — | — | unchanged | Parsed before/after: identical. |

After the edit, the only remaining var differences from live are the three intentional ones above. Rate-limit namespaces, KV, R2, DO, queue and compatibility settings already matched.

\*Live custom-domain bindings and cron schedules were **not** verified: the Cloudflare connector failed, and the token-based API read was refused by the session's permission policy. Local still declares cron `*/5 * * * *`.

Live secrets not declared in local `[secrets].required`: `WEB_PUSH_PRIVATE_KEY`, `ZAMIL_AUTH_PUBLIC`, `ZAMIL_LOGIN_EMAIL`, `ZAMIL_LOGIN_PASSWORD`, `SUPABASE_SERVICE_ROLE_KEY` (legacy). Left unchanged; see owner decisions.

`scripts/block-production-deploy.mjs` remains in place. Lifting it needs owner approval.

## 4. Retired domain (kumeelalnahab.com)

Changed in code (host/URL defaults only, replacement known):

- Worker: `securityGateway.js` default CORS origins; the internal synthetic `Request` URL in `applicationService.js` (never fetched).
- Frontend: `apiClient.js` first-party hosts (now `trkeebpro.app`/`www`, so Production is forced to same-origin `/api`); `legalInfo.js` website host/URL and brand statement; domain text in Privacy, Terms and Data Deletion pages. The footer's "Official Website" link and the Contact/About pages read `legalInfo`, so they now point to `https://trkeebpro.app` instead of the other party's site.
- Scripts/examples: `ops-health-check`, `production-smoke`, `production-slo-monitor` (+ test), `zamil-import-runner` default origin, dry-run usage text, `deploy-production.sh` messages, `staging-http-load` refusal host, `.env.example`.

Left unchanged deliberately:

- **Contact emails** `info@`, `customerservice@`, `bookings@` (`legalInfo.js`, footer fallback `mailto:`) and Worker `DEFAULT_INBOUND_EMAIL_ADDRESSES` (adds `hashimaldrweish@`): no known replacement. These now resolve to a domain owned by another party → owner decision (high priority).
- **Database values:** the public footer comes from `footer_settings` (admin-editable via `PUT /api/admin/footer`), merged with the code fallback. No migration seeds the retired domain. Stored contents could not be read this phase (no permission) → owner/read-only check required.
- **Historical identifiers:** `e2e.*@staging.kumeelalnahab.com` Staging accounts (seed script, tests, and the applied migration `20260823110338`). Renaming would orphan existing Staging users and change applied SQL. These are identifiers, not routes (the host has no DNS).
- **Negative tests** that assert the retired host is refused, the guard's historical comment, and the `tarkeeb-pro-frontend.kumeelalnahab.workers.dev` CORS origin (a workers.dev subdomain that is live today, not the retired domain).
- Android: no references; Production base URL `https://trkeebpro.app/api/`, `ENABLE_LIVE_API=false`.

## 5. Verification (this phase, current tree)

| Check | Result |
|---|---|
| Worker `node --test` (serial) | 1,564 tests: 1,563 pass, 0 fail, 1 skipped |
| Worker lint / `staging:gate` / `staging:dry-run` | pass / pass / pass (dry run, no upload) |
| React `test:ci` | 703/703, 138 suites |
| Frontend Worker tests | 11/11 |
| Frontend lint, `build`, `staging:gate`, `staging:build:verify` | all pass; no Production findings in Staging bundle |
| Root `tests/*.test.{js,mjs}` + `scripts/*.test.mjs` | 207/207 |
| Local SQL checks (rolled back, local container) | pass; new assertions fail without the fix |
| Android JVM `testStagingDebugUnitTest` / `testProductionDebugUnitTest` | 72/72 each (offline, no device) |
| `git diff --check` | clean |

Not run: Supabase advisors or migration parity (no Staging DB change this phase), any device or `connectedAndroidTest`, any remote HTTP smoke.

## 6. What is live vs local

- **Live on Staging (2026-11-12):** migration `20261112160000`; API `dd23f52f-dfbd-4041-ab1a-b78242bd95b7`; frontend `a84e8df8-bc8f-4df6-b339-d0ac08dcc156` (site-issue reliability and customer-service access fixes).
- **Local only:** label migration `20261113090000`; Production wrangler reconciliation; retired-domain source cleanup; frontend wrangler/worker reconciliation from the earlier 2026-11-13 phase.
- **Production:** unchanged; still `a6302045…` on the API.

## 7. Proposed commits (RentIT). Stage by explicit path; never `git add .`

1. `fix(site-issues): commit notifications with the report and keep delivery retryable` — `edge-api/src/services/{orderSiteIssuesService,applicationService}.js` (wiring line only), `edge-api/test/orderSiteIssuesService.test.js`, `supabase/migrations/20261112160000_order_site_issues.sql`, `supabase/tests/{order_site_issues.sql,run_order_site_issue_checks.sh}`. ≈ +113/−28. *`applicationService.js` also contains the domain line from commit 4; stage with `git add -p`.*
2. `fix(site-issues): Arabic category labels in notification text` — new `supabase/migrations/20261113090000_site_issue_notification_labels.sql` (154 lines). Can be squashed into 1, but keep it separate if 1 must match the Staging SHA.
3. `fix(customer-service): order detail and catalog-only references` — `edge-api/src/services/operationsReadService.js`, `edge-api/test/operationsReadService.test.js`. +21/−3.
4. `fix(domain): replace retired-domain defaults with trkeebpro.app` — `securityGateway.js`, the `applicationService.js` sync URL line, `authSecurity.test.js`, `frontend/src/services/apiClient{,.test}.js`, `frontend/src/utils/legalInfo.js`, `frontend/src/pages/{PrivacyPolicy,TermsOfService,DataDeletion}.jsx`, `scripts/{ops-health-check,production-smoke,production-slo-monitor,zamil-import-runner,staging-http-load}.mjs`, `scripts/dry-run/verify-excel-import-to-orders.mjs`, `scripts/deploy-production.sh`, `tests/production-slo-monitor.test.js`, `.env.example`. ≈ +38/−38.
5. `chore(frontend): reconcile Production routes and explicit upload origin` (earlier 2026-11-13 phase) — `frontend/wrangler.toml`, `frontend/cloudflare/worker{,.test}.{js,mjs}`. +18/−4.
6. `chore(edge-api): reconcile Production wrangler config with the live Worker` — `edge-api/wrangler.toml` (+21/−3; includes the owner's IP limiter and queue-flag edits). **Needs owner sign-off (section 8).**
7. `docs: site-issues delivery, customer-service access, domains and handoffs` — `API.md`, `ARCHITECTURE.md`, `DATABASE.md`, `docs/handoffs/2026-11-12-site-issues-staging-release.md`, `docs/handoffs/2026-11-13-frontend-domain-local-reconciliation.md`, this file. Other untracked 2026-11-12 handoff/verification evidence: owner chooses.

Not mine, so not proposed: `.agents/skills/*`, `skills-lock.json`, `.vscode/*` (owner editor/skills); school-import work `frontend/src/pages/ProjectSchoolRegistry.jsx`, `edge-api/test/projectSiteImport{BaselineRuntime,Service}.test.js` (+160/−16; its own commit with the related migration/docs); customer documents, PDFs, screenshots and `data/` (never commit); agent folders.

**Android (do not create the first commit here):** suggested initial split: (a) Gradle wrapper, build files, `.gitignore`; (b) `app/src/main` sources and resources; (c) `app/src/test` and `app/src/androidTest`; (d) `docs/`, `scripts/`. Check `data/`, `.agent/`, `.vscode/` and `local.properties` before staging; `local.properties` must stay ignored.

## 8. Owner decisions needed before saving or deploying

1. **Replacement contact emails** for `info@/customerservice@/bookings@kumeelalnahab.com` (legal pages, footer fallback) and the Worker inbound list including `hashimaldrweish@`. Mail to these addresses now goes to a domain owned by someone else.
2. **Stored footer** (`footer_settings` in Production and Staging): read-only check for retired-domain links or emails, then correct through the admin UI if needed.
3. **Assignment flags `true` in `edge-api/wrangler.toml`:** this records the verified live state locally and replaces your explicit `false`. It does not lift the Production deploy guard and authorizes no deployment.
4. **API custom domain and cron:** confirm in the dashboard that `api.trkeebpro.app` is a custom domain of `tarkeeb-pro-edge-api` and that the live cron is `*/5 * * * *` before lifting `block-production-deploy.mjs`.
5. **`tarkeeb-pro-frontend.kumeelalnahab.workers.dev`** in live CORS: keep or drop (confirm that subdomain still belongs to this account).
6. **`[secrets].required`:** whether to declare `WEB_PUSH_PRIVATE_KEY` and the three `ZAMIL_*` secrets, and when to remove the legacy `SUPABASE_SERVICE_ROLE_KEY` from Production.
7. **Code default `DEFAULT_VAPID_PUBLIC_KEY`** (`notificationsService.js`) is still the old `BJDe…` key. It only applies when the var is missing; align or remove.
8. **Label migration `20261113090000`:** apply to Staging only after explicit owner approval of that exact action, then verify notification text, non-duplication, advisors and migration parity. Production is **not** a follow-on step: it needs a written deploy and rollback plan, a verified backup, and separate owner approval for the specific action.
9. **IP admission limit** (`SECURITY_IP_RATE_LIMITER`, 600/min): first enabled by the next Production deploy; plan a Staging load check.
10. The VPS Zamil runner's `TARKEEB_API_ORIGIN` should be set explicitly; the repository default changed but the VPS was not touched.
