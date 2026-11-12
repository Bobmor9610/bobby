# Tarkeeb Pro Operations Runbook

## Daily Health Check

Run this from the project root:

```bash
npm run ops:health
```

The command checks:

- public API health
- Supabase connectivity and key table counts
- Zamil sync health from `/api/admin/order-sources`
- internal monitoring counters from `/api/admin/monitoring/summary`
- VPS `tarkeeb-zamil-runner.service`

Expected result:

```json
{ "ok": true }
```

If `zamil_sync_health` is `failed` or `stale`, open `/admin/settings`, keep the default Connections tab, then use the Zamil retry/sync button. If the same failure repeats, inspect the VPS logs.

If `monitoring` fails, inspect the returned `countersToday` and `lastCriticalIncident`. The check fails when today's internal monitoring has critical API, Supabase, or Zamil incidents.

The Worker stores lightweight monitoring events in KV for:

- HTTP 500 responses
- Supabase/Postgres-like failures
- technician/customer photo upload failures
- Zamil sync failures
- WhatsApp request failures
- push notification failures
- login failures
- rate limit events

The GitHub `Production SLO Monitor` is the canonical read-only production
watch. It runs hourly and samples the direct API, frontend Service
Binding, Supabase connection, production Queue backlog, and privacy-safe KV
monitoring counters. The one-minute latency window uses 20 samples so p95
represents sustained degradation while p99 still captures a single transient
outlier. It fails on recent critical incidents, new critical
events during the sample, abnormal rate-limit counts, dependency availability
loss, or SLO latency breaches. A failure opens or updates one
`[Alert] Production SLO breach` GitHub issue; the next successful run closes it.
The monitor never deploys, migrates, seeds, writes application data, or changes
Cloudflare resources. Run it manually immediately after a release or incident
when waiting for the next hourly sample is inappropriate.

Every Worker response includes `X-Request-ID` and `Server-Timing`. Preserve the
request ID when reporting an incident so the HTTP completion log,
`auto_assignment_completed`, and any `assignment_push_delivered` or
`assignment_push_failed` Queue event can be correlated without extra database
reads. Automatic-assignment logs include duration plus scanned, assigned,
review, failed, skipped, queued-push, and remaining-candidate counts.

Before a Staging reliability run, execute:

```bash
npm run ops:staging-gate
npm run ops:staging-gate:remote
npm run ops:assignment-gate
```

The GitHub `Staging Resilience Gate` is the canonical bounded soak. It samples
the direct API, frontend Service Binding, database, and Queue backlog while
`APP_ENABLED=false`, then stores only aggregate latency and availability data.
Its default thresholds are 100% successful samples, HTTP p95 at most 750 ms,
HTTP p99 at most 1500 ms, database p95 at most 1000 ms, and Queue backlog at
most 10 messages. It runs at minute 17 every six hours. A failure opens or
updates one `[Alert] Staging SLO breach` GitHub issue with the run URL; the next
successful run closes that issue automatically.

The assignment gate defaults to local Supabase and refuses a remote database
unless it is explicitly declared as Staging with an exact expected hostname.
It also rejects the production Supabase project reference found in the Worker
configuration.

## Supabase Backup

Create a timestamped backup outside git:

```bash
npm run ops:backup
```

Default output:

```text
backups/supabase/supabase-<timestamp>.dump
```

The `backups/` folder is ignored by git. Keep a copy outside this workstation as well.

Restore command shape:

```bash
pg_restore --clean --if-exists --no-owner --no-privileges --dbname "$DATABASE_URL" backups/supabase/<file>.dump
```

Do not restore into production until you have verified the target database URL.

### Staging restore rehearsal

Run the GitHub `Staging Backup Restore Rehearsal` workflow on demand. It is
hard-coded to read from Staging ref `vujcasxqmzltfmstijwu` and to drop/recreate
only `public` in a separately provisioned Restore Lab. The workflow fails
closed unless `SUPABASE_RESTORE_LAB_REF` identifies a project distinct from
both Staging and Production. It verifies that Staging remains locked, runs
database advisors, and passes only when the source and restored table/row
fingerprints match, every restored public table has RLS enabled, linked Auth
identifier counts match, and no restored `auth_user_id` is orphaned. The
rehearsal creates identifier-only, non-login Auth placeholders in the isolated
lab between the data and constraint restore phases; it does not copy emails,
password hashes, sessions, refresh tokens, or recovery tokens.

Required `staging` Environment configuration:

- Secret `SUPABASE_RESTORE_LAB_DB_PASSWORD`.
- Variable `SUPABASE_RESTORE_LAB_REF`, exactly `mmgjclxdzxiwtfdrbdhp`. The
  workflow also pins this target in code and refuses to run if the variable
  differs; ensure the separate lab's database password is stored in the
  protected Environment before dispatching.

The temporary custom-format dump is deleted even after failure and is never an
artifact. Evidence contains only hashes, byte/table counts, timestamps, and
status. This rehearses the application database (`public` schema and data).
It verifies Auth referential integrity but is not a Supabase Auth credential or
session backup. Use a platform database backup for full disaster recovery.
Supabase database backups contain Storage metadata but not the stored object
bytes, so Storage/R2 object recovery needs its own inventory and restore test.

## VPS Runner

Current VPS:

```bash
ssh root@187.127.225.41
```

Service:

```bash
systemctl status tarkeeb-zamil-runner.service --no-pager
journalctl -u tarkeeb-zamil-runner.service -n 120 --no-pager
systemctl restart tarkeeb-zamil-runner.service
```

Secrets are loaded from:

```text
/etc/tarkeeb-zamil-runner.env
```

Do not commit VPS credentials or generated tokens to git.

The isolated Staging runner is intentionally separate from this Production
service. It runs from `/opt/tarkeeb-pro-staging` as
`tarkeeb-zamil-runner-staging.service`, connects only to Supabase ref
`vujcasxqmzltfmstijwu`, and requires the localhost-only synthetic provider
`tarkeeb-zamil-fixture-staging.service`. Verify the deployed runner environment
before use; this repository update does not change the remote VPS service.
Never copy the Production runner env or live Zamil customer payloads into this
Staging path.

## Zamil Sync Operating Model

- Full sync is rare and heavy.
- Smart sync is the normal operating mode.
- Smart sync covers recent created orders, active Zamil statuses, and near task dates.
- Smart sync also reconciles stored WO IDs for yesterday through the configured future task window, so terminal status changes for today's work do not require a Full sync.
- The admin "Smart refresh" action is the safe default. "Full sync" is a separate confirmed action and should be used only for periodic audit or incident recovery.
- The Worker queues sync intent.
- The VPS fetches Zamil and creates import jobs.
- The VPS processes import chunks directly against Supabase.
- The admin settings page shows health, last success, last failure, recent runs, and import progress.

## Incident Response

1. Run `npm run ops:health`.
2. If API fails, check Cloudflare Worker deployment and `/api/health`.
3. If database fails, check Supabase project status and `DATABASE_URL`.
4. If VPS fails, restart `tarkeeb-zamil-runner.service`.
5. If Zamil sync fails, check `/admin/settings` and VPS logs.
6. If monitoring reports `photo_upload_failed`, test a technician photo upload and check Supabase Storage/S3 secrets.
7. If monitoring reports `whatsapp_failed` or `push_failed`, check provider credentials and recent API responses.
8. If monitoring reports repeated `login_failed`, check audit logs for source IP and account target.
9. If imports are stuck, inspect `import_jobs` and `import_job_chunks`.
10. Before manual data repair, run `npm run ops:backup`.

Useful SQL:

```sql
select id, status, fetched_count, valid_count, message, started_at, finished_at
from public.sync_runs
where source_id = 'zamil'
order by started_at desc
limit 10;

select id, status, total_rows, processed_rows, imported_count, created_count, updated_count, skipped_count, last_error
from public.import_jobs
where file_name like 'zamil-source-sync-%'
order by created_at desc
limit 10;
```

## Release Checklist

Before production deploy:

```bash
npm --prefix edge-api test
npm --prefix frontend run build
npm run ops:health
```

After deploy:

```bash
npm run ops:health
```

Keep the frontend and API version IDs in the work log after each production deploy.

The GitHub Production workflow captures both active Worker version IDs before
deployment and automatically restores both when a deployment or smoke check
fails. The supported application rollback is Cloudflare Worker version
rollback; the historical D1 rollback notes apply only to the completed legacy
database cutover and must not be used for the current Supabase runtime. Inspect
the sanitized `production-release-evidence-*` workflow artifact when reviewing
or diagnosing an attempted release.

## Assignment candidate review — 2026-11-05

See [isolated release evidence and rollback sequence](handoffs/2026-11-05-assignment-release-candidate.md). It is not deployment authorization. The all-date city-code guard remains an activation blocker. Public frontend builds generate an empty Excel placeholder without reading local workbooks; actual intake requires authentication.

## Closed Staging candidate — 2026-11-05

The assignment candidate is now deployed with all activation flags closed. See [deployed versions, bootstrap evidence and city-repair plan](handoffs/2026-11-05-assignment-staging-closed-release.md). Authenticated HTTP and scheduler/load evidence on these versions remains pending; the closed-gate request burst does not prove assignment capacity.

## Authenticated assignment rehearsal — 2026-11-05

See [actual UI, concurrency failure/correction, final cleanup and residual risk](handoffs/2026-11-05-assignment-authenticated-staging-rehearsal.md). The latest 501-order/ten-client run passed, but a prior isolated 503 remains unexplained. Staging is closed; Production activation remains unapproved.
