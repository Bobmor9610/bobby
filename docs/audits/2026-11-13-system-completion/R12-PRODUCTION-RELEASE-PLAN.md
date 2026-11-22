# R12 — Production release plan (2026-11-21, read-only; nothing executed)

The owner approved releasing to Production in R12 **with separate approval for each step**. This plan lists those steps. It authorizes none of them.

## 1. Current state (read 2026-11-21)

| | Production | Staging |
|---|---|---|
| Supabase ref | `ebpdlfweiojtqwrragzc` | `vujcasxqmzltfmstijwu` |
| Migration history | 145; latest `20261107120100` | 170 |
| API Worker | `a6302045` (2026-11-07; byte-for-byte rebuildable from `backups/production/worker-a6302045-source/`) | `52628600` (branch `staging/field-guide-2026-11-21`) |
| Frontend Worker | not compared in this pass | `8b7eba47` |
| Backups | daily physical, latest 2026-11-20 22:41 UTC; **PITR off** | — |

Migrations pending for Production (30). From Staging's base `e5d529c`:

- `20261108150000` internal_completion_team_manager
- `20261108170000` service_order_photo_upload_idempotency
- `20261109090000` kumeeltech_device_account_binding
- `20261111120000` accountant_workspace_role (**owner decision 2026-11-14: Production stays off**)
- `20261111130000` additional_works_foundation (**same**)
- `20261111140000` additional_works_commands (**same**)
- `20261112160000` order_site_issues
- `20261113090000` site_issue_notification_labels
- `20261113162751` manual_order_task_date_ownership
- `20261113204556` atomic_import_preview_consumption
- `20261113212513` zamil_capture_ordering_fence (**Zamil writer**)
- `20261113215632` zamil_captured_api_writes (**Zamil writer**)
- `20261114092324` zamil_archive_and_reference_capture (**Zamil writer**)
- `20261114102526` zamil_guard_explicit_non_zamil_sources (**Zamil writer**)
- `20261114104019` non_zamil_internal_direct_closure
- `20261114105052` zamil_identity_capture_leases (**Zamil writer**)
- `20261114105713` zamil_captured_write_bounded_lock (**Zamil writer**)
- `20261114164405` operational_order_archive
- `20261114173133` project_geography_nonretryable_version_conflict
- `20261115085420` internal_order_message_notifications
- `20261115093509` whatsapp_event_integrity
- `20261115100917` whatsapp_send_workflow
- `20261115194026` complaint_operations_owned_workflow
- `20261116081230` customer_interaction_nonretryable_follow_up_conflict
- `20261116093000` project_business_conflicts_nonretryable
- `20261116212606` project_publication_rebinds_execution_facts

Also on Staging:

- `20261112124017` reconcile_push_outbox_expiry_contract
- `20261112124018` preserve_absent_school_import_presence
- `20261112141547` school_import_nonretryable_revision_conflicts
- `20261113120000` field_guide

Not on Staging and not in this release: `20261119120000` order_message_idempotency (repository only).

## 2. Open owner decisions (needed before any Production step)

1. **Additional works and the accountant role.** The 2026-11-14 decision keeps them off in Production. Recommended: apply the schema, keep the flags off.
2. **Zamil writer changes.** The 2026-11-07 lesson: a 60-row Staging batch passed, but Production slowed tenfold at full scale (~10.7k rows). Before Production, run a full-scale synthetic writer test on Staging. Also confirm that only `tarkeeb-zamil-runner.service` runs on the VPS, and how the runner itself is upgraded.
3. **Backup.** There is no PITR. Options:
   - (a) run the database step just after the nightly backup (22:41 UTC = 01:41 Riyadh), in a quiet window;
   - (b) enable PITR (a paid add-on);
   - (c) take a fresh logical dump into the isolated restore lab, which copies Production data and needs explicit approval.
4. **Release window, and who watches** for 30 minutes afterwards.

## 3. Steps, each with its own approval

| # | Step | Where | Rollback |
|---|---|---|---|
| 0 | Re-read live state: both Workers, cron, bindings, custom domains, wrangler config, VPS writers | read-only | — |
| 1 | Build the release candidate from `staging/field-guide-2026-11-21`, using the Production wrangler sections reconciled on 2026-11-13; Worker, frontend and gates; compare variables against live | local | — |
| 2 | Full-scale Zamil writer test on Staging (decision 2) | Staging | Staging rollback |
| 3 | Backup per decision 3, recorded with id and time | Production | — |
| 4 | Apply the 30 migrations in order, in one transaction each, recording history | Production database | restore from step 3 |
| 5 | Deploy the API Worker with `--keep-vars`, preserving the assignment flags; `FIELD_GUIDE_HTTP_ENABLED` and AW flags per decisions | Production | `wrangler rollback` to `a6302045` |
| 6 | Deploy the frontend, built without `.env`, with the Production Supabase URL | Production | rollback to the previous frontend version |
| 7 | Add the monitoring alert cron alongside `*/5` | Production | remove the cron |
| 8 | Read-only smoke test and 30-minute watch; publish the field guide v1 content (after the owner chooses the text) | Production | — |

**Not in this release:** `SECURITY_IP_RATE_LIMITER` / `RATE_LIMIT_IP`, WhatsApp secrets (owner sets them later), and changes to the legacy technician WO routes.

## 4. Owner decisions (2026-11-21)

1. Additional works and accountant: **apply the schema, keep the features off** in Production.
2. Zamil: **full-scale synthetic writer test on Staging first** (~10.7k rows).
3. Backup: run the database step **just after the nightly backup** (22:41 UTC / 01:41 Riyadh), with no PITR and no data copy.
4. Release window and watcher: still open.

## 5. Step 0 — live re-read (2026-11-21, read-only)

- **API** `tarkeeb-pro-edge-api`: `a6302045` (100%), cron `*/5 * * * *` only, domain `api.trkeebpro.app`.
- **Frontend** `tarkeeb-pro-frontend`: `04b07afe` (100%, 2026-11-10), domains `trkeebpro.app` and `www.trkeebpro.app`.
- **Database:** 145 migrations; daily backups; PITR off.
- **Not read:** VPS Zamil writers. This needs SSH and the owner's go-ahead; required before step 2/4.

## 6. Step 1 — release candidate (2026-11-21, local only)

- **Source:** branch `staging/field-guide-2026-11-21` at `978c2c9`. Tests: Worker 1635/1639 (the 4 failures already exist on base `e5d529c`), frontend 776/776.
- **API:** Production dry run 6598.52 KiB; `index.js` sha256 prefix `8eb1de830b600124`.
- **API settings vs live `a6302045`:** every live variable and binding is kept with its exact value; none removed. Added:
  - `ADDITIONAL_WORKS_HTTP_ENABLED=false`, `ADDITIONAL_WORKS_WRITES_ENABLED=false` (per decision 1);
  - `SECURITY_IP_RATE_LIMITER` (600/60) and `RATE_LIMIT_IP=600` (**owner decision needed**).
  - Missing for the guide: `FIELD_GUIDE_HTTP_ENABLED` (without it the guide returns 503 in Production).
  - Cron: `*/5` only; the alert cron is step 7.
- **Frontend:** built without `.env`, with `REACT_APP_API_URL=/api` and the Production Supabase URL. No Staging references in the build. Settings identical to live `04b07afe`; the `INTERNAL_PROXY_SECRET` secret is kept.

## 7. Decision on the IP rate limiter (2026-11-21, delegated to Claude: "the most logical, with a smooth user experience")

`SECURITY_IP_RATE_LIMITER` / `RATE_LIMIT_IP` are **excluded from this release**. Technicians on mobile carrier NAT, and office staff, share public IPs; a per-IP limit of 600/min could block a whole group at shift start. Production keeps its current limiters exactly. The R12 API deploy must remove these two from the Production config (or pass the equivalent) and then re-verify the binding diff is empty apart from the agreed changes. A later separate release needs a shared-IP load test.

## 8. Step 2 — full-scale Zamil rehearsal (in progress)

- **Location:** the isolated restore lab `mmgjclxdzxiwtfdrbdhp` (copy of the Staging `public` schema), not Staging. Reason: `zamil_capture_items` / `zamil_capture_cycles` are immutable and `zamil_source_watermarks` is monotonic, so a Staging run would leave ~10.7k permanent rows and advanced watermarks.
- **Tools:**
  - fixture scale mode, `ZAMIL_STAGING_FIXTURE_SCALE` / `_VARIANT`; IDs from `990100000000`; 6/6 tests pass;
  - `scripts/zamil-scale-rehearsal.mjs`, which refuses anything but the lab, enables the runner's loopback/Staging-API guard, uses no `VPS_AUTOMATION_TOKEN` (no API calls), and samples locks every 2 s.
- **Finding 1 — resolved (VPS read, owner-approved, read-only, 2026-11-21):** Production `tarkeeb-zamil-runner.service` sets `ZAMIL_SYNC_MAX_ROWS=20000` in the unit `Environment=` (not the env file). Nightly full syncs succeed: 2026-11-20 job `import-5a90a845` had 10,845 rows, 22:11 → 00:44 UTC (**~2 h 33 min baseline**).

## 9. VPS read (2026-11-21, read-only; no file, unit or service changed)

- Units: `tarkeeb-zamil-runner.service` (Production, active, `/opt/tarkeeb-pro`) and `tarkeeb-zamil-fixture-staging.service` (synthetic provider, Staging only). No Zamil timers or cron. **One Production writer.** The Staging runner is not running.
- Production env file holds names only: `TARKEEB_API_ORIGIN VPS_AUTOMATION_TOKEN ZAMIL_AUTH_PUBLIC ZAMIL_LOGIN_EMAIL ZAMIL_LOGIN_PASSWORD` (values not read).
- Unit settings: `ZAMIL_IMPORT_RUNNER_ROW_LIMIT=100` (code caps at 25), `MAX_CHUNKS_PER_CYCLE=3`, `POLL_MS=20000`, `ZAMIL_SYNC_CHUNK_SIZE=100`, `FULL_SYNC_INTERVAL_HOURS=24`, `ZAMIL_SYNC_MAX_ROWS=20000`.
- **The Production runner code is older than the candidate:** `zamil-import-runner.mjs`, `zamil-import-batch.mjs` and `zamil-sync-policy.mjs` all differ (prod `52003cc2…`/`5212532f…`/`b68c06c4…`; candidate = Staging copy `5af4eb3d…`/`15e7654e…`/`6e502697…`). **R12 needs an extra step: upgrade the VPS runner code**, in order with the migrations, with the old files kept for rollback.

## 10. Step 2 result — run 1 (inserts) stopped, not representative

- Lab, 10,700 synthetic new orders. In 71 min: 251 rows; chunks 0–4 each needed 2 attempts (~2.5 min each); chunk 5 failed `ASSIGNMENT_WRITE_BUSY` at 11:31 and then nothing moved for ~55 min (cause not seen: runner output was not captured — harness defect). Stopped by Claude.
- **Not representative of Production pace:** round trip from this machine to the lab is ~200 ms; from the VPS to Supabase ~25 ms (~8×). The batch processor commits each writing row in its own transaction, so pace is latency-bound.
- **Real findings:**
  1. `ASSIGNMENT_WRITE_BUSY` occurs with a single writer. The statement guard takes `SHARE ROW EXCLUSIVE NOWAIT` on `service_orders`; likely cause is autovacuum/analyze (`SHARE UPDATE EXCLUSIVE`) during a write burst. Production has had this guard since 2026-10-31; it is retryable.
  2. A failed chunk can stall a job (55 min here). Must be explained before R12.
- **Next:** rerun with runner logs captured and Production pacing (3 chunks / 20 s), ideally from a host with VPS-like latency; then run 2 (updates/unchanged), which matches the real nightly path.

## 11. Step 2 on the VPS (owner-approved temp folder `/root/zamil-rehearsal-r12`, against the lab)

- Harness defects fixed: the runner was spawned without `--loop` (one cycle, then exit; this was the earlier "stall"), and there was no restart after a crash.
- **Finding 2 (real):** a `service_orders` lock conflict (`could not obtain lock on relation "public.service_orders"` → `ASSIGNMENT_WRITE_BUSY`) escapes the runner as an uncaught exception and **kills the process**. After 164 inserts (<10 min) the job stopped. In Production, systemd `Restart=always` / 10 s brings it back. 30 days of logs: 3 BUSY lines and 6 restarts, so Production already lives with this. Recommended fix (separate change, not R12): catch retryable errors in `runCycle` and back off instead of exiting.
- Rerun with a systemd-equivalent restart (10 s) is in progress.
- **Run 1 result (VPS → lab, Production pacing, 10,700 rows, inserts):** completed in **5,998 s (~100 min), 1.8 rows/s**; 10,285 created, 415 unchanged, 0 skipped/failed. 5 runner crashes from Finding 2, each auto-restarted after 10 s with no data loss. No session waited on a lock (max 0, longest wait 0 ms); `service_orders` write lock held in 26% of 2 s samples. Baseline: Production nightly (mostly unchanged rows) ~153 min.
- **Run 2 result (updates, ~30% status changes):** completed in **6,142 s (~102 min), 1.7 rows/s**; 10,700 updated, 0 skipped/failed. 2 crashes (Finding 2), auto-restarted. No lock waits (max 0); `service_orders` write lock held in 27% of samples.
- **Step 2 verdict: passed.** The candidate writer handles ~10.7k rows at Production pacing in ~100 min (faster than the current ~153 min nightly), without blocking other sessions. Evidence: `phase-r04-r12-evidence/r12-2026-11-22/zamil-scale-run{1-inserts,2-updates}.json`.
- **Cleanup:** `/root/zamil-rehearsal-r12` removed from the VPS (lab credential file shredded); `tarkeeb-zamil-runner.service` and the Staging fixture untouched and active. 10,700 synthetic orders remain in the isolated lab only.
- **Added to R12:** step 4b, upgrade the VPS runner code (`zamil-import-runner.mjs`, `zamil-import-batch.mjs`, `zamil-sync-policy.mjs`) right after the migrations, keeping the old files for rollback.

## 12. Owner decisions (2026-11-22)

1. Release window: **right after the nightly backup (22:41 UTC / 01:41 Riyadh)**. Proposed first night: 2026-11-22.
2. Watcher for the 30 minutes after release: **the owner**.
3. Field guide text: owner unsure. Recommendation: publish **Staging v3** (`docs/field-guide/field-guide-update-2026-11-21.json`: the owner's own policy document merged into the existing guide, tested on the phone in ar/en/ur). Until the owner confirms, step 5 deploys with `FIELD_GUIDE_HTTP_ENABLED=false`, so technicians never see an empty guide page; step 8 turns it on and publishes after confirmation.

## 13. Step 3 check (2026-11-22 06:41 UTC, read-only) and a correction

- Production backups: daily physical, latest `2337924501` COMPLETED 2026-11-21 22:41:08 UTC; PITR off. Step 3 proper waits for **tonight's** backup (after 22:41 UTC), per decision 3.
- **Correction to §11:** Production DB is in `ap-northeast-1` (Tokyo). VPS → Tokyo pooler ~225 ms vs VPS → lab (eu-west-1) ~25 ms, so the VPS rehearsal was ~9× closer than Production. "Faster than Production" is **not proven**. Rerunning from the local machine (~200 ms to the lab ≈ Production latency) with the fixed harness and the realistic mix (~30% updates, ~70% unchanged).

## 14. Technician app (2026-11-22, owner: package `app.trkeebpro.technician`; owner holds the signing key)

- Server: `kumeeltechAppStatusService` accepted only `com.example.kumeeltech(.staging)`; the renamed app would get 400 `INVALID_INSTALLATION`. Candidate branch now also accepts `app.trkeebpro.technician(.staging)` (old names kept); test added, 10/10. **The R12 API candidate must be rebuilt** with this change and re-verified on Staging before step 5.
- App (`/home/bob/kumeelTech`, uncommitted): `applicationId` → `app.trkeebpro.technician`; Production flavor `ENABLE_LIVE_API=true`. Signed build and the device test against Production come after R12.
- Not in R12: `20261119120000` order_message_idempotency, so a retried chat send may duplicate. Planned as a small follow-up release.

## 15. Step 3 — fresh logical backup (2026-11-22 07:12 UTC, owner-approved "I approve the backup now")

- `pg_dump -Fc` of Production schemas `public`, `auth`, `storage`, `supabase_migrations` (read-only session; DB 1203 MB; 145 migrations), 301 s.
- File: `backups/production/r12-predeploy-2026-11-22/prod-20261122T0712Z.dump` (gitignored, mode 600, owner `bob`), 190,906,681 bytes, sha256 `2f48ce01d5417eccf55d9caf2b16706fc2b478d21e9535a95f2b1e98d7dd73c5`. TOC 1,606 entries, including data for `service_orders`, `technicians`, `auth.users`, `schema_migrations`.
- This is a Production data copy on the developer machine, by owner approval; delete after the R12 release is confirmed stable.
- **Restore test into the isolated lab: pending.** The lab is in use by the latency rehearsal (§13).
- Physical backup `2337924501` (2026-11-21 22:41 UTC) still available as a second rollback path.

## 16. Owner decision 2026-11-22: Option A, release today, fix runner speed afterwards

- **Why the new runner is ~3× slower at Production latency:** every captured row has `sourceCaptureId`, so `upsertOrder.isNoOp` returns false and **every** row, even unchanged ones, takes the write path: its own transaction, a `service_orders` lock, a capture claim, two lookups, chunk and job updates (~10 round trips × ~225 ms VPS→Tokyo). Measured ~21 rows/min vs ~70 today, so expect a ~8.5 h nightly full sync. **Follow-up (Option B):** one server-side SQL function per chunk.
- **The old runner is incompatible after the migrations:** `guard_zamil_capture_write` raises `ZAMIL_CAPTURE_REQUIRED` for any Zamil insert or provider-field update without a capture claim, and the live runner makes none. So steps 4 and 4b go together; the runner stays stopped between them.
- **The 8.5 h latency test was skipped (owner):** the capture TTL (3600 s) applies only while `capturing`; claims need `sealed` and have no expiry, and runs 1 and 2 (~100 min) completed.
- **IP limiter decision revised:** removing `SECURITY_IP_RATE_LIMITER` would not disable IP admission; the code falls back to a KV limiter (KV get+put per request). Kept the binding and raised it to **3000/60 s** (`RATE_LIMIT_IP=3000`).
- **API candidate rebuilt:** branch worktree + app-package allowlist + limit change; dry run 6598.58 KiB; `index.js` sha256 prefix `57f55dd3f89b164d`; no Staging identifiers. `FIELD_GUIDE_HTTP_ENABLED` absent at top level, so the guide is off (503) until the owner confirms the text.
- **Step 4b file set on the VPS** (`/opt/tarkeeb-pro`), 6 files: changed `scripts/zamil-import-runner.mjs`, `zamil-import-batch.mjs`, `zamil-import-persistence.mjs`, `zamil-sync-policy.mjs`, `edge-api/src/sync/sources/zamil/zamilHistory.js`; new `edge-api/src/sync/sources/zamil/zamilStatusPolicy.js`. Unchanged: `zamilOrderSourceEngine.js` and its deps.
- **Order on release:**
  1. `systemctl stop tarkeeb-zamil-runner`;
  2. step 4 migrations;
  3. back up the 6 files to `/opt/tarkeeb-pro/.r12-rollback/`, copy the new ones, `node --check`;
  4. `systemctl start`;
  5. watch the journal for one smart cycle.

## 17. Step 4 — Production migrations (2026-11-22, owner-approved)

- **Preflight:** the 07:12 dump restored into an isolated local `supabase/postgres:17.6.1.084` container (no network). Counts matched Production exactly (orders 10939, technicians 18, users 29, auth.users 26, archives 4152, 145 migrations, 110 tables, 149 functions). This also proves the dump restores (all but the `sync_run_items`/`import_job_chunks` log data).
- **Findings:**
  - Production carries 7 migrations absent from the repo and Staging (`project_manual_school_entry`, `project_site_import_additive_commit`, `kumeel_personal_platform`, `daily_manager_performance_report`, `versioned_end_of_day_performance_snapshots`, `daily_manager_performance_text_timestamp_compatibility`, `expire_stale_push_outbox`).
  - Two branch migrations (`20260919225313`, `20260919231838`) were already applied in Production under other versions: definitions identical, so recorded only.
  - Two (`20260921125344` school operations, `20260921193000` baseline adjustment) were genuinely missing.
  - R06 failed on the Production copy because the Production-only `commit_project_site_import_legacy` (2 sites) and `manage_project_school` (1 site) still raised 40001. New migration `20261116092900_production_only_project_conflicts_nonretryable` changes only those SQLSTATEs to PT409; it is guarded, preserves ACL/security/search_path, and is a no-op elsewhere. **Not yet applied to Staging (no-op there).**
- **Applied:** 2026-11-22 08:29:59 → 08:33:59 UTC, 30 migrations, one transaction each with `lock_timeout 15s` and the history row in the same transaction; then 2 record-only rows. History 145 → **177**; 0 functions raising 40001; 0 public tables without RLS. Zamil runner stopped before (`inactive`).
- **Advisors:** security has only pre-existing WARNs (pg_graphql exposure of 32/34 old tables, `rls_auto_enable` executable by anon/authenticated, leaked-password protection off); none of the 136 new objects. Performance: new tables only in INFO (`unindexed_foreign_keys` 25, `unused_index` 13; tables still empty).
- **Rollback:** physical backup `2337924501` (2026-11-21 22:41 UTC) or the 07:12 logical dump.

## 18. Steps 4b and 5 (2026-11-22, owner-approved)

- **4b:** 5 runner files backed up to `/opt/tarkeeb-pro/.r12-rollback-20261122/`; `zamilStatusPolicy.js` is new (listed in `NEW-FILES`). 6 files installed, sha256 verified, `node --check` and import ok. Rollback: copy back, remove the new file, restart.
- **5:** API `tarkeeb-pro-edge-api` deployed with `--keep-vars`: **`666a7cb4-aba2-4cec-b635-19fbb500aabc`** (was `a6302045`; rollback `wrangler rollback a6302045-9d65-4aea-b36f-fed76e7dcdb6`). 6598.58 KiB, startup 51 ms; `api.trkeebpro.app`, cron `*/5`, queue producer and consumer unchanged.
- **Smoke:** `/api/health` 200; technician routes 403 without a session; `app-status` allowed for `app.trkeebpro.technician` and `com.example.kumeeltech`, 400 for others; `trkeebpro.app` 200.
- **Side effect:** the app-status smoke upserted one device row (model `r12-smoke`, installation `6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b`). Delete only with owner approval.
- **Runner started:** 0 restarts; first smart job `import-b3126656` (28 rows from 81 fetched) being watched.

## 19. Steps 6 and 7 (2026-11-22, owner-approved "ابدأ")

- **First Production import on the new runner:** smart job `import-b3126656` completed 28/28 (1 created, 3 updated, 24 unchanged, 0 skipped) in ~2.5 min; 0 errors; 0 restarts.
- **6:** frontend built from the branch with no `.env` (`REACT_APP_API_URL=/api`, Production Supabase URL); no Staging ref/API strings (one `staging.trkeebpro.app` entry is the same-origin host allowlist). Deployed `tarkeeb-pro-frontend` **`3299d8dd-dd0a-4ebc-af38-917fe0afa884`** (rollback `04b07afe-d4a5-4040-a48b-cd87877f9b0b`). `trkeebpro.app`, `www` and `/api/health` 200; serving `main.e51d6ffb.js`.
- **7:** `wrangler triggers deploy` added `2-59/10 * * * *` (monitoring alert → in-app admin notification, ≥30 min apart, state in `LICENSE_KV`) alongside `*/5`. Code version unchanged (`666a7cb4`). Rollback: triggers deploy with `*/5` only.

## 20. Field guide published in Production (2026-11-22, owner: "انشر", account 87)

- `publish_field_guide(87,'admin',0,…)` with `docs/field-guide/field-guide-update-2026-11-21.json` (= Staging v3 content): Production **v1**, 14 sections, acknowledgement required, `published_by_user_id=87`, request id `r12-owner-approved-2026-11-22`. Published directly through the RPC (no admin session available to Claude); the RPC enforced role and content validation.
- `FIELD_GUIDE_HTTP_ENABLED="true"` added to the top-level vars; API redeployed with the same code: **`60059c28-ac48-46f4-be99-f0d8bab42ef4`** (first attempt failed transiently, retry succeeded). Rollback for the flag only: `666a7cb4`.

## 21. Zamil fast path release (2026-11-22, owner-approved)

- **Cause:** every captured row took the locked write path (~23 rows/min at 225 ms RTT). Fix `b45a903`: captured unchanged rows are read and claimed in pipelined rounds of up to 25, inside a savepoint, with no table lock. New `claim_zamil_capture_if_unchanged` checks xmin after the claim; 'changed' undoes the claim and falls back to the locked path.
- **Bench** (local Production copy, 225 ms RTT, 300 unchanged rows): old 788 s (23/min), new 60 s (299/min). Real-Postgres fixture: 11 new checks; Zamil and import suites 22/22.
- **Staging:** `20261116092900` (fixed to skip already-converted functions, `commit` above; the strict guard had refused there safely) and `20261122120000` applied; history 170 → 172. Advisors not run for Staging (connector is Production-only; CLI blocked by `config.toml`).
- **Production:** `20261122120000` applied; history 177 → **178**; function backend-only; security advisor unchanged.
- **VPS:** `zamil-import-batch.mjs` and `zamil-import-persistence.mjs` replaced (old copies in `/opt/tarkeeb-pro/.fastpath-rollback-20261122/`), service restarted, 0 restarts.
- **Incident (minor):** an import check (`node -e import(runner)`) ran one runner cycle outside systemd at ~09:58 UTC. Verified no sync run, import job or order update was created in the 15 minutes around it. Use only `node --check` on the runner.
- **Next:** watch the next smart sync and tonight's full sync (baseline 8.5 h estimated; pre-R12 2 h 33 min).

## 22. Correction and merge state (2026-11-22)

- **Correction to §17:** the 7 "Production-only" migrations are on `origin/main` (e.g. `20260923213514_project_manual_school_entry`, `20260923213606_project_site_import_additive_commit`, `20261022225854_expire_stale_push_outbox`; daily-manager ones under other versions), not on this branch. `main` also holds `20261022165650_operational_notification_outbox`, which Production does not have.
- **Additional works enabled in Production** (owner 2026-11-22): API `59203a8c-100c-475c-9940-1c3920416891`; catalog empty; 1 accountant user.
- **Merge into main:** branch 61 ahead, main 74 ahead; `git merge-tree` reports 45 conflicting files (workflows, root docs, API services, frontend, `wrangler.toml`). Production runs this branch, so conflict resolution must keep Production behaviour and migration history exactly as live.
