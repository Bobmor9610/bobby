# Additional works accounting phase 1: Staging enablement and Production cut-over

Referenced from `ARCHITECTURE.md` ("Additional works accounting phase 1"). Every Production step below needs its own explicit owner approval; so does the Staging flag flip. Nothing here is automatic. All four flags (`AW_V2_HTTP_ENABLED`, `AW_V2_WRITES_ENABLED`, `FINANCE_HTTP_ENABLED`, `FINANCE_WRITES_ENABLED`) are `"true"` in `[env.staging.vars]` since PR 7 (owner approval 2026-12-11) and in Production `[vars]` since 2026-12-12 (owner approval; Production steps 1-6 done that day).

## 1. Staging enablement (owner approval for the flag flip and the gate dispatch)

1. Change only `[env.staging.vars]` in `edge-api/wrangler.toml`: the four flags to `"true"`. At the time `[vars]` (Production) stayed `"false"`. `node ./scripts/validate-staging-config.mjs` must show `aw_finance_flags_together_in_production` ok.
2. Run the read-only privilege pre-check below against the Staging ref. Then dispatch the Staging Release Gate on the PR head. It applies any new migration, seeds the `[E2E]` fixtures (accountants, catalog item, company, four `[E2E] AW v2` orders), deploys the Staging API and frontend with the flags, opens the window, runs the E2E suite including the AW specs (`tests/staging-aw-v2-*.spec.js`), and relocks. The AW specs run only when all four Staging flags are `"true"` and `E2E_APP_ENABLED` is `"true"`; they then re-check `GET /api/aw/status`.
3. Read-only checks after the gate:
   - Staging migration parity (`supabase migration list` against ref `vujcasxqmzltfmstijwu`).
   - Supabase security and performance advisors on the Staging ref.
   - `service_role` grants on the new tables and functions, and the post-apply queries of the privilege pre-check below.
   - `GET /api/accounting/aw-reports/invariants` returns `ok: true` (needs an open window, or take it from the gate run).
   - `node ./scripts/validate-staging-config.mjs --remote`.
4. Side effects to expect on Staging: November additional-works writes become read-only (`ADDITIONAL_WORKS_LEGACY_READ_ONLY`); the alert cron (`2-59/10`) starts claiming accountant alerts, and at 03:02 Riyadh runs the invariants; Staging stays locked (`APP_ENABLED="false"`) outside windows.

### Read-only privilege pre-check (Staging, then Production with its own approval)

Every accounting function is `security invoker` and runs as `service_role`, so a privilege that a superuser has and `service_role` lacks fails only in a deployed environment (gate run 48857248485: 42501 on `finance_bank_transactions`). Run these read-only queries in the target project before the migrations are applied (Staging before the gate, Production before step 2 of section 2):

```sql
-- 1. Identity tables: every command reads them through aw_require_actor. Expect t, t, t.
select has_table_privilege('service_role', 'public.users', 'SELECT'),
       has_table_privilege('service_role', 'public.user_workspace_roles', 'SELECT'),
       has_table_privilege('service_role', 'public.technicians', 'SELECT');
-- 2. Default privileges that new tables inherit (context for 1; the accounting migrations revoke and grant explicitly).
select defaclrole::regrole, defaclobjtype, defaclacl from pg_default_acl where defaclnamespace = 'public'::regnamespace;
-- 3. Append-only triggers cannot be bypassed by service_role. Expect f, f, t.
select has_parameter_privilege('service_role', 'session_replication_role', 'SET'),
       (select rolsuper from pg_roles where rolname = 'service_role'),
       current_setting('server_version_num')::int >= 150000;
```

**Warning:** if query 1 returns any `f`, stop. No migration grants `SELECT` on these tables to `service_role`; hosted Supabase is expected to provide it, and the local stack does not (the local check `supabase/tests/aw_finance_privileges.sql` reports this as a warning and grants it only inside its rolled-back run). Every accounting command would fail with 42501. Ask the owner whether to add an explicit grant migration; do not grant by hand.

After `20261212090000` is applied (read-only). Expect t, t, f, f, t:

```sql
select has_any_column_privilege('service_role', 'public.finance_bank_transactions', 'UPDATE'),
       has_any_column_privilege('service_role', 'public.aw_external_invoices', 'UPDATE'),
       has_table_privilege('service_role', 'public.finance_bank_transactions', 'UPDATE'),
       has_table_privilege('service_role', 'public.finance_supplier_profiles', 'UPDATE, DELETE, TRUNCATE, MAINTAIN'),
       (select prosrc like '%pg_advisory_xact_lock%' and regexp_replace(prosrc, '--[^\n]*', '', 'g') !~* '\mlock\s+table\M' from pg_proc
         where oid = 'public.fin_save_supplier_profile(jsonb,uuid,text,bigint,text)'::regprocedure);
```

### Leftovers a Staging run may leave

All of it is `[E2E]` data; nothing is deleted by the specs.

- Normal outcome: Staging has two active `[E2E]` accountants, so a second accountant confirms the payout (Rule 7 in `fin_confirm_payout_transfer`) and the cancel-after-payout spec completes. Each successful cancel run leaves one open 100.00 contractor receivable.
- Rare case: only if the single `finance_settings` row was deleted (the first migration inserts it with a payout owner threshold of 0.00), the confirmation returns `FIN_SETTINGS_MISSING`. The spec then annotates, stops and cleans up, leaving a canceled payout batch, a `canceled_refunded` request, a 115.00 refund and an unused 100.00 `contractor_payout` bank line. The supplier profile does not cause this code; it only affects receipt PDFs.
- Ready payables pile up on the E2E contractor and are never paid out: 100.00 (individual), 100.00 (discount) and 700.00 (company) per successful run, each with its matched bank line. No invariant breaks, but the accountant alert cron (every 10 minutes) may notify the E2E accountants about them.
- A request stuck at `execution_approved` (or a contractor-paid refund) is not cleaned by the specs and fails that family on purpose. An accountant must finish it on `/accountant/requests`, then re-run.

### Manual checks that automation cannot prove

- Inline PDF (ruling R7). The UI fetches the file as a blob and opens a `blob:` URL; the blob document inherits the frontend CSP, which has `object-src 'none'`. As an accountant, upload a PDF proof and open it with «عرض المرفق». If the page is blank, open the file with download instead (do not loosen the CSP without owner approval). Record the result in the PR.
- `FINANCE_FILE_CLEANUP_ENABLED` (ruling R8) stays unset, in Staging and Production, until the owner enables it as a Worker variable. Without it the 03:02 firing logs `files: "disabled"` and still runs the invariants. Keep it off during any database restore.

### Finance rows whose stored file is missing (parked, no automation)

Nothing counts finance rows that point to an R2 object that no longer exists. By hand, an operator lists the keys that SQL expects (read-only, run against the intended project only), then checks each one in the private R2 bucket (`wrangler r2 object head <bucket>/<key>`, or the dashboard):

```sql
begin transaction read only;
select f.id, f.purpose, f.object_key, f.created_at,
       coalesce(string_agg(r.source, ',' order by r.source), 'unreferenced') as referenced_by
from public.finance_files f
left join (
  select evidence_file_id as file_id, 'company_approval' as source from public.aw_company_approvals where evidence_file_id is not null
  union all select evidence_file_id, 'bank_transaction' from public.finance_bank_transactions where evidence_file_id is not null
  union all select proof_file_id, 'refund' from public.finance_refunds where proof_file_id is not null
  union all select evidence_file_id, 'receivable_offset' from public.contractor_receivable_offsets where evidence_file_id is not null
) r on r.file_id = f.id
group by f.id, f.purpose, f.object_key, f.created_at
order by f.id;
rollback;
```

Run it only against the intended project (Staging ref `vujcasxqmzltfmstijwu`, Production ref `ebpdlfweiojtqwrragzc`, each with its own approval). Check each key in that environment's private finance R2 bucket (`FILES_BUCKET`: Production `rentit-files`, Staging `rentit-files-staging`; never cross them). Rows shown as `unreferenced` are files that nothing points to yet (for example an upload not attached).

Any key with no object in R2 is a missing file: report it to the owner; do not edit `finance_files` (it is append-only).

## 2. Production cut-over (each step needs its own owner approval)

1. Verified backup of the Production database (restore tested or at least verified complete) before any mutation. Run the read-only privilege pre-check (section 1) against Production and stop on any unexpected value.
2. Run `supabase db push --dry-run` against Production first. (Done 2026-12-12: the CLI refuses because five Production history versions have no repository file, see `docs/audits/2026-11-04-assignment-migration-reconciliation.md`; the pending list was compared from `supabase_migrations.schema_migrations` instead and the files applied with psql, one transaction each plus a history row, without repairing history.) The pending list must be exactly these sixteen files (fifteen `20261209*` files, then `20261212090000`), in this order, and nothing else (any other pending file needs its own approval; `20261119120000` must never appear; release from `main`):
   `20261209090000_aw_finance_parties.sql`, `20261209091000_aw_requests.sql`, `20261209092000_aw_finance_ledger.sql`, `20261209093000_aw_helpers.sql`, `20261209093500_fin_party_commands.sql`, `20261209094000_aw_pricing_commands.sql`, `20261209094500_aw_buyer_commands.sql`, `20261209095000_fin_collection_commands.sql`, `20261209095500_fin_settlement_commands.sql`, `20261209100000_aw_execution_commands.sql`, `20261209100500_aw_billing_commands.sql`, `20261209101000_fin_payout_commands.sql`, `20261209101500_aw_finance_reads.sql`, `20261209110000_aw_accountant_alerts.sql`, `20261209111000_fin_phase1_followup_reads.sql`, `20261212090000_fin_service_role_lock_grants.sql` (row-lock grants for `service_role`; without it the remittance match and allocation commands fail with 42501).
   Then apply them (owner approval for the apply itself).
3. Deploy the Worker and the frontend with all four flags still `"false"`. The new screens show a not-enabled notice; the November additional-works flow is unchanged.
4. Read-only inventory of November requests since 2026-11-22 and their external invoice references (separate approval).
5. Optional, API-only rehearsal: turn on only `AW_V2_HTTP_ENABLED` and `FINANCE_HTTP_ENABLED`. The screens stay hidden (they need `awWrites` too), so this shows nothing in the UI; use it only to read the API.
6. Turn on all four flags together (`AW_V2_HTTP_ENABLED`, `AW_V2_WRITES_ENABLED`, `FINANCE_HTTP_ENABLED`, `FINANCE_WRITES_ENABLED`). The screens appear for accountants and admins. The November additional-works writes become read-only (catalog writes continue).
7. Immediately after step 6: the system owner enters the company profile and the payout owner threshold on `/admin/finance-settings` (the page and its save routes need the flags, so this cannot come earlier), and the accountant enters the 15 catalog items. Never insert these rows directly in the database. The settings row already exists with a payout owner threshold of 0.00. While there is only one active accountant and the threshold is 0.00, every payout batch fails closed with `FIN_OWNER_CONFIRMATION_REQUIRED` until the system owner confirms it or sets the threshold; with two or more active accountants a different accountant confirms. `FIN_SETTINGS_MISSING` appears only if the settings row was deleted. Until the company profile exists, receipt PDFs cannot be issued.

### Rollback

Turn the two write flags off (step 6). No data is lost; the November write path resumes only if the owner re-enables it. To also hide the screens, turn the two HTTP flags off. Do not drop tables or revert migrations as a rollback.

## 3. Follow-ups (deferred)

- Workspace guide for `/admin/accounting/*`: today it resolves to the `admin-home` guide. Add a flag-neutral `admin-accounting` entry in a later change.
