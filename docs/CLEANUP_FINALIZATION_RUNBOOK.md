# Cleanup Finalization Runbook

Date: 2026-05-27

## Status

Not approved for execution.

This runbook is for phase 6 only. It must not be executed until production cutover is stable, rollback risk is accepted, and backup retention is confirmed.

## Entry Gate

Cleanup finalization is blocked until all of these are true:

- Supabase production cutover has completed.
- Production smoke tests have passed.
- The rollback window has ended or the owner approves closing it.
- Final D1 backup/export retention is verified.
- D1 is no longer needed for rollback.
- Owner gives explicit cleanup approval.

## Cleanup Steps

### 1. Remove D1 Bindings

- Remove old D1 bindings from `edge-api/wrangler.toml`.
- Remove any production `DB_PROVIDER=d1` path from deployment configuration.
- Keep an archived copy of the final pre-cleanup configuration in documentation or private backup notes.

### 2. Remove D1-Only Scripts

Only after backup retention is confirmed:

- Remove D1-only migration/export/sync scripts that are no longer used.
- Keep dry-run reports and final cutover reports.
- Keep final D1 backup outside git.

### 3. Remove Deprecated Vercel Material

- Remove archived Vercel files after owner approval.
- Remove Vercel references from active docs.
- Keep only Cloudflare Pages/Workers plus Supabase instructions.

### 4. Remove Production Demo And Local Fallback Paths

- Remove production demo fallback behavior.
- Ensure production API/database failures fail closed.
- Keep local/dev fallbacks only when guarded by explicit development environment flags.

### 5. Update Documentation

Update docs so the active architecture is only:

```text
Cloudflare Pages / Frontend Worker
Cloudflare Worker API
Supabase Postgres
```

Required docs to review:

- `README.md`
- `docs/ARCHITECTURE.md`
- `docs/API.md`
- `docs/DATABASE.md`
- `docs/SUPABASE_MIGRATION.md`
- `docs/DEPLOYMENT.md`
- `docs/DEVELOPMENT.md`

### 6. Final Security Review

Confirm:

- No secrets are committed.
- `.env`, `.wrangler`, `.vercel`, build outputs, and dry-run exports are ignored.
- Supabase service role keys are backend-only.
- `INTERNAL_PROXY_SECRET` is enforced in production.
- Demo/local fallback is disabled in production.
- Auth and workspace roles still work after cleanup.

### 7. Final Performance Review

Confirm:

- Dashboard and orders queries have the required Postgres indexes.
- API endpoints do not rely on D1-specific SQL.
- Excel import has size limits and failure handling.
- Notifications queries are indexed and bounded.
- Maps UI does not block core order workflows.

## Exit Criteria

Cleanup is complete only when:

- Active docs mention Cloudflare + Supabase only.
- D1 bindings are removed from active production config.
- D1-only scripts are removed or archived after retention approval.
- Deprecated Vercel material is removed or explicitly archived as historical.
- Security review passes.
- Performance review passes.
- Owner approves the final cleanup report.
