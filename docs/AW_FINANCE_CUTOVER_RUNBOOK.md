# Additional works accounting phase 1: Staging enablement and Production cut-over

Referenced from `ARCHITECTURE.md` ("Additional works accounting phase 1"). Every Production step below needs its own explicit owner approval; so does the Staging flag flip. Nothing here is automatic. All four flags (`AW_V2_HTTP_ENABLED`, `AW_V2_WRITES_ENABLED`, `FINANCE_HTTP_ENABLED`, `FINANCE_WRITES_ENABLED`) are `"false"` in `edge-api/wrangler.toml` until the owner approves.

## 1. Staging enablement (owner approval for the flag flip and the gate dispatch)

1. Change only `[env.staging.vars]` in `edge-api/wrangler.toml`: the four flags to `"true"`. Leave `[vars]` (Production) at `"false"`. `node ./scripts/validate-staging-config.mjs` must still show `aw_finance_flags_off_in_production` ok.
2. Dispatch the Staging Release Gate on the PR head. It applies any new migration, seeds the `[E2E]` fixtures (accountants, catalog item, company, four `[E2E] AW v2` orders), deploys the Staging API and frontend with the flags, opens the window, runs the E2E suite including the AW specs (`tests/staging-aw-v2-*.spec.js`), and relocks. The AW specs run only when all four Staging flags are `"true"` and `E2E_APP_ENABLED` is `"true"`; they then re-check `GET /api/aw/status`.
3. Read-only checks after the gate:
   - Staging migration parity (`supabase migration list` against ref `vujcasxqmzltfmstijwu`).
   - Supabase security and performance advisors on the Staging ref.
   - `service_role` grants on the new tables and functions.
   - `GET /api/accounting/aw-reports/invariants` returns `ok: true` (needs an open window, or take it from the gate run).
   - `node ./scripts/validate-staging-config.mjs --remote`.
4. Side effects to expect on Staging: November additional-works writes become read-only (`ADDITIONAL_WORKS_LEGACY_READ_ONLY`); the alert cron (`2-59/10`) starts claiming accountant alerts, and at 03:02 Riyadh runs the invariants; Staging stays locked (`APP_ENABLED="false"`) outside windows.

### Leftovers a Staging run may leave

All of it is `[E2E]` data; nothing is deleted by the specs.

- While finance settings are missing on Staging (the supplier profile is not entered), the cancel-after-payout spec stops at `FIN_SETTINGS_MISSING` and cleans up. Each such run leaves: a canceled payout batch, a `canceled_refunded` request, a 115.00 refund, and an unused 100.00 `contractor_payout` bank line (the unmatched outgoing line from the transfer attempt).
- Each successful cancel run leaves one 100.00 contractor receivable.
- A request stuck at `execution_approved` (or a contractor-paid refund) is not cleaned by the specs and fails that family on purpose. An accountant must finish it on `/accountant/requests`, then re-run.

### Manual checks that automation cannot prove

- Inline PDF (ruling R7). The UI fetches the file as a blob and opens a `blob:` URL; the blob document inherits the frontend CSP, which has `object-src 'none'`. As an accountant, upload a PDF proof and open it with «عرض المرفق». If the page is blank, open the file with download instead (do not loosen the CSP without owner approval). Record the result in the PR.
- `FINANCE_FILE_CLEANUP_ENABLED` (ruling R8) stays unset, in Staging and Production, until the owner enables it as a Worker variable. Without it the 03:02 firing logs `files: "disabled"` and still runs the invariants. Keep it off during any database restore.

### Finance rows whose stored file is missing (parked, no automation)

Nothing counts finance rows that point to an R2 object that no longer exists. By hand, an operator lists the keys that SQL expects (read-only, run against the intended project only), then checks each one in the private R2 bucket (`wrangler r2 object head <bucket>/<key>`, or the dashboard):

```sql
select f.id, f.purpose, f.object_key, f.created_at, r.source
from public.finance_files f
join (
  select evidence_file_id as file_id, 'company_approval' as source from public.aw_company_approvals where evidence_file_id is not null
  union all select evidence_file_id, 'bank_transaction' from public.finance_bank_transactions where evidence_file_id is not null
  union all select proof_file_id, 'refund' from public.finance_refunds where proof_file_id is not null
  union all select evidence_file_id, 'receivable_offset' from public.contractor_receivable_offsets where evidence_file_id is not null
) r on r.file_id = f.id
order by f.id;
```

Any key with no object in R2 is a missing file: report it to the owner; do not edit `finance_files` (it is append-only).

## 2. Production cut-over (each step needs its own owner approval)

1. Verified backup of the Production database (restore tested or at least verified complete) before any mutation.
2. Apply the restamped migrations (`20261209*`, in order, after `20261208102000`). Never apply `20261119120000`. Release from `main`.
3. Deploy the Worker and the frontend with all four flags still `"false"`. The new screens show a not-enabled notice; the November additional-works flow is unchanged.
4. The system owner enters the company profile and the accounting settings on `/admin/finance-settings` (no seeded company data).
5. The accountant enters the 15 catalog items.
6. Read-only inventory of November requests since 2026-11-22 and their external invoice references (separate approval).
7. Turn on `AW_V2_HTTP_ENABLED` and `FINANCE_HTTP_ENABLED` so the accountants can rehearse (reads, no writes).
8. Turn on `AW_V2_WRITES_ENABLED` and `FINANCE_WRITES_ENABLED`. This makes the November additional-works writes read-only (catalog writes continue).

### Rollback

Turn the two write flags off (step 8). No data is lost; the November write path resumes only if the owner re-enables it. To also hide the screens, turn the two HTTP flags off. Do not drop tables or revert migrations as a rollback.
