# Repository recovery and reconciliation — 2026-11-12

Status: **for owner review. Nothing in this document has been executed beyond read-only
inspection, a local recovery snapshot, local rolled-back database replays, and the local
safety changes listed in section 6.** No database writes, deployments, pushes, merges,
destructive Git operations, or Production configuration changes were made.

## 1. Recovery snapshot (done)

`/home/bob/rentit-recovery/20261112T091800Z/` (mode 0700, owner-only; `SHA256SUMS` verified):

| File | Contents |
|---|---|
| `repo-all-refs.bundle` | Full Git history, all refs (`git bundle verify` passed) |
| `working-tree-files.tar.gz` | All 1,532 tracked and untracked (non-ignored) files as on disk |
| `working-tree-vs-HEAD.patch`, `status.txt`, `HEAD.txt` | Exact uncommitted state |
| `deploy-trees-and-release-artifacts.tar.gz` | Git-ignored `.superpowers/*` deploy trees and `backups/releases/*` artifacts — the only sources of what is live |
| `local-env-files-SECRETS.tar.gz` | Ignored env files. **Contains credentials.** Never upload or share |
| `reconciliation-inventory.json`, `migration-dependencies.txt` | Classification of every uncommitted entry; migration dependency table |

The snapshot is on the same disk as the repository. **Copy it to encrypted external media.**

## 2. Deployed Workers versus source

| Worker | Live version | Uploaded from | Reproducible from Git? |
|---|---|---|---|
| `tarkeeb-pro-edge-api` (Production) | `a6302045` #212, created 2026-11-07, re-activated 2026-11-09 | `.superpowers/standing-release-2026-11-07/deploy` | No. Source exists only in the working tree / deploy tree |
| `tarkeeb-pro-frontend` (Production) | `04b07afe`, 2026-11-10 | `backups/releases/assignment-reasons-20261111` | **No, not byte-for-byte.** The live bundle is the previous bundle with six direct byte-range edits (`patch.cjs`). The equivalent source change (reason choices) is in the working tree |
| `tarkeeb-pro-edge-api-staging` | `6d75cf3e`, 2026-11-09 | Most likely `.superpowers/g8-control-staging-2026-11-09/deploy` (by time and content; no recorded ID) | No |
| `tarkeeb-pro-frontend-staging` | `2b84784a`, 2026-11-07 | `.superpowers/standing-release-2026-11-07` | No |

**Source containment (three-way, base = `47f8cac`, the commit checked out at deploy time):**
every line of the Production API deploy tree and the Staging API deploy tree exists in the
current working tree, except changes that were deliberately superseded later (free-text
assignment reason → reason choices, now live in the Production frontend; closure date check
now applied to every authorized closer; `virtual` Jest mocks removed). No deployed
functionality is missing from the working tree. Deploy trees were produced by *removing*
unreleased features (school operations, baseline adjustment, Zamil simulator, additional
works) from the working tree.

**Configuration does not match any repository file.** Deploying from `HEAD` or the working
tree today would change Production:

| Setting (Production API) | Live | Repository |
|---|---|---|
| `ASSIGNMENT_POLICY_HTTP/WRITES/QUEUE_ENABLED` | `true` | `false` (working tree), absent (`HEAD`) — would **disable the live assignment engine** |
| `WEB_PUSH_PUBLIC_KEY` | `BAhfKE…` | `BJDe1i…` — would **break existing push subscriptions** |
| `RATE_LIMIT_IP`, `SECURITY_IP_RATE_LIMITER` | absent | present (undeployed security candidate) |
| Routes | `api.trkeebpro.app` (deploy tree) | `api.kumeelalnahab.com` |

| Setting (Production frontend) | Live | Repository |
|---|---|---|
| `API_FALLBACK_ORIGIN` | `https://api.trkeebpro.app` | `https://api.kumeelalnahab.com` |
| `CANONICAL_ORIGIN` | `https://trkeebpro.app` | absent |
| Routes | none declared in the release config (bound in the dashboard) | `kumeelalnahab.com`, `www.kumeelalnahab.com` |

Staging API live `APP_ENABLED=true` and assignment flags `true`; the repository says `false`.

## 3. Domains (verified from public DNS and HTTPS)

| Host | Today |
|---|---|
| `trkeebpro.app`, `www.trkeebpro.app` | RentIT frontend (200) |
| `api.trkeebpro.app` | RentIT API (`/app-status` 200) |
| `staging.trkeebpro.app`, `api-staging.trkeebpro.app` | RentIT Staging (200) |
| `kumeelalnahab.com` | **A different site** ("كميل ال نهاب | الفلسفة والعلم والحوار"); `www` 308 → apex |
| `api.`, `staging.`, `api-staging.kumeelalnahab.com` | No DNS records |

`kumeelalnahab.com` is served by a different Cloudflare account (nameservers
`jule`/`clyde`; `trkeebpro.app` uses `johnathan`/`magali`). The repository's Production
configs still claim it. The Worker custom-domain bindings themselves could not be listed
(no read-only wrangler command; the Cloudflare connector in this session is a different
account) — confirm in the dashboard: Workers & Pages → each Worker → Settings → Domains & Routes.

## 4. Migrations

Repository: 125 committed (to `20261111140000`), **21 uncommitted**. Production history was
reconstructed from `docs/migration-provenance/production-2026-11-04/history-versions.json`
(130 rows captured 2026-11-04) plus the release application records (15 applied since):
**145 expected**. To be confirmed by the owner's SQL Editor export (queries in section 9).

### 4.1 The 21 uncommitted migrations

Live = expected in Production. Every migration applied cleanly in a local, rolled-back replay,
both in version order and in the realistic Production arrival order (Production state first,
then the five not-in-Production migrations, then Additional Works). No late migration redefines
an object that a newer Production migration defines.

| Version / name | Production | Depends on (uncommitted) | Replaces existing objects |
|---|---|---|---|
| 20260921125344 school_operations_foundation | no | — | — (new tables; alters `projects`) |
| 20260921193000 system_owner_project_baseline_adjustment | no | — | — |
| 20261022165650 operational_notification_outbox | **live** | — | — |
| 20261031002951 assignment_policy_foundation | **live** | — | — |
| 20261031005136 assignment_preview_atomic_commit | **live** | 002951 | — |
| 20261031005844 assignment_policy_manager_facts | **live** | 002951, 005136 | create/commit preview |
| 20261031011449 assignment_legacy_writer_guard | **live** | 002951, 005136, 005844 | commit preview, read snapshot |
| 20261031020000 assignment_automation_identity | **live** | 002951, 005136, 005844 | commit preview |
| 20261031160453 assignment_automation_runs | **live** | …, 020000 | commit preview |
| 20261104000100 service_order_canonical_city | **live** | 002951 | — |
| 20261104000200 assignment_city_resolver_compatibility | **live** | 000100 | `resolve_order_city_code` |
| 20261105210334 assignment_operational_qassim_city | **live** | all assignment + 000100 | guard checks, commit core, city resolver |
| 20261106120948 assignment_reactive_automation_fence | **live** | 160453 | `assert_assignment_automation_run` |
| 20261106122558 assignment_revoked_intake_run_recovery | **live** | 020000, 160453 | `claim_assignment_automation_run` |
| 20261107052819 manual_assignment_operational_override | **live** | assignment chain | manual/system-owner commands, guard, run page |
| 20261107054539 zamil_provider_history | **live** | — | — (alters `service_orders`) |
| 20261107120000 assignment_guard_existing_owner_moves | **live** | 002951, 005844, 011449 | `assignment_guard_check_changes` |
| 20261107120100 zamil_export_reconcile | **live** | — | — |
| 20261108150000 internal_completion_team_manager | no | — | `complete_internal_service_order` |
| 20261108170000 service_order_photo_upload_idempotency | no | — | — (alters `service_order_photos`) |
| 20261109090000 kumeeltech_device_account_binding | no | — (table from committed 20260718003000) | — |

### 4.2 Divergences that make timestamp-based application unsafe

1. **Two migrations carry different versions per environment.** Repository (aligned to
   Staging by commit `6a8bfd1`): `20260919225313`, `20260919231838`. Production:
   `20260919230554`, `20260919232943` (same names). `supabase db push` against Production
   would treat the repository versions as new and re-run their DDL.
2. **Seven Production migrations are not in `supabase/migrations/`** (archived byte-exact in
   `docs/migration-provenance/production-2026-11-04/`, untracked): project manual school entry,
   site import additive commit, `kumeel_personal_platform` (unrelated objects), daily manager
   performance report, versioned end-of-day snapshots, timestamp compatibility, expire stale
   push outbox.
3. **Five uncommitted migrations predate migrations already in Production** (two dated
   2026-09-21). A version-ordered tool would consider them "missing" and apply them out of
   order. They are safe in the replay, but must be applied explicitly, one at a time, with
   approval — never by `db push`.
4. Production has the nine assignment migrations (2026-11-06) and four later ones
   (2026-11-06/07) whose files exist only in the working tree.

Rule for every environment: compare the exact `schema_migrations` export with the repository;
apply only named, reviewed files; record each application; never `db push`/`migration up`
against Staging or Production until the histories match.

## 5. Security and configuration risks

| # | Risk | Severity | Status |
|---|---|---|---|
| R1 | Production runs code and migrations that exist only on this disk | Critical | Snapshot taken; commit plan in section 7 |
| R2 | `npm run deploy` (edge-api), `cf:deploy` (frontend) and `deploy:cloudflare` (root) would deploy the stale config to Production: assignment engine off, push key changed, legacy domains | Critical | **Blocked locally** (section 6) pending review |
| R3 | `edge-api/.dev.vars` and the default in `scripts/start-local-backend.mjs` point local development at the Production database | Critical | **Guarded locally** (section 6). `.dev.vars` itself not edited — owner must supply local/Staging values |
| R4 | Customer data tracked in Git since 2026-08-03: `data/data.xlsx` (~600 phone numbers), `data/installation-work-orders.parsed.json`, `data/zamil-installation-report.json`, `data/zamil-installation-report.xlsx` (~210 each). Repository is private | High | Needs owner decision: untrack + ignore, and optionally purge history (destructive, force-push) |
| R5 | Migration version divergence (4.2) | High | Awaiting SQL exports |
| R6 | Production frontend is a patched bundle, not a source build | High | Next frontend release must be a clean build from committed source, verified against live behaviour |
| R7 | Repository Production configs claim `kumeelalnahab.com`, now another account's site | High | Do not deploy from repo config (R2 block); correct config only with approval |
| R8 | 20 customer documents/spreadsheets, invoices and screenshots untracked in the repo root and `data/` | Medium | Add to `.gitignore` (approval) ; never commit |
| R9 | 54 local agent-tool directories and `skills/` untracked | Low | Add to `.gitignore` |
| R10 | Undeployed security candidate (IP rate limiter, password-change gate) mixed with live code | Medium | Separate commit, separate test and release |
| R11 | Recovery snapshot on the same disk; disk 89% full | Medium | Copy off-machine |

No real credentials were found in tracked files: all secret-pattern matches are test
placeholders (14–22 characters) or URL templates; the `.env.example` password is a placeholder.

## 6. Local safety changes prepared for review (uncommitted)

- `edge-api/src/db/supabaseTargetGuard.js` + `db/index.js`: the database adapter refuses the
  Production project unless `SUPABASE_API_MODE=production`, and refuses Staging in production
  mode. Both live Workers already satisfy this (verified from live version metadata).
- `edge-api/scripts/check-dev-target.mjs`: pre-flight for `dev:wrangler`; reads only
  `SUPABASE_URL` from `.dev.vars`. `start-local-backend.mjs` defaults to the local stack
  (`http://127.0.0.1:54321`) and refuses Production. Currently refuses to start, as intended.
- `scripts/block-production-deploy.mjs` wired into `edge-api deploy`, `frontend cf:deploy`
  and root `deploy:cloudflare`. Staging deploy scripts are unaffected.
- Tests: `edge-api/test/supabaseTargetGuard.test.js` (6). Worker suite 1,542/1,542, lint and
  Staging dry-run pass.

## 7. Proposed commit sequence

On a new local branch `recovery/production-source-2026-11` from the current `HEAD` (`b863a7d`);
no push until reviewed. Each commit is built as a snapshot from its parent plus selected
files/lines and must pass the Worker and frontend suites on its own (method used for `b863a7d`).
Where two features cannot be separated without breaking a build, they are committed together
and the description says so.

**A. What Production runs (in deployment order)**
1. `feat(notifications)`: operational notification outbox — migration 20261022165650 + services/tests.
2. `feat(assignment)`: policy engine, atomic preview/commit, manager facts, legacy writer guard,
   automation identity and runs — migrations 20261031* + services, routes, panels, scripts, tests.
3. `feat(assignment)`: canonical city and Qassim resolution — 20261104000100/000200, 20261105210334.
4. `feat(assignment)`: reactive automation fence and revoked-intake recovery — 20261106*.
5. `feat(assignment)`: manual operational override, owner-move guard, reason choices UI — 20261107052819, 20261107120000.
6. `feat(zamil)`: provider history and export reconcile — 20261107054539, 20261107120100.
7. `feat(technician)`: technician workspaces and attention queue (frontend/Worker parts live on 2026-11-07).
8. `docs(migrations)`: commit `docs/migration-provenance/production-2026-11-04/` (archive only,
   not executable) and a version-alias note for the two divergent 2026-09-19 migrations.
   → Checkpoint: build and compare route table and behaviour with the Production deploy tree.

**B. Staging-only and local work**
9. `feat(technician)`: internal completion by team manager, photo-upload idempotency, device
   account binding, OTP/app-status (G1–G8 Staging releases) — 20261108150000, 20261108170000, 20261109090000.
10. `feat(school-operations)`: school operations and system-owner baseline adjustment — 20260921125344, 20260921193000.
11. `feat(reports)`: end-of-day report and selectable PDF (rolled back from Production 2026-11-09).
12. `feat(security)`: IP admission rate limiter, password-change gate (not deployed).
13. `chore(staging)`: Staging gates, workflows, seed/E2E tooling, Zamil simulator worker.
14. `docs`: AGENTS/API/ARCHITECTURE/DATABASE, handoffs, audits (excluding customer data).
15. `chore(safety)`: section 6 guards.

**C. Needs approval (configuration)**
16. `fix(config)`: make the Production sections of both `wrangler.toml` files match live
    (flags, push key, origins, `trkeebpro.app` routes, remove `kumeelalnahab.com`); then lift
    the deploy block. File change only — no deploy.
17. `chore(git)`: `.gitignore` for `data/`, root documents, agent-tool directories, `output/`;
    untrack the four customer-data files (`git rm --cached`, files kept on disk).

**D. Additional Works decisions** (after A–C; separate commits, each tested): per-item photos
with multiple photos per item; keep catalog prices captured at creation on correction, with an
explicit price-change record (original, new, reason, user); restricted VAT administration
that never rewrites existing requests; read-only accounting export for operations managers.
Numbering already satisfies "unique, never reused; gaps allowed".

Not committed: `data/`, invoices, screenshots, agent-tool directories, `output/`, env files,
`.mcp.json`/`.vscode` MCP entries (local editor configuration).

## 8. Actions that require explicit owner approval

1. Creating branch `recovery/production-source-2026-11` and the commits in section 7 (local only).
2. Pushing that branch (and later merging it).
3. Untracking the four customer-data files; separately, whether to purge them from Git history
   (rewrites history, requires force-push and re-clone everywhere).
4. Editing the Production sections of `wrangler.toml` (commit 16) and removing the deploy block.
5. Replacing `edge-api/.dev.vars` values with local or Staging credentials (owner supplies them).
6. Any migration application, repair or history change on Staging; on Production, additionally a
   verified backup and rollback plan.
7. Any Staging deployment (Additional Works rollout) — after A–C and migration verification.
8. Any Production deployment, configuration, route or domain change.
9. Copying the recovery snapshot off this machine (destination of your choice).

## 9. SQL for the owner (run separately per project; read-only)

```sql
-- 1. Columns
select c.ordinal_position, c.column_name, c.data_type
from information_schema.columns c
where c.table_schema = 'supabase_migrations' and c.table_name = 'schema_migrations'
order by c.ordinal_position;

-- 2. All rows, all metadata except SQL text
select to_jsonb(m) - 'statements' as migration,
       case when to_jsonb(m) ? 'statements'
            then jsonb_array_length(coalesce(to_jsonb(m)->'statements', '[]'::jsonb)) end as statement_count,
       case when to_jsonb(m) ? 'statements'
            then md5((to_jsonb(m)->'statements')::text) end as statements_md5
from supabase_migrations.schema_migrations m
order by to_jsonb(m)->>'version';

-- 3. Summary
select count(*) as migrations,
       min(to_jsonb(m)->>'version') as first_version,
       max(to_jsonb(m)->>'version') as last_version
from supabase_migrations.schema_migrations m;
```
