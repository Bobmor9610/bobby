# Installation accounting phase 6 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The accountant runs installation accounting (price rules, exceptions, claims, collections, contractor settlements) from the browser, with a periodic summary and urgent alerts.

**Architecture:** One migration adds read functions, alert settings and a rule preview over the phase 2-5 SQL. A new Worker module `installationRoutes.js` exposes every phase 2-6 RPC under `/api/accounting/installations`, behind the accounting flags plus `INSTALLATION_HTTP_ENABLED`. A React page `InstallationAccounting.jsx` with five sections uses a new repository. A last migration adds four alert kinds to the existing accountant alert claim.

**Tech Stack:** Supabase Postgres (plpgsql, SECURITY INVOKER, service_role grants), Cloudflare Worker (node:test), React (Jest/RTL via `npm run test:ci`).

**Spec:** `docs/superpowers/specs/2026-12-16-installation-accounting-phase6-design.md`

## Global Constraints

- Three PRs in order: 6a = Tasks 1-6, 6b = Tasks 7-11, 6c = Task 12. Each PR leaves `main` green on its own.
- No Production action of any kind. Staging only after owner approval of each push/PR/merge/gate.
- `INSTALLATION_HTTP_ENABLED` and `INSTALLATION_ACCRUALS_ENABLED` are never added to `wrangler.toml`.
- Reads: roles `accountant` and `admin`. Writes and the rule preview: `accountant` only. SQL is the final check (`aw_require_actor`).
- Access requires `AW_V2_HTTP_ENABLED`, `FINANCE_HTTP_ENABLED`, `INSTALLATION_HTTP_ENABLED` = `"true"`; writes also `FINANCE_WRITES_ENABLED`. Installation off → 503 `INSTALLATION_DISABLED`.
- Route ids start with `financeInst`; every route has a row `| METHOD | \`/path/:id\` |` in API.md (drift guard in `edge-api/test/awV2Flags.test.js`).
- Money is a string with two decimals in and out (`moneyText`, `inst_money`); never a JS number.
- Alert thresholds default: reserved 3 days, bank gap 7, exception 7, claim overdue 2; each between 1 and 60.
- Rule preview writes nothing that persists, uses `inst_evaluate`, refuses above 5000 open accruals with `INST_PREVIEW_TOO_LARGE`.
- CSV import body = raw bytes, ≤ `MAX_STATEMENT_BYTES` (5 MB), ≤ `MAX_STATEMENT_LINES` (5000).
- New SQL functions: `security invoker`, `set search_path = ''`, execute revoked from public/anon/authenticated, granted to service_role.
- Logs carry counts and codes only, never database messages or names.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit `frontend/public/pdf/*`.
- Known environmental Worker failures (do not fix here): four `project*` tests (missing `write-excel-file`), two ZATCA SDK tests (BR-KSA-98).

## File map

| File | Responsibility | Task |
|---|---|---|
| `supabase/migrations/20261216160000_installation_accountant_reads.sql` | admin reads, settings, new reads, preview | 1-3 |
| `supabase/tests/installation_accountant_reads.sql` | SQL tests for the above | 1-3 |
| `supabase/tests/run_aw_finance_checks.sh` | add migration to MIGRATIONS | 1 |
| `edge-api/src/db/awFinanceRpc.js` | RPC specs for new functions | 4 |
| `edge-api/src/services/awV2Common.js` | `installation` area, `db.installation` in access, `installationHttp` flag | 4 |
| `edge-api/src/services/installationRoutes.js` | all routes | 5 |
| `edge-api/src/services/awV2Service.js` | compose `installation` routes | 5 |
| `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js` | route table | 5 |
| `edge-api/test/installationRoutes.test.js` | route tests | 5 |
| `API.md`, `DATABASE.md`, `ARCHITECTURE.md` | docs | 6, 12 |
| `frontend/src/repositories/installationAccountingRepository.js` | HTTP client | 7 |
| `frontend/src/hooks/useAwStatus.js` | `installationHttp` | 7 |
| `frontend/src/pages/InstallationAccounting.jsx` | page shell, section switch | 7 |
| `frontend/src/components/installationAccounting/*.jsx` | sections | 7-10 |
| `frontend/src/App.js`, nav | routes and links | 7, 11 |
| `supabase/migrations/20261216180000_installation_alerts.sql`, `supabase/tests/installation_alerts.sql`, `edge-api/src/services/awFinanceAlerts.js` | alerts | 12 |

---

## PR 6a

### Task 1: Admin reads and alert settings

**Files:**
- Create: `supabase/migrations/20261216160000_installation_accountant_reads.sql` (part A, B)
- Create: `supabase/tests/installation_accountant_reads.sql`
- Modify: `supabase/tests/run_aw_finance_checks.sh` (append `20261216160000_installation_accountant_reads.sql` after `20261216140000_...` in `MIGRATIONS`)

**Interfaces:**
- Produces: the ten read functions accept actor roles `accountant` or `admin`; `inst_read_settings(p_actor_user_id bigint) → jsonb {startDate, alertReservedDays, alertBankGapDays, alertExceptionDays, alertClaimOverdueDays, version}`; `inst_save_settings(p_expected_version integer, p_settings jsonb, p_actor_user_id bigint) → same shape`.

- [ ] **Step 1: Write the failing test** (`supabase/tests/installation_accountant_reads.sql`). Fixture: copy the user/role/technician/account setup from `supabase/tests/installation_settlements.sql` lines 1-60 style — users `acc` (accountant), `adm` (admin), `tech` (technician); `fx` temp table; `pg_temp.expect`. Cases:

```sql
-- Every installation read accepts the admin; every command still refuses the admin.
select public.inst_read_exception_groups(pg_temp.id('adm'));
select public.inst_read_claim_overview(pg_temp.id('adm'));
select public.inst_read_bank_imports(pg_temp.id('adm'), 10);
select public.inst_read_open_receipts(pg_temp.id('adm'), null, 10);
select public.inst_read_settlement_overview(pg_temp.id('adm'));
select public.inst_read_contractor_pay(pg_temp.id('m1'), pg_temp.id('adm'), null, 10);
select pg_temp.expect(format('select public.inst_read_claim_overview(%s)', pg_temp.id('tech')), 'AW_ACTOR_INVALID');
select pg_temp.expect(format('select public.inst_set_claim_cycle(%s, ''weekly'', %s)', pg_temp.id('a1'), pg_temp.id('adm')), 'AW_ACTOR_INVALID');
select pg_temp.expect(format('select public.inst_save_settings(1, ''{"alertReservedDays":5}'', %s)', pg_temp.id('adm')), 'AW_ACTOR_INVALID');
-- Catalogue check: no installation command lists admin.
do $$ begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'inst\_%'
             and p.proname not like 'inst\_read\_%' and p.proname not in ('inst_suggest_collection_matches', 'inst_list_price_rules', 'inst_list_accruals')
             and pg_get_functiondef(p.oid) like '%''admin''%') then
    raise exception 'an installation command accepts admin'; end if;
end $$;
-- Settings: defaults, update, version conflict, range.
do $$ declare s jsonb; begin
  s := public.inst_read_settings(pg_temp.id('adm'));
  if (s->>'alertReservedDays', s->>'alertBankGapDays', s->>'alertExceptionDays', s->>'alertClaimOverdueDays') <> ('3', '7', '7', '2')
    then raise exception 'defaults %', s; end if;
  s := public.inst_save_settings((s->>'version')::int, '{"alertReservedDays": 5}', pg_temp.id('acc'));
  if s->>'alertReservedDays' <> '5' or s->>'alertBankGapDays' <> '7' then raise exception 'save %', s; end if;
end $$;
select pg_temp.expect(format('select public.inst_save_settings(1, ''{"alertReservedDays":4}'', %s)', pg_temp.id('acc')), 'INST_VERSION_CONFLICT');
select pg_temp.expect(format('select public.inst_save_settings(2, ''{"alertReservedDays":61}'', %s)', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_save_settings(2, ''{"startDate":"2026-01-01"}'', %s)', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
```

- [ ] **Step 2: Run, expect failure** — `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_accountant_reads.sql` → fails (`AW_ACTOR_INVALID` for admin, or function missing).

- [ ] **Step 3: Write part A and B of the migration**

```sql
-- supabase/migrations/20261216160000_installation_accountant_reads.sql
-- Installation accounting phase 6 (spec 2026-12-16-installation-accounting-phase6-design.md): admin read access,
-- alert settings, the reads behind the accountant screens, and a price rule preview. No money rule changes.

-- A. The admin reads installation data (read-only screens). Each read is redefined from its own current definition
--    with the single actor check widened; the bodies are otherwise unchanged. Commands keep accountant only.
do $$
declare fname text; fid oid; def text; n integer;
  old_check constant text := 'array[''accountant'']'; new_check constant text := 'array[''accountant'', ''admin'']';
begin
  foreach fname in array array['inst_read_exception_groups', 'inst_read_claim_overview', 'inst_read_claim_statement',
    'inst_read_statement_collection', 'inst_read_open_receipts', 'inst_read_bank_imports', 'inst_suggest_collection_matches',
    'inst_read_settlement', 'inst_read_contractor_pay', 'inst_read_settlement_overview'] loop
    select p.oid into strict fid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = fname;
    def := pg_get_functiondef(fid);
    n := (length(def) - length(replace(def, old_check, ''))) / length(old_check);
    if n <> 1 then raise exception 'expected one accountant check in %, found %', fname, n; end if;
    execute replace(def, old_check, new_check);
  end loop;
end;
$$;

-- B. Alert thresholds (days), editable by the accountant.
alter table public.installation_settings
  add column alert_reserved_days integer not null default 3 check (alert_reserved_days between 1 and 60),
  add column alert_bank_gap_days integer not null default 7 check (alert_bank_gap_days between 1 and 60),
  add column alert_exception_days integer not null default 7 check (alert_exception_days between 1 and 60),
  add column alert_claim_overdue_days integer not null default 2 check (alert_claim_overdue_days between 1 and 60);

create or replace function public.inst_settings_json(s public.installation_settings)
returns jsonb language sql immutable security invoker set search_path = '' as $$
  select jsonb_build_object('startDate', s.start_date, 'alertReservedDays', s.alert_reserved_days,
    'alertBankGapDays', s.alert_bank_gap_days, 'alertExceptionDays', s.alert_exception_days,
    'alertClaimOverdueDays', s.alert_claim_overdue_days, 'version', s.version)
$$;

create or replace function public.inst_read_settings(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  return (select public.inst_settings_json(s) from public.installation_settings s);
end;
$$;

-- Only the four alert keys; the start date stays a migration decision.
create or replace function public.inst_save_settings(p_expected_version integer, p_settings jsonb, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare s public.installation_settings%rowtype; k text; v integer;
  keys constant text[] := array['alertReservedDays', 'alertBankGapDays', 'alertExceptionDays', 'alertClaimOverdueDays'];
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' or p_settings = '{}'::jsonb then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(p_settings) loop
    if not k = any(keys) or jsonb_typeof(p_settings->k) <> 'number' then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    v := (p_settings->>k)::numeric;
    if v::numeric <> (p_settings->>k)::numeric or v not between 1 and 60 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  end loop;
  select * into s from public.installation_settings for update;
  if p_expected_version is distinct from s.version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  update public.installation_settings set
    alert_reserved_days = coalesce((p_settings->>'alertReservedDays')::int, alert_reserved_days),
    alert_bank_gap_days = coalesce((p_settings->>'alertBankGapDays')::int, alert_bank_gap_days),
    alert_exception_days = coalesce((p_settings->>'alertExceptionDays')::int, alert_exception_days),
    alert_claim_overdue_days = coalesce((p_settings->>'alertClaimOverdueDays')::int, alert_claim_overdue_days),
    version = version + 1, updated_at = now()
    returning * into s;
  return public.inst_settings_json(s);
end;
$$;
```

At the end of the migration (after Task 3 adds its functions) a single grants block:

```sql
do $$
declare f text;
begin
  foreach f in array array['public.inst_settings_json(public.installation_settings)', 'public.inst_read_settings(bigint)',
    'public.inst_save_settings(integer, jsonb, bigint)'] loop   -- Tasks 2-3 append their signatures here
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
```

Check first whether `installation_settings` has an update guard trigger (`grep -n "installation_settings" supabase/migrations/20261212160000_*.sql`); if a guard refuses updates, the save function is the place that must be allowed — follow the guard's existing exemption pattern rather than dropping it.

- [ ] **Step 4: Run** the test → `ok`. Run regression: `installation_accruals.sql`, `installation_claims.sql`, `installation_collections.sql`, `installation_settlements.sql` → all rc=0.
- [ ] **Step 5: Commit** `feat(installation): admin read access and alert settings (phase 6a)`.

### Task 2: Reads for the screens

**Files:** Modify: the migration (part C), the SQL test.

**Interfaces — Produces:**
- `inst_list_price_rules(p_actor_user_id bigint, p_side text, p_status text, p_after_id bigint, p_limit integer) → {items:[{ruleId, side, workType, customerAccountId, contractorTechnicianId, cityCode, basis, amount, effectiveFrom, sourceReference, autoApprove, status, version, usedCount}], nextCursor}` — id descending, `after` = ids below it, limit 1-200 (default 50).
- `inst_list_accruals(p_actor_user_id bigint, p_filter jsonb, p_after_id bigint, p_limit integer) → {items:[{accrualId, version, side, status, blockReason, workType, sourceKey, cityCode, contractorTechnicianId, customerAccountId, orderReference, executionDate, quantity, amount, pricingSource}], nextCursor}` — only `blocked`/`suggested`; filter keys `side, status, reason, workType, sourceKey, cityCode, contractorTechnicianId` (unknown key → `INST_PAYLOAD_INVALID`; `cityCode: null` matches null); id ascending; limit 1-500 (default 100).
- `inst_read_lookups(p_actor_user_id bigint) → {accounts:[{id, name}], contractors:[{id, name}], bankProfiles:[{id, name, bank, mapping, version}]}`.
- `inst_read_exception_box(p_actor_user_id bigint) → {today, categories:[{kind, count, oldestDate, ageDays}]}` with kinds `blocked_accruals`, `suggested_deductions`, `unallocated_receipts`, `unconfirmed_settlements`, `pending_corrections`, `failed_deliveries` (always all six, count 0 allowed).
- `inst_read_summary(p_actor_user_id bigint, p_from date, p_to date) → {from, to, claimed, collected, paid, deducted, unallocated, bank:{coveredFrom, coveredTo, gaps:[{from, to}], mismatches:[{importId, periodTo, difference}]}, oldestExceptionAgeDays}`. Null dates → last 7 Riyadh days ending today. `p_to < p_from` or span > 366 days → `INST_PAYLOAD_INVALID`.

- [ ] **Step 1: Failing tests** — append to the SQL test. Fixture: two company accounts, contractor `m1`, three orders (blocked `PRICE_MISSING`, suggested, approved), two rules, two bank imports with a gap (Dec 1-5 and Dec 9-12) and one `mismatch`. Assertions:

```sql
do $$ declare r jsonb; begin
  r := public.inst_list_price_rules(pg_temp.id('adm'), 'claim', null, null, 1);
  if jsonb_array_length(r->'items') <> 1 or r->>'nextCursor' is null then raise exception 'rules page %', r; end if;
  r := public.inst_list_price_rules(pg_temp.id('adm'), 'claim', null, (r->>'nextCursor')::bigint, 50);
  if jsonb_array_length(r->'items') <> 1 or r->'nextCursor' <> 'null'::jsonb then raise exception 'rules page 2 %', r; end if;
  r := public.inst_list_accruals(pg_temp.id('acc'), '{"status":"blocked","reason":"PRICE_MISSING"}', null, 100);
  if jsonb_array_length(r->'items') <> 1 or r->'items'->0->>'orderReference' <> 'SO-1' then raise exception 'accruals %', r; end if;
  r := public.inst_list_accruals(pg_temp.id('acc'), '{"status":"approved"}', null, 100);   -- approved is not open
end $$;
```

The last line must raise `INST_PAYLOAD_INVALID` (wrap in `pg_temp.expect`); also `'{"nope":1}'` → `INST_PAYLOAD_INVALID`. Lookups: two accounts by name, `m1` present, a technician with a manager absent. Exception box: `blocked_accruals` count 1 with `ageDays` = `inst_riyadh_today() - created date`; all six kinds present. Summary for Dec 1-14: `claimed` equals the issued statement gross, `collected` equals allocations minus releases, `bank.gaps = [{"from":"2026-12-06","to":"2026-12-08"}]`, `mismatches` length 1.

- [ ] **Step 2: Run** → fails (functions missing).
- [ ] **Step 3: Implement part C**

```sql
-- C. Reads for the accountant screens (accountant and admin).
create or replace function public.inst_list_price_rules(p_actor_user_id bigint, p_side text, p_status text,
  p_after_id bigint, p_limit integer default 50)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 50), 1), 200); items jsonb; last_id bigint; more boolean;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  if (p_side is not null and p_side not in ('claim', 'pay')) or (p_status is not null and p_status not in ('active', 'retired')) then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  with page as (
    select r.* from public.installation_price_rules r
    where (p_side is null or r.side = p_side) and (p_status is null or r.status = p_status)
      and (p_after_id is null or r.id < p_after_id)
    order by r.id desc limit lim + 1)
  select coalesce(jsonb_agg(jsonb_build_object('ruleId', p.id, 'side', p.side, 'workType', p.work_type,
      'customerAccountId', p.customer_account_id, 'contractorTechnicianId', p.contractor_technician_id, 'cityCode', p.city_code,
      'basis', p.basis, 'amount', public.inst_money(p.amount), 'effectiveFrom', p.effective_from, 'sourceReference', p.source_reference,
      'autoApprove', p.auto_approve, 'status', p.status, 'version', p.version,
      'usedCount', (select count(*) from public.installation_accruals a where a.price_rule_id = p.id and a.status in ('suggested', 'approved')))
      order by p.id desc) filter (where p.rn <= lim), '[]'::jsonb),
    min(p.id) filter (where p.rn <= lim), count(*) > lim
    into items, last_id, more
  from (select page.*, row_number() over (order by page.id desc) rn from page) p;
  return jsonb_build_object('items', items, 'nextCursor', case when more then last_id end);
end;
$$;

create or replace function public.inst_list_accruals(p_actor_user_id bigint, p_filter jsonb, p_after_id bigint, p_limit integer default 100)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 100), 1), 500); f jsonb := coalesce(p_filter, '{}'::jsonb);
  items jsonb; last_id bigint; more boolean; k text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  if jsonb_typeof(f) <> 'object' then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(f) loop
    if k not in ('side', 'status', 'reason', 'workType', 'sourceKey', 'cityCode', 'contractorTechnicianId') then
      raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  end loop;
  if f ? 'status' and f->>'status' not in ('blocked', 'suggested') then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  with page as (
    select a.*, coalesce(so.external_order_id::text, '') ref from public.installation_accruals a
    join public.service_orders so on so.id = a.service_order_id
    where a.status in ('blocked', 'suggested')
      and (not f ? 'side' or a.side = f->>'side') and (not f ? 'status' or a.status = f->>'status')
      and (not f ? 'reason' or a.block_reason = f->>'reason') and (not f ? 'workType' or a.work_type = f->>'workType')
      and (not f ? 'sourceKey' or a.source_key = f->>'sourceKey')
      and (not f ? 'cityCode' or a.city_code is not distinct from (f->>'cityCode'))
      and (not f ? 'contractorTechnicianId' or a.contractor_technician_id is not distinct from (f->>'contractorTechnicianId')::bigint)
      and a.id > coalesce(p_after_id, 0)
    order by a.id limit lim + 1)
  select coalesce(jsonb_agg(jsonb_build_object('accrualId', p.id, 'version', p.version, 'side', p.side, 'status', p.status,
      'blockReason', p.block_reason, 'workType', p.work_type, 'sourceKey', p.source_key, 'cityCode', p.city_code,
      'contractorTechnicianId', p.contractor_technician_id, 'customerAccountId', p.customer_account_id, 'orderReference', p.ref,
      'executionDate', p.execution_date, 'quantity', p.quantity,
      'amount', case when p.amount is null then null else public.inst_money(p.amount) end, 'pricingSource', p.pricing_source)
      order by p.id) filter (where p.rn <= lim), '[]'::jsonb),
    max(p.id) filter (where p.rn <= lim), count(*) > lim
    into items, last_id, more
  from (select page.*, row_number() over (order by page.id) rn from page) p;
  return jsonb_build_object('items', items, 'nextCursor', case when more then last_id end);
end;
$$;

create or replace function public.inst_read_lookups(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  return jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name) order by c.legal_name, c.id)
      from public.customer_accounts c where c.kind = 'company' and c.status = 'active'), '[]'::jsonb),
    'contractors', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name, t.id)
      from public.technicians t where t.manager_technician_id is null), '[]'::jsonb),
    'bankProfiles', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'bank', b.bank, 'mapping', b.mapping,
      'version', b.version) order by b.name) from public.finance_bank_import_profiles b), '[]'::jsonb));
end;
$$;

-- One list for the exceptions screen; every kind is present, oldest dates are Riyadh calendar dates.
create or replace function public.inst_read_exception_box(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare today date := public.inst_riyadh_today(); reserved_days integer;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  select alert_reserved_days into reserved_days from public.installation_settings;
  return jsonb_build_object('today', today, 'categories', (select jsonb_agg(jsonb_build_object('kind', k.kind, 'count', k.n,
      'oldestDate', k.oldest, 'ageDays', case when k.oldest is null then null else today - k.oldest end) order by k.ord)
    from (
      select 1 ord, 'blocked_accruals' kind, count(*) n, min((a.created_at at time zone 'Asia/Riyadh')::date) oldest
        from public.installation_accruals a where a.status = 'blocked'
      union all select 2, 'suggested_deductions', count(*), min((d.created_at at time zone 'Asia/Riyadh')::date)
        from public.installation_contractor_deductions d where d.status = 'suggested'
      union all select 3, 'unallocated_receipts', count(*), min(t.value_date)
        from public.finance_bank_transactions t where t.direction = 'in' and t.purpose in ('customer_receipt', 'unknown')
          and public.fin_source_available('bank_transaction', t.id) > 0
      union all select 4, 'unconfirmed_settlements', count(*), min((s.reserved_at at time zone 'Asia/Riyadh')::date)
        from public.installation_settlements s where s.status = 'reserved'
          and (s.reserved_at at time zone 'Asia/Riyadh')::date <= today - reserved_days
      union all select 5, 'pending_corrections', count(*), min((s.issued_at at time zone 'Asia/Riyadh')::date)
        from public.installation_claim_statements s where s.kind = 'regular' and s.status = 'issued'
          and exists (select 1 from public.inst_pending_claim_reversals(s.id))
      union all select 6, 'failed_deliveries', count(*), min((d.created_at at time zone 'Asia/Riyadh')::date)
        from public.installation_claim_deliveries d
        where d.outcome = 'failed' and not exists (select 1 from public.installation_claim_deliveries n
          where n.statement_id = d.statement_id and n.id > d.id)
    ) k));
end;
$$;
```

Before writing kind 6, confirm the column names of `installation_claim_deliveries` (`statement_id`, `created_at`) with `grep -n -A12 "create table public.installation_claim_deliveries" supabase/migrations/20261216100000_*.sql` and adjust.

```sql
create or replace function public.inst_read_summary(p_actor_user_id bigint, p_from date, p_to date)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare t date := coalesce(p_to, public.inst_riyadh_today()); f date := coalesce(p_from, coalesce(p_to, public.inst_riyadh_today()) - 6);
  riyadh text := 'Asia/Riyadh';
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  if t < f or t - f > 366 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  return jsonb_build_object('from', f, 'to', t,
    'claimed', public.inst_money(coalesce((select sum(s.gross_total) from public.installation_claim_statements s
      where s.status = 'issued' and (s.issued_at at time zone riyadh)::date between f and t), 0)),
    'collected', public.inst_money(coalesce((select sum(a.amount) from public.installation_collection_allocations a
      where (a.created_at at time zone riyadh)::date between f and t), 0)),
    'paid', public.inst_money(coalesce((select sum(s.net_total) from public.installation_settlements s
      where s.status = 'paid' and (s.closed_at at time zone riyadh)::date between f and t), 0)),
    'deducted', public.inst_money(coalesce((select sum(s.deduction_total) from public.installation_settlements s
      where s.status in ('paid', 'offset_settled') and (s.closed_at at time zone riyadh)::date between f and t), 0)),
    'unallocated', public.inst_money(coalesce((select sum(public.fin_source_available('bank_transaction', x.id))
      from public.finance_bank_transactions x where x.direction = 'in' and x.purpose in ('customer_receipt', 'unknown')), 0)),
    'bank', jsonb_build_object(
      'coveredFrom', (select min(period_from) from public.finance_bank_imports),
      'coveredTo', (select max(period_to) from public.finance_bank_imports),
      'gaps', coalesce((select jsonb_agg(jsonb_build_object('from', g.prev_to + 1, 'to', g.period_from - 1) order by g.period_from)
        from (select i.period_from, max(i.period_to) over (order by i.period_from, i.id rows between unbounded preceding and 1 preceding) prev_to
              from public.finance_bank_imports i) g where g.period_from > g.prev_to + 1), '[]'::jsonb),
      'mismatches', coalesce((select jsonb_agg(jsonb_build_object('importId', i.id, 'periodTo', i.period_to,
        'difference', public.inst_money(i.balance_difference)) order by i.period_to desc, i.id desc)
        from public.finance_bank_imports i where i.balance_check = 'mismatch'), '[]'::jsonb)),
    'oldestExceptionAgeDays', (select max((c->>'ageDays')::int)
      from jsonb_array_elements(public.inst_read_exception_box(p_actor_user_id)->'categories') c));
end;
$$;
```

Append the five signatures to the grants block.

- [ ] **Step 4: Run** → ok; regression as in Task 1.
- [ ] **Step 5: Commit** `feat(installation): reads for the accountant screens (phase 6a)`.

### Task 3: Price rule preview

**Files:** Modify: the migration (part D), the SQL test.

**Interfaces — Produces:** `inst_preview_price_rule(p_rule jsonb, p_actor_user_id bigint) → {duplicate, resolves:{count, total}, changes:{count, oldTotal, newTotal}, unchanged, sample:[{accrualId, orderReference, status, oldAmount, newAmount}]}`. `p_rule` has the exact keys of `inst_create_price_rule`.

- [ ] **Step 1: Failing test** — fixture of 40 orders for account `a1`, `Installation`, `ac_count` 2, captured with no claim rule (40 blocked `PRICE_MISSING`), plus one suggested accrual for `a2` (must not appear). Then:

```sql
do $$ declare p jsonb; rule jsonb := jsonb_build_object('side', 'claim', 'workType', 'Installation', 'customerAccountId', pg_temp.id('a1'),
  'basis', 'per_unit', 'amount', '150.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'Contract 2026');
  before_rules bigint; before_hash text; r jsonb;
begin
  select count(*) into before_rules from public.installation_price_rules;
  select md5(string_agg(a::text, ',' order by a.id)) into before_hash from public.installation_accruals a;
  p := public.inst_preview_price_rule(rule, pg_temp.id('acc'));
  if p->'resolves' <> '{"count": 40, "total": "12000.00"}'::jsonb or (p->>'duplicate')::boolean then raise exception 'preview %', p; end if;
  if jsonb_array_length(p->'sample') <> 20 then raise exception 'sample %', p; end if;
  -- Nothing persisted.
  if (select count(*) from public.installation_price_rules) <> before_rules
     or (select md5(string_agg(a::text, ',' order by a.id)) from public.installation_accruals a) <> before_hash then
    raise exception 'preview persisted something'; end if;
  -- The real rule and one capture agree with the preview.
  perform public.inst_create_price_rule(rule, gen_random_uuid(), repeat('a', 64), pg_temp.id('acc'));
  perform public.inst_capture_accruals(500);
  if (select (count(*), sum(amount)) from public.installation_accruals where side = 'claim' and customer_account_id = pg_temp.id('a1')
      and status = 'suggested') is distinct from (40::bigint, 12000.00::numeric) then raise exception 'capture differs'; end if;
  -- Same scope and date again: duplicate, no counts.
  p := public.inst_preview_price_rule(rule, pg_temp.id('acc'));
  if not (p->>'duplicate')::boolean then raise exception 'duplicate %', p; end if;
end $$;
select pg_temp.expect(format('select public.inst_preview_price_rule(''{"side":"claim"}'', %s)', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_preview_price_rule(''{}'', %s)', pg_temp.id('adm')), 'AW_ACTOR_INVALID');
```

- [ ] **Step 2: Run** → fails.
- [ ] **Step 3: Implement part D**

```sql
-- D. Preview a price rule: insert it inside a subtransaction, evaluate the open accruals it could price with the same
--    inst_evaluate the sweep uses, keep the result in variables, then roll the subtransaction back. Nothing persists.
create or replace function public.inst_preview_price_rule(p_rule jsonb, p_actor_user_id bigint)
returns jsonb language plpgsql volatile security invoker set search_path = '' set lock_timeout = '3s' as $$
declare result jsonb; open_count integer; a public.installation_accruals; e public.installation_accruals;
  res_n integer := 0; res_t numeric := 0; chg_n integer := 0; chg_old numeric := 0; chg_new numeric := 0; same integer := 0;
  sample jsonb := '[]'::jsonb; ref text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_rule is null or jsonb_typeof(p_rule) <> 'object' or p_rule->>'side' not in ('claim', 'pay')
     or p_rule->>'workType' not in ('Installation', 'Delivery') then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select count(*) into open_count from public.installation_accruals x
    where x.status in ('blocked', 'suggested') and x.side = p_rule->>'side' and x.work_type = p_rule->>'workType';
  if open_count > 5000 then raise exception 'INST_PREVIEW_TOO_LARGE' using errcode = 'PT409'; end if;
  begin
    -- Same validation and insert as the real command (its idempotency key is fresh and rolled back with the rest).
    perform public.inst_create_price_rule(p_rule, gen_random_uuid(), repeat('0', 64), p_actor_user_id, 'preview');
    for a in select x.* from public.installation_accruals x
      where x.status in ('blocked', 'suggested') and x.side = p_rule->>'side' and x.work_type = p_rule->>'workType' order by x.id loop
      e := public.inst_evaluate(a);
      if a.status = 'blocked' and e.status = 'suggested' then res_n := res_n + 1; res_t := res_t + e.amount;
      elsif a.status = 'suggested' and e.status = 'suggested' and e.amount is distinct from a.amount then
        chg_n := chg_n + 1; chg_old := chg_old + a.amount; chg_new := chg_new + e.amount;
      else same := same + 1; continue;
      end if;
      if jsonb_array_length(sample) < 20 then
        select coalesce(so.external_order_id::text, '') into ref from public.service_orders so where so.id = a.service_order_id;
        sample := sample || jsonb_build_object('accrualId', a.id, 'orderReference', ref, 'status', a.status,
          'oldAmount', case when a.amount is null then null else public.inst_money(a.amount) end, 'newAmount', public.inst_money(e.amount));
      end if;
    end loop;
    result := jsonb_build_object('duplicate', false, 'resolves', jsonb_build_object('count', res_n, 'total', public.inst_money(res_t)),
      'changes', jsonb_build_object('count', chg_n, 'oldTotal', public.inst_money(chg_old), 'newTotal', public.inst_money(chg_new)),
      'unchanged', same, 'sample', sample);
    raise exception 'INST_PREVIEW_ROLLBACK' using errcode = 'P0001';
  exception
    when raise_exception then   -- P0001: our rollback marker, or a validation error from inst_create_price_rule
      if sqlerrm = 'INST_PREVIEW_ROLLBACK' then null; else raise; end if;
    when sqlstate 'PT409' then  -- INST_RULE_DUPLICATE is raised with PT409
      if sqlerrm = 'INST_RULE_DUPLICATE' then
        result := jsonb_build_object('duplicate', true, 'resolves', null, 'changes', null, 'unchanged', null, 'sample', '[]'::jsonb);
      else raise;
      end if;
  end;
  return result;
end;
$$;
```

`inst_create_price_rule` raises `INST_RULE_DUPLICATE` with PT409 (phase 2 migration, about line 429), so it has its own handler. The idempotency row written by `aw_idempotency_begin/finish` is inside the subtransaction and is rolled back with it.

Append `public.inst_preview_price_rule(jsonb, bigint)` to the grants block.

- [ ] **Step 4: Run** → ok. **Mutation check:** temporarily replace `raise exception 'INST_PREVIEW_ROLLBACK'` with `null;` → test must fail on "preview persisted something"; restore and `git diff --exit-code` the migration against the committed version after restoring. Second mutation: in `inst_read_summary` change `'collected'` to sum only `kind = 'allocate'` → the summary test (with one release in the fixture) must fail; restore.
- [ ] **Step 5: Commit** `feat(installation): price rule preview (phase 6a)`.

### Task 4: Worker area, flag and RPC specs

**Files:**
- Modify: `edge-api/src/services/awV2Common.js` (AREAS, flagState, access return)
- Modify: `edge-api/src/db/awFinanceRpc.js` (INSTALLATION_RPC)
- Modify: `edge-api/test/awFinanceAdapterContract.test.js`, `edge-api/test/awV2Common.test.js`

**Interfaces — Produces:**
- `AREAS.installation = { http: ["AW_V2_HTTP_ENABLED", "FINANCE_HTTP_ENABLED", "INSTALLATION_HTTP_ENABLED"], writes: "FINANCE_WRITES_ENABLED", off: "INSTALLATION_DISABLED", writesOff: "FINANCE_WRITES_DISABLED" }`; `access` checks every flag in `http` when it is an array (existing areas unchanged).
- `flagState(env).installationHttp` (`env.INSTALLATION_HTTP_ENABLED === "true"`).
- `access(...)` result gains `installation: db.installation`.
- New INSTALLATION_RPC entries: `readSettings: spec("inst_read_settings", ["actorUserId"])`, `saveSettings: spec("inst_save_settings", ["expectedVersion", "settings", "actorUserId"])`, `listPriceRules: spec("inst_list_price_rules", ["actorUserId", "side", "status", "afterId", "limit"])`, `listAccruals: spec("inst_list_accruals", ["actorUserId", "filter", "afterId", "limit"])`, `readLookups: spec("inst_read_lookups", ["actorUserId"])`, `readExceptionBox: spec("inst_read_exception_box", ["actorUserId"])`, `readSummary: spec("inst_read_summary", ["actorUserId", "from", "to"])`, `previewPriceRule: spec("inst_preview_price_rule", ["rule", "actorUserId"])`.

- [ ] **Step 1: Failing tests**

```js
// awV2Common.test.js
test("installation area needs AW, finance and installation flags; writes need finance writes", async () => {
  const runtime = createAwRuntime({ getDatabase: () => ({ awV2: {}, finance: {}, installation: { x: 1 } }), json,
    requireRoles: async () => ({ sub: "5", role: "accountant" }), systemAuthority: null });
  const base = { AW_V2_HTTP_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", INSTALLATION_HTTP_ENABLED: "true" };
  for (const off of Object.keys(base)) {
    await assert.rejects(runtime.access(new Request("https://t/x"), { ...base, [off]: "false" }, { area: "installation", roles: ["accountant"] }),
      (e) => e.code === "INSTALLATION_DISABLED" && e.status === 503);
  }
  const a = await runtime.access(new Request("https://t/x"), base, { area: "installation", roles: ["accountant"] });
  assert.equal(a.installation.x, 1);
  await assert.rejects(runtime.access(new Request("https://t/x"), base, { area: "installation", roles: ["accountant"], write: true }),
    (e) => e.code === "FINANCE_WRITES_DISABLED");
  assert.equal(flagState({ INSTALLATION_HTTP_ENABLED: "true" }).installationHttp, true);
  assert.equal(flagState({}).installationHttp, false);
});
```

Adapter contract: extend the existing installation spec list assertion with the eight new method → function names and their exact parameter lists (read the current test's pattern for phases 2-5 and add the rows).

- [ ] **Step 2: Run** `npm --prefix edge-api test -- --test-name-pattern "installation area"` → FAIL.
- [ ] **Step 3: Implement**

```js
// awV2Common.js
const AREAS = Object.freeze({
  aw: { http: "AW_V2_HTTP_ENABLED", writes: "AW_V2_WRITES_ENABLED", off: "AW_V2_DISABLED", writesOff: "AW_V2_WRITES_DISABLED" },
  finance: { http: "FINANCE_HTTP_ENABLED", writes: "FINANCE_WRITES_ENABLED", off: "FINANCE_DISABLED", writesOff: "FINANCE_WRITES_DISABLED" },
  // Installation screens (phase 6): the accounting switches plus their own; absent from wrangler.toml (the owner turns it on).
  installation: { http: ["AW_V2_HTTP_ENABLED", "FINANCE_HTTP_ENABLED", "INSTALLATION_HTTP_ENABLED"], writes: "FINANCE_WRITES_ENABLED",
    off: "INSTALLATION_DISABLED", writesOff: "FINANCE_WRITES_DISABLED" },
});
export const flagState = (env = {}) => ({
  awHttp: env.AW_V2_HTTP_ENABLED === "true", awWrites: env.AW_V2_WRITES_ENABLED === "true",
  financeHttp: env.FINANCE_HTTP_ENABLED === "true", financeWrites: env.FINANCE_WRITES_ENABLED === "true",
  installationHttp: env.INSTALLATION_HTTP_ENABLED === "true",
});
// in access():
const httpFlags = [].concat(flags.http);
if (httpFlags.some((name) => env?.[name] !== "true")) throw new AwV2Error(flags.off, 503);
// ...
if (area === "installation" && !db?.installation) throw new AwV2Error("AW_V2_UNAVAILABLE", 503);
return { actor, userId, role: actor.role, isOwner, awV2: db.awV2, finance: db.finance, installation: db.installation };
```

Check: `/api/aw/status` returns `flagState(env)` so `installationHttp` reaches the browser with no further change; the existing status test that deep-equals the flag object must be updated to include `installationHttp: false`. `awV2Flags.test.js` asserts the four accounting flags are `"true"` in `wrangler.toml` vars — add an assertion that `INSTALLATION_HTTP_ENABLED` and `INSTALLATION_ACCRUALS_ENABLED` do **not** appear in `wrangler.toml`.

- [ ] **Step 4: Run** `npm --prefix edge-api test` → only the six known failures.
- [ ] **Step 5: Commit** `feat(installation): installation flag area and RPC specs (phase 6a)`.

### Task 5: Worker routes

**Files:**
- Create: `edge-api/src/services/installationRoutes.js`
- Modify: `edge-api/src/services/awV2Service.js` (add `installation: createInstallationRoutes({ runtime })`)
- Modify: `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js`
- Create: `edge-api/test/installationRoutes.test.js`

**Interfaces:**
- Consumes: Task 4 (`area: "installation"`, `a.installation.*`), `prepareBankStatementImport`, `ALRAJHI_DEFAULT_PROFILE`, `MAX_STATEMENT_BYTES` from `bankStatementCsv.js`, `readBoundedBytes` from `awV2Common.js`.
- Produces: `awV2.installation.<name>` handlers named as the route ids without the `financeInst` prefix, lower camel (e.g. id `financeInstSummary` → `awV2.installation.summary`).

- [ ] **Step 1: Failing tests** (`installationRoutes.test.js`), using the `setup()` pattern from `financeRoutes.test.js` but with `getDatabase: () => ({ awV2: store, finance: store, installation: store })` and

```js
const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true",
  INSTALLATION_HTTP_ENABLED: "true" };
```

Required tests (each one `test(...)`):
1. `routes resolve`: for every row of the table below, `matchRoute(path, method).id` equals the id and params parse (`/api/accounting/installations/claims/7/issue` → `{ id: "financeInstClaimIssue", params: { id: "7" } }`).
2. `every read accepts accountant and admin, refuses technician`: loop over the read handlers with a GET request → 200, 200, 403 (`AW_ACTOR_INVALID`).
3. `every write refuses admin`: loop over write handlers with a minimal valid body → admin 403; the store was not called.
4. `installation switch off → 503 INSTALLATION_DISABLED` for one read and one write; `FINANCE_WRITES_ENABLED` off → write 503 `FINANCE_WRITES_DISABLED`, read 200.
5. `actor and idempotency come from the request`: a create-rule call passes `actorUserId: 22`, `idempotencyKey: KEY`, a 64-hex `fingerprint`; a body containing `actorUserId` → 400.
6. `money and dates are strings`: `amount: 150` → 400 `AW_MONEY_FORMAT_INVALID`; `effectiveFrom: "2026-13-01"` → 400.
7. `approve accepts 1-500 items of {id, version}`: 0 items and 501 items → 400 `INST_PAYLOAD_INVALID`; extra key → 400.
8. `accrual list filter is built from the query`: `?side=claim&status=blocked&reason=PRICE_MISSING&cityCode=&cursor=5&limit=20` → `listAccruals` args `{ filter: { side: "claim", status: "blocked", reason: "PRICE_MISSING", cityCode: null }, afterId: 5, limit: 20 }`; `status=approved` → 400 `AW_QUERY_INVALID`.
9. `bank import preview parses raw bytes and writes nothing`: POST Al Rajhi sample bytes (reuse the fixture from `bankStatementCsv.test.js`) to `bankImportPreview` → 200 with `preview.lineCount`; the store saw only `readLookups` when `profileId` is given and nothing when it is not. A body over 5 MB (`content-length` header) → 413 `INST_STATEMENT_TOO_LARGE`.
10. `bank import calls inst_import_bank_statement with the parsed payload`: `importBankStatement` args `{ import: payload, idempotencyKey: KEY, fingerprint, actorUserId: 22, workerRequestId }`; a file with parse errors → 400 `{ code: "INST_STATEMENT_INVALID", errors }` and no import call.
11. `rule create triggers one capture only when INSTALLATION_ACCRUALS_ENABLED is "true"`: with the flag, `ctx.waitUntil` received a promise and the store saw `captureAccruals({ limit: 500 })`; without it, no capture and the response has `repriceAt: "next_sweep"`.
12. `SQL error codes pass through`: store throws `{ code: "PT409", message: "INST_VERSION_CONFLICT" }` → 409 `INST_VERSION_CONFLICT`.

- [ ] **Step 2: Run** `npm --prefix edge-api test -- test/installationRoutes.test.js` → FAIL (module missing).
- [ ] **Step 3: Implement** `installationRoutes.js`:

```js
// edge-api/src/services/installationRoutes.js
// Installation accounting routes (phase 6, spec docs/superpowers/specs/2026-12-16-installation-accounting-phase6-design.md).
// The Worker checks the switches, the exact role, the body shape and every value; SQL re-checks the actor and every money rule.
import { AW_V2_ROLES, AwV2Error, expectedVersion, invalid, isoDate, moneyText, onlyKeys, optionalId, positiveId, readBoundedBytes, text,
  commandFingerprint, workerRequestId } from "./awV2Common.js";
import { cursorFrom, limitFrom } from "./awV2Normalizers.js";
import { ALRAJHI_DEFAULT_PROFILE, MAX_STATEMENT_BYTES, prepareBankStatementImport } from "./bankStatementCsv.js";

const READ = [...AW_V2_ROLES.accountingRead];
const ACC = [...AW_V2_ROLES.accountant];
const SIDES = Object.freeze(["claim", "pay"]);
const WORK_TYPES = Object.freeze(["Installation", "Delivery"]);
const BASES = Object.freeze(["per_unit", "per_order"]);
const OPEN = Object.freeze(["blocked", "suggested"]);
const REASONS = Object.freeze(["ENTITY_UNMAPPED", "CONTRACTOR_UNKNOWN", "QUANTITY_INVALID", "PRICE_MISSING", "PRICE_CONFLICT"]);
const CYCLES = Object.freeze(["weekly", "semimonthly", "monthly"]);
const RULE_ACTIONS = Object.freeze(["retire", "auto_approve_on", "auto_approve_off"]);
const SETTING_KEYS = Object.freeze(["alertReservedDays", "alertBankGapDays", "alertExceptionDays", "alertClaimOverdueDays"]);
const P = "INST_PAYLOAD_INVALID";
const id = (params) => positiveId(params.id, "AW_PAYLOAD_INVALID");
const oneOf = (value, allowed) => (allowed.includes(value) ? value : invalid(P));
const queryOne = (url, name, allowed) => { const v = url.searchParams.get(name); if (v === null || v === "") return null; return allowed.includes(v) ? v : invalid("AW_QUERY_INVALID"); };
const queryId = (url, name) => { const v = url.searchParams.get(name); return v ? positiveId(v, "AW_QUERY_INVALID") : null; };
const queryText = (url, name, max) => { const v = url.searchParams.get(name); if (v === null) return undefined; if (v.length > max) invalid("AW_QUERY_INVALID"); return v === "" ? null : v; };
const queryDate = (url, name) => { const v = url.searchParams.get(name); return v ? isoDate(v) : null; };

export function priceRulePayload(rule) {
  onlyKeys(rule, ["side", "workType", "customerAccountId", "contractorTechnicianId", "cityCode", "basis", "amount", "effectiveFrom",
    "sourceReference", "autoApprove"], P);
  if (rule.autoApprove !== undefined && typeof rule.autoApprove !== "boolean") invalid(P);
  return { side: oneOf(rule.side, SIDES), workType: oneOf(rule.workType, WORK_TYPES), customerAccountId: optionalId(rule.customerAccountId),
    contractorTechnicianId: optionalId(rule.contractorTechnicianId), cityCode: text(rule.cityCode, 40) || null, basis: oneOf(rule.basis, BASES),
    amount: moneyText(rule.amount), effectiveFrom: isoDate(rule.effectiveFrom), sourceReference: text(rule.sourceReference, 200, { required: true }),
    autoApprove: rule.autoApprove === true };
}

export function createInstallationRoutes({ runtime }) {
  const { command, read, handle, access, json } = runtime;
  const c = (method, name, normalize, extra = {}) => command({ area: "installation", roles: ACC, store: "installation", method, command: name, normalize, ...extra });
  const r = (call, roles = READ) => read({ area: "installation", roles, call });
  const actor = (a) => ({ actorUserId: a.userId });

  // Bank statement: raw bytes, parsed in the Worker; the preview writes nothing.
  const statement = (write) => handle(async (request, _params, env) => {
    const a = await access(request, env, { area: "installation", roles: ACC, write });
    const url = new URL(request.url);
    const profileId = queryId(url, "profileId");
    const fileName = (url.searchParams.get("fileName") || "statement.csv").slice(0, 200);
    let profile = ALRAJHI_DEFAULT_PROFILE;
    if (profileId) {
      const found = (await a.installation.readLookups(actor(a)))?.bankProfiles?.find((p) => p.id === profileId);
      if (!found) throw new AwV2Error("INST_PROFILE_NOT_FOUND", 404);
      profile = found.mapping;
    }
    const bytes = await readBoundedBytes(request, MAX_STATEMENT_BYTES, "INST_STATEMENT_TOO_LARGE");
    const prepared = await prepareBankStatementImport({ bytes, fileName, profile, profileId });
    if (!write) return json({ ok: prepared.ok, errors: prepared.errors, warnings: prepared.warnings, preview: prepared.preview }, 200, request, env);
    if (!prepared.ok) return json({ code: "INST_STATEMENT_INVALID", message: "INST_STATEMENT_INVALID", errors: prepared.errors }, 400, request, env);
    const key = runtime.idempotencyKey(request);
    const fingerprint = await commandFingerprint("inst_import_bank_statement", { fileSha256: prepared.payload.fileSha256, profileId });
    const result = await a.installation.importBankStatement({ import: prepared.payload, idempotencyKey: key, fingerprint,
      actorUserId: a.userId, workerRequestId: workerRequestId(request) });
    return json({ ...result, preview: prepared.preview }, 200, request, env);
  });

  // After a new rule, price the open accruals now when automatic capture is on; never turn it on.
  const ruleCreate = c("createPriceRule", "inst_create_price_rule", (b) => (onlyKeys(b, ["rule"], P), { rule: priceRulePayload(b.rule) }), {
    creates: true,
    after: (result, { env, ctx, a }) => {
      if (env?.INSTALLATION_ACCRUALS_ENABLED !== "true") return { ...result, repriceAt: "next_sweep" };
      const work = a.installation.captureAccruals({ limit: 500 }).catch((error) => console.warn("installation reprice failed", { code: String(error?.code || "") }));
      if (ctx?.waitUntil) ctx.waitUntil(work);
      return { ...result, repriceAt: "now" };
    },
  });

  return {
    lookups: r((a) => a.installation.readLookups(actor(a))),
    summary: r((a, _p, url) => a.installation.readSummary({ ...actor(a), from: queryDate(url, "from"), to: queryDate(url, "to") })),
    exceptions: r((a) => a.installation.readExceptionBox(actor(a))),
    exceptionGroups: r((a) => a.installation.exceptionGroups(actor(a))),
    accruals: r((a, _p, url) => {
      const filter = {};
      const side = queryOne(url, "side", SIDES); if (side) filter.side = side;
      const status = queryOne(url, "status", OPEN); if (status) filter.status = status;
      const reason = queryOne(url, "reason", REASONS); if (reason) filter.reason = reason;
      const workType = queryOne(url, "workType", WORK_TYPES); if (workType) filter.workType = workType;
      const sourceKey = queryText(url, "sourceKey", 40); if (sourceKey) filter.sourceKey = sourceKey;
      const cityCode = queryText(url, "cityCode", 40); if (cityCode !== undefined) filter.cityCode = cityCode;
      const contractorTechnicianId = queryId(url, "contractorId"); if (contractorTechnicianId) filter.contractorTechnicianId = contractorTechnicianId;
      return a.installation.listAccruals({ ...actor(a), filter, afterId: cursorFrom(url), limit: limitFrom(url) });
    }),
    accrualsApprove: c("approveAccruals", "inst_approve_accruals", (b) => {
      onlyKeys(b, ["items"], P);
      if (!Array.isArray(b.items) || b.items.length < 1 || b.items.length > 500) invalid(P);
      return { items: b.items.map((i) => (onlyKeys(i, ["id", "version"], P), { id: positiveId(i.id, P), version: expectedVersion(i.version) })) };
    }),
    accrualManualPrice: c("setManualPrice", "inst_set_manual_price", (b, p) => (onlyKeys(b, ["expectedVersion", "basis", "amount", "reason"], P),
      { accrualId: id(p), expectedVersion: expectedVersion(b.expectedVersion), basis: oneOf(b.basis, BASES), amount: moneyText(b.amount),
        reason: text(b.reason, 500, { required: true }) })),
    accrualReleasePay: c("releasePay", "inst_release_pay", (b, p) => (onlyKeys(b, ["reason"], P), { accrualId: id(p), reason: text(b.reason, 500, { required: true }) })),
    priceRules: r((a, _p, url) => a.installation.listPriceRules({ ...actor(a), side: queryOne(url, "side", SIDES),
      status: queryOne(url, "status", ["active", "retired"]), afterId: cursorFrom(url), limit: limitFrom(url) })),
    priceRulePreview: handle(async (request, _params, env) => {
      const a = await access(request, env, { area: "installation", roles: ACC });
      const body = await runtime.readJson(request);
      onlyKeys(body, ["rule"], P);
      return json(await a.installation.previewPriceRule({ rule: priceRulePayload(body.rule), ...actor(a) }), 200, request, env);
    }),
    priceRuleCreate: ruleCreate,
    priceRuleAction: c("updatePriceRule", "inst_update_price_rule", (b, p) => (onlyKeys(b, ["expectedVersion", "action"], P),
      { ruleId: id(p), expectedVersion: expectedVersion(b.expectedVersion), action: oneOf(b.action, RULE_ACTIONS) })),
    entitySourceSave: c("saveEntitySource", "inst_save_entity_source", (b) => (onlyKeys(b, ["sourceKey", "customerAccountId"], P),
      { sourceKey: text(b.sourceKey, 40, { required: true }), customerAccountId: positiveId(b.customerAccountId, P) })),
    settings: r((a) => a.installation.readSettings(actor(a))),
    settingsSave: c("saveSettings", "inst_save_settings", (b) => {
      onlyKeys(b, ["expectedVersion", "settings"], P);
      onlyKeys(b.settings, SETTING_KEYS, P);
      for (const k of Object.keys(b.settings)) if (!Number.isSafeInteger(b.settings[k]) || b.settings[k] < 1 || b.settings[k] > 60) invalid(P);
      return { expectedVersion: expectedVersion(b.expectedVersion), settings: b.settings };
    }),
    claims: r((a) => a.installation.readClaimOverview(actor(a))),
    claim: r((a, p, url) => a.installation.readClaimStatement({ statementId: id(p), ...actor(a), afterAccrualId: cursorFrom(url), limit: limitFrom(url) })),
    claimCollection: r((a, p) => a.installation.readStatementCollection({ statementId: id(p), ...actor(a) })),
    claimCycle: c("setClaimCycle", "inst_set_claim_cycle", (b, p) => (onlyKeys(b, ["cycle"], P), { customerAccountId: id(p), cycle: oneOf(b.cycle, CYCLES) })),
    claimIssue: c("issueClaimStatement", "inst_issue_claim_statement", (b, p) => (onlyKeys(b, ["expectedVersion", "expectedLineCount", "expectedGross"], P),
      { statementId: id(p), expectedVersion: expectedVersion(b.expectedVersion), expectedLineCount: positiveId(b.expectedLineCount, P), expectedGross: moneyText(b.expectedGross) })),
    claimCorrection: c("issueClaimCorrection", "inst_issue_claim_correction", (b, p) => (onlyKeys(b, ["expectedLineCount", "expectedGross"], P),
      { statementId: id(p), expectedLineCount: positiveId(b.expectedLineCount, P), expectedGross: text(b.expectedGross, 20, { required: true }) }), { creates: true }),
    claimInvoice: c("recordClaimInvoice", "inst_record_claim_invoice", (b, p) => (onlyKeys(b, ["expectedVersion", "invoiceNumber"], P),
      { statementId: id(p), expectedVersion: expectedVersion(b.expectedVersion), invoiceNumber: text(b.invoiceNumber, 60, { required: true }) })),
    claimDelivery: c("recordClaimDelivery", "inst_record_claim_delivery", (b, p) => (onlyKeys(b, ["channel", "recipient", "outcome", "note"], P),
      { statementId: id(p), channel: oneOf(b.channel, ["email", "portal", "hand", "whatsapp"]), recipient: text(b.recipient, 200, { required: true }),
        outcome: oneOf(b.outcome, ["sent", "failed"]), note: text(b.note, 500) })),
    claimLineAdjustment: c("recordLineAdjustment", "inst_record_line_adjustment", (b, p) => (onlyKeys(b, ["kind", "amount", "reason"], P),
      { claimLineId: id(p), kind: oneOf(b.kind, ["dispute", "write_off"]), amount: moneyText(b.amount), reason: text(b.reason, 500, { required: true }) })),
    bankImports: r((a, _p, url) => a.installation.readBankImports({ ...actor(a), limit: limitFrom(url) })),
    bankImportPreview: statement(false),
    bankImport: statement(true),
    bankProfileSave: c("saveBankProfile", "inst_save_bank_profile", (b) => (onlyKeys(b, ["name", "bank", "mapping"], P),
      { name: text(b.name, 80, { required: true }), bank: oneOf(b.bank, ["alrajhi", "other"]), mapping: b.mapping && typeof b.mapping === "object" && !Array.isArray(b.mapping) ? b.mapping : invalid(P) })),
    bankReceipts: r((a, _p, url) => a.installation.readOpenReceipts({ ...actor(a), afterId: cursorFrom(url), limit: limitFrom(url) })),
    bankReceiptSuggestions: r((a, p) => a.installation.suggestCollectionMatches({ bankTransactionId: id(p), ...actor(a) })),
    bankAssign: c("assignBankTransaction", "inst_assign_bank_transaction", (b, p) => (onlyKeys(b, ["customerAccountId"], P),
      { bankTransactionId: id(p), customerAccountId: positiveId(b.customerAccountId, P) })),
    bankAllocate: c("allocateCollection", "inst_allocate_collection", (b, p) => {
      onlyKeys(b, ["statementId", "lineIds", "amount"], P);
      if (!Array.isArray(b.lineIds) || b.lineIds.length < 1 || b.lineIds.length > 500) invalid(P);
      return { bankTransactionId: id(p), statementId: positiveId(b.statementId, P), lineIds: b.lineIds.map((x) => positiveId(x, P)), amount: moneyText(b.amount) };
    }),
    settlements: r((a) => a.installation.readSettlementOverview(actor(a))),
    settlement: r((a, p) => a.installation.readSettlement({ settlementId: id(p), ...actor(a) })),
    contractorPay: r((a, p, url) => a.installation.readContractorPay({ contractorTechnicianId: id(p), ...actor(a), afterId: cursorFrom(url), limit: limitFrom(url) })),
    settlementCycle: c("setSettlementCycle", "inst_set_settlement_cycle", (b, p) => (onlyKeys(b, ["cycle"], P), { contractorTechnicianId: id(p), cycle: oneOf(b.cycle, CYCLES) })),
    settlementReserve: c("reserveSettlement", "inst_reserve_settlement", (b, p) => (onlyKeys(b, ["expectedVersion", "expectedLineCount", "expectedNet"], P),
      { settlementId: id(p), expectedVersion: expectedVersion(b.expectedVersion), expectedLineCount: positiveId(b.expectedLineCount, P), expectedNet: text(b.expectedNet, 20, { required: true }) })),
    settlementConfirm: c("confirmSettlementTransfer", "inst_confirm_settlement_transfer", (b, p) => (onlyKeys(b, ["expectedVersion", "bankTransactionId"], P),
      { settlementId: id(p), expectedVersion: expectedVersion(b.expectedVersion), bankTransactionId: positiveId(b.bankTransactionId, P) })),
    settlementCancel: c("cancelSettlement", "inst_cancel_settlement", (b, p) => (onlyKeys(b, ["expectedVersion", "reason"], P),
      { settlementId: id(p), expectedVersion: expectedVersion(b.expectedVersion), reason: text(b.reason, 500, { required: true }) })),
    deductionCreate: c("recordDeduction", "inst_record_deduction", (b) => (onlyKeys(b, ["contractorTechnicianId", "serviceOrderId", "amount", "reason", "reference"], P),
      { contractorTechnicianId: positiveId(b.contractorTechnicianId, P), serviceOrderId: optionalId(b.serviceOrderId), amount: moneyText(b.amount),
        reason: text(b.reason, 500, { required: true }), reference: text(b.reference, 120) }), { creates: true }),
    deductionDecision: c("decideDeduction", "inst_decide_deduction", (b, p) => (onlyKeys(b, ["expectedVersion", "decision", "note"], P),
      { deductionId: id(p), expectedVersion: expectedVersion(b.expectedVersion), decision: oneOf(b.decision, ["approve", "dismiss"]), note: text(b.note, 500) })),
    deductionAdjust: c("adjustDeduction", "inst_adjust_deduction", (b, p) => (onlyKeys(b, ["amount", "reason"], P),
      { deductionId: id(p), amount: text(b.amount, 20, { required: true }), reason: text(b.reason, 500, { required: true }) })),
  };
}
```

Before writing the normalizers, verify each enum and limit against the SQL function it calls (one `grep -n -A20 "function public.<name>"` per command): delivery `channel` values, line adjustment `kind` values, `expectedLineCount` (may be 0 for a correction → use a non-negative integer check), the sign rules of `expectedGross`/`expectedNet`/adjust `amount` (signed text, validate with `/^-?\d{1,10}\.\d{2}$/` instead of `text`), and `text()` max lengths. Where the SQL differs from the sketch above, the SQL wins; record each change in the task report.

Runtime additions this module needs (add to `createAwRuntime` in `awV2Common.js`, exported in its return value): `idempotencyKey` (the existing module function), `readJson: readBoundedJson`, and an optional `after(result, { env, ctx, a })` hook in `command` (called with the handler's `ctx` — change `handle` to pass `(request, params, env, ctx)` through, and routeHandlers to pass `ctx`). Check how `routeHandlers.js` receives `ctx` today (`grep -n "ctx" edge-api/src/routeHandlers.js | head`) and pass it the same way the existing background work does.

Route table to add to `routeMatcher.js` (use `pattern` + `paramNames: ["id"]` exactly like the existing `/api/accounting/payout-batches/:id/transfer` row), and the matching `routeHandlers.js` entries `financeInstX: ({ request, params, env, ctx }) => awV2.installation.x(request, params, env, ctx)`:

| id | method | path |
|---|---|---|
| financeInstLookups | GET | /api/accounting/installations/lookups |
| financeInstSummary | GET | /api/accounting/installations/summary |
| financeInstExceptions | GET | /api/accounting/installations/exceptions |
| financeInstExceptionGroups | GET | /api/accounting/installations/exception-groups |
| financeInstAccruals | GET | /api/accounting/installations/accruals |
| financeInstAccrualsApprove | POST | /api/accounting/installations/accruals/approve |
| financeInstAccrualManualPrice | POST | /api/accounting/installations/accruals/:id/manual-price |
| financeInstAccrualReleasePay | POST | /api/accounting/installations/accruals/:id/release-pay |
| financeInstPriceRules | GET | /api/accounting/installations/price-rules |
| financeInstPriceRulePreview | POST | /api/accounting/installations/price-rules/preview |
| financeInstPriceRuleCreate | POST | /api/accounting/installations/price-rules |
| financeInstPriceRuleAction | POST | /api/accounting/installations/price-rules/:id/actions |
| financeInstEntitySourceSave | POST | /api/accounting/installations/entity-sources |
| financeInstSettings | GET | /api/accounting/installations/settings |
| financeInstSettingsSave | PUT | /api/accounting/installations/settings |
| financeInstClaims | GET | /api/accounting/installations/claims |
| financeInstClaim | GET | /api/accounting/installations/claims/:id |
| financeInstClaimCollection | GET | /api/accounting/installations/claims/:id/collection |
| financeInstClaimCycle | POST | /api/accounting/installations/claims/accounts/:id/cycle |
| financeInstClaimIssue | POST | /api/accounting/installations/claims/:id/issue |
| financeInstClaimCorrection | POST | /api/accounting/installations/claims/:id/correction |
| financeInstClaimInvoice | POST | /api/accounting/installations/claims/:id/invoice |
| financeInstClaimDelivery | POST | /api/accounting/installations/claims/:id/delivery |
| financeInstClaimLineAdjustment | POST | /api/accounting/installations/claim-lines/:id/adjustments |
| financeInstBankImports | GET | /api/accounting/installations/bank/imports |
| financeInstBankImportPreview | POST | /api/accounting/installations/bank/imports/preview |
| financeInstBankImport | POST | /api/accounting/installations/bank/imports |
| financeInstBankProfileSave | POST | /api/accounting/installations/bank/profiles |
| financeInstBankReceipts | GET | /api/accounting/installations/bank/receipts |
| financeInstBankReceiptSuggestions | GET | /api/accounting/installations/bank/receipts/:id/suggestions |
| financeInstBankAssign | POST | /api/accounting/installations/bank/transactions/:id/assign |
| financeInstBankAllocate | POST | /api/accounting/installations/bank/transactions/:id/allocate |
| financeInstSettlements | GET | /api/accounting/installations/settlements |
| financeInstSettlement | GET | /api/accounting/installations/settlements/:id |
| financeInstContractorPay | GET | /api/accounting/installations/contractors/:id/pay |
| financeInstSettlementCycle | POST | /api/accounting/installations/settlements/contractors/:id/cycle |
| financeInstSettlementReserve | POST | /api/accounting/installations/settlements/:id/reserve |
| financeInstSettlementConfirm | POST | /api/accounting/installations/settlements/:id/confirm |
| financeInstSettlementCancel | POST | /api/accounting/installations/settlements/:id/cancel |
| financeInstDeductionCreate | POST | /api/accounting/installations/deductions |
| financeInstDeductionDecision | POST | /api/accounting/installations/deductions/:id/decision |
| financeInstDeductionAdjust | POST | /api/accounting/installations/deductions/:id/adjust |

The static paths `accruals/approve`, `price-rules/preview`, `claims/accounts/:id/cycle`, `settlements/contractors/:id/cycle` must be listed before the `:id` patterns that could swallow them; test 1 covers each. Confirm the route matcher accepts `PUT` (`grep -n '"PUT"' edge-api/src/routeMatcher.js | head -2`); if not, use POST `/settings` and update the spec table.

Request body size and rate limits: the existing `securityGateway` limits apply by route prefix; check that `/api/accounting/installations/bank/imports` is allowed a 5 MB body (`grep -n "accounting" edge-api/src/modules/securityGateway.js`) and add the two import paths to the large-body list the finance file upload uses.

- [ ] **Step 4: Run** `npm --prefix edge-api test` → only the six known failures; `npm --prefix edge-api run lint` → clean.
- [ ] **Step 5: Commit** `feat(installation): accountant Worker routes (phase 6a)`.

### Task 6: Docs and 6a verification

**Files:** Modify: `API.md`, `DATABASE.md`, `ARCHITECTURE.md`.

- [ ] **Step 1:** API.md: a section "Installation accounting (phase 6)" with every route row in the exact format `| METHOD | \`/api/accounting/installations/...\` |` plus a column for role and RPC; state the four flags and `INSTALLATION_DISABLED`. DATABASE.md: "Installation accountant reads, phase 6" — admin reads, the settings columns, the five reads, the preview and why it persists nothing. ARCHITECTURE.md: the `installation` area and its three switches.
- [ ] **Step 2: Full verification**

```bash
for f in installation_accountant_reads installation_settlements installation_collections installation_claims installation_accruals \
  aw_finance_schema aw_finance_commands aw_finance_privileges aw_finance_alerts aw_finance_followup_reads einvoice_persistence; do
  sh supabase/tests/run_aw_finance_checks.sh supabase/tests/$f.sql >/tmp/claude-1000/s/477301621505/scratchpad/$f.log 2>&1; echo "$f rc=$?"; done
sh supabase/tests/aw_finance_concurrency.sh
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run
```

Expected: every SQL file rc=0, concurrency ok, Worker only the six known failures, lint clean, gate 0 failures, dry-run ok, and `grep -c INSTALLATION_ edge-api/wrangler.toml` = 0.
- [ ] **Step 3: Commit** `docs(installation): phase 6a routes and reads`. Stop: PR 6a needs owner approval for push/PR/merge/Staging.

---

## PR 6b

### Task 7: Repository, status flag, page shell and summary bar

**Files:**
- Create: `frontend/src/repositories/installationAccountingRepository.js` (+ `.test.js`)
- Modify: `frontend/src/hooks/useAwStatus.js` (`OFF` gains `installationHttp: false`) and its test
- Create: `frontend/src/pages/InstallationAccounting.jsx` (+ `.test.jsx`)
- Create: `frontend/src/components/installationAccounting/SummaryBar.jsx`, `shared.js`
- Modify: `frontend/src/App.js` (routes)

**Interfaces — Produces:** repository default export with one function per route (names = route handler names in Task 5, e.g. `summary({from, to})`, `accruals(query)`, `approveAccruals(items, key)`, `previewPriceRule(rule)`, `createPriceRule(rule, key)`, `importStatement(file, {profileId}, key)`); each write takes an idempotency key as the last argument, as `financeRepository.js` does. `InstallationAccounting({ section })`, sections `exceptions|rules|claims|collections|settlements`. `shared.js` exports `money(text)` (format a two-decimal string with Arabic/Latin digits per lang, never `Number()` arithmetic) and `useLookups()` (one `lookups()` call per page, names by id).

- [ ] **Step 1: Failing tests**:
  - The repository test calls each function against a mocked `api` client and asserts the method, path and body. Read `frontend/src/repositories/financeRepository.test.js` first and use the same mock. `importStatement` sends the `File` as the body with `Content-Type: text/csv` and the query `profileId`/`fileName`.
  - The page test:
    - (a) the flag is off, so it renders "هذه الشاشة غير مفعّلة بعد." and makes no API call;
    - (b) an admin sees a read-only badge;
    - (c) the summary bar shows coverage, gaps and the oldest age from the mocked `summary`;
    - (d) an unknown section falls back to `exceptions`.
- [ ] **Step 2: Run** `npm --prefix frontend run test:ci -- InstallationAccounting installationAccountingRepository` → FAIL.
- [ ] **Step 3: Implement.**
  - The page follows `FinanceWorkspace.jsx`: `useAwStatus`; `enabled = awHttp && awWrites && financeHttp && installationHttp`; `readOnly = role === 'admin'`; `basePath = readOnly ? '/admin/accounting/installations' : '/accountant/installations'`.
  - It has tab links for the five sections and puts `SummaryBar` above the section.
  - Routes in `App.js`, next to the existing finance routes:

```jsx
<Route path="/accountant/installations" element={<ProtectedRoute allowedRoles={['accountant']}><InstallationAccounting /></ProtectedRoute>} />
<Route path="/accountant/installations/:section" element={<ProtectedRoute allowedRoles={['accountant']}><InstallationAccounting /></ProtectedRoute>} />
<Route path="/admin/accounting/installations/:section" element={<ProtectedRoute allowedRoles={['admin']}><FinanceAdminGate><InstallationAccounting /></FinanceAdminGate></ProtectedRoute>} />
```

  - The section comes from `useParams()`.
  - Arabic copy is the primary language, with English for `lang !== 'ar'`.
- [ ] **Step 4: Run** the tests → PASS. Run `npm --prefix frontend run lint`.
- [ ] **Step 5: Commit** `feat(installation): accountant page shell, summary and client (phase 6b)`.

### Task 8: Exceptions and price rules sections

**Files:** Create `ExceptionsSection.jsx`, `PriceRulesSection.jsx`, `AccrualList.jsx` (+ tests) in `components/installationAccounting/`.

**Behaviour, and one test per bullet:**

- **Exceptions:**
  - Six cards from `exceptions()`, each with its count and age ("منذ N يوم").
  - The blocked-accruals card opens the groups (`exceptionGroups()`). A group opens `AccrualList` filtered by its scope.
- **AccrualList actions:**
  - **"إنشاء قاعدة سعر"** opens the rule form pre-filled with the group's side, work type, account or contractor, and city.
  - **"تسعير يدوي"** opens a form for amount, basis and reason. The reason needs at least 3 characters.
  - **"ربط الجهة"** appears for `ENTITY_UNMAPPED` and calls `saveEntitySource`.
  - **Bulk approve** appears when `status=suggested`: select all on the page (up to 500), then call `approveAccruals`. The result panel lists the approved count and each skipped id with its reason. Skipped items stay visible.
- **Price rules:**
  - The list has side and status filters and pages through `nextCursor`.
  - The create form has a "معاينة" button that calls `previewPriceRule` and shows the counts, totals and the 20-row sample.
  - "حفظ" is disabled until a preview exists for the current field values. Changing any field clears the preview (test: edit the amount after a preview, and "حفظ" is disabled again).
  - A duplicate preview shows "توجد قاعدة بنفس النطاق والتاريخ" and keeps "حفظ" disabled.
  - After saving, a `repriceAt: "now"` reply shows "يجري التسعير الآن"; `"next_sweep"` shows "تُطبّق في الدورة القادمة".
  - Retire and the auto-approve toggle send `expectedVersion`. A 409 reply reloads the list and says the data changed.
- **Admin:** no action buttons in either section (test).

Steps: write the failing tests (RTL, mocked repository) → run, they fail → implement with `useFinanceCommand` for every write (it supplies the idempotency key and the uncertain-result handling; read `frontend/src/components/awFinance/useFinanceCommand.js` first) → tests pass, lint → commit `feat(installation): exceptions and price rules screens (phase 6b)`.

### Task 9: Claims and collections sections

**Files:** Create `ClaimsSection.jsx`, `ClaimStatement.jsx`, `CollectionsSection.jsx` (+ tests).

**Behaviour, and one test per bullet:**

- **Claims overview:**
  - One row per account, with names from `useLookups`. Each row shows the cycle in a select that calls `claimCycle`, the open draft, unbilled count and total with the oldest date, and corrections.
- **Claim statement:**
  - Paged lines; the header shows the count, net, VAT and gross.
  - **"إصدار"** shows a confirmation with the expected count and gross, then sends `expectedVersion`, `expectedLineCount` and `expectedGross` taken from the loaded statement. On 409 `INST_CLAIM_CHANGED` it reloads.
  - Invoice number, delivery (channel, recipient, outcome, note) and correction issue.
  - Line adjustment: kind, amount and reason.
  - A collection panel from `claimCollection`.
- **Collections:**
  - The imports list shows the period, counts, balance check and difference. A mismatch is highlighted.
  - **Import:**
    1. Choose the profile (Al Rajhi by default) and the file.
    2. **"معاينة"** calls `importStatementPreview` and shows the line count, totals in and out, the balances, and the errors with their row numbers.
    3. **"استيراد"** is enabled only after an error-free preview of the same file. It calls `importStatement`, and the result shows new and existing counts.
  - **Open receipts:** a receipt can be assigned to an account. Its suggestions come from `bankReceiptSuggestions`. Allocation is to selected lines of one statement, and the amount defaults to the smaller of the available amount and the selected remaining.
- **Admin:** read-only (test).

Steps as in Task 8. Commit `feat(installation): claims and collections screens (phase 6b)`.

### Task 10: Contractor settlements section

**Files:** Create `SettlementsSection.jsx`, `SettlementFile.jsx`, `DeductionsPanel.jsx` (+ tests).

**Behaviour, and one test per bullet:**

- **Overview:**
  - One row per contractor: the cycle in a select, the awaiting and ready counts, and the open drafts and reservations.
  - The suggested-deductions badge links to the panel.
- **Settlement file** (from `settlement(id)`):
  - The lines are grouped by work type. Each line shows the order reference, the pay amount and price source (rule or manual, with the manual reason), the collection status, the deductions applied to it (amount, reason, source deduction or AW receivable) and the line's net.
  - The footer shows pay total − deductions = net. The test asserts that the footer equals the sum of the line nets, using string-to-halalas arithmetic in `shared.js` (`toHalalas('12.30') === 1230`).
- **Actions:**
  - **"حجز"** shows the expected count and net, then calls `settlementReserve`.
  - **"تأكيد الحوالة"** lists `transferCandidates`, with numberHit candidates first, then calls `settlementConfirm`.
  - **"إلغاء"** requires a reason.
  - A `FIN_*` four-eyes refusal shows: "يجب أن يؤكد التحويل محاسب آخر أو مالك النظام".
- **Deductions:**
  - Record a deduction: contractor, optional order id, amount, reason, reference.
  - Approve or dismiss a suggested deduction. Dismiss needs a note of at least 3 characters.
  - Adjust a deduction: a signed amount and a reason.
- **Pay:** the contractor pay tab (`contractorPay`) lists each accrual's status. A "إفراج" action with a reason is available for `awaiting_collection`.
- **Admin:** read-only (test).

Steps as in Task 8. Commit `feat(installation): contractor settlements screen (phase 6b)`.

### Task 11: Navigation, guides and 6b verification

**Files:** Modify: the accountant and admin navigation (find with `grep -rn "'/accountant/contractors'" frontend/src --include=*.js*`), `frontend/src/data/workspaceGuides.js` (one guide entry for `/accountant/installations`, short how-to), `frontend/src/utils/sectionAccent*` if paths map to accents.

- [ ] **Step 1:** Add the nav entry «محاسبة التركيب» (shown only when `installationHttp` is on). Write a test that hides it when the flag is off.
- [ ] **Step 2: Full verification**

```bash
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
```

All must pass.
- [ ] **Step 3:** Commit `feat(installation): navigation and guide (phase 6b)`. Stop for owner approval of PR 6b.

---

## PR 6c

### Task 12: Installation alerts

**Files:**
- Create: `supabase/migrations/20261216180000_installation_alerts.sql`, `supabase/tests/installation_alerts.sql`; add to `run_aw_finance_checks.sh`
- Modify: `edge-api/src/services/awFinanceAlerts.js`, `edge-api/src/db/awFinanceRpc.js` (`claimInstallationAlerts: spec("inst_claim_installation_alerts", ["limit"])`), `edge-api/test/awFinanceAlerts.test.js`, `DATABASE.md`, `ARCHITECTURE.md`

**Interfaces — Produces:** `inst_claim_installation_alerts(p_limit integer) → {claimed, notified, recipients}`.

- [ ] **Step 1: Failing SQL test.** The fixture has one settlement reserved 4 days ago, the latest import with `period_to` 8 days ago, one blocked accrual created 8 days ago, and one draft claim statement whose `period_end` was 3 days ago. Assertions:
  - The first call claims 4 items, and one notification per active accountant per item is inserted into `operational_notifications`.
  - The second call claims 0.
  - With `alert_reserved_days` = 5 on a fresh fixture, the settlement is not claimed.
  - With no active accountant, nothing is claimed and `recipients` = 0.
  - Read the existing `aw_finance_alerts.sql` test for the notification assertions and copy its style.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
  - Before writing, read `20261209110000_aw_accountant_alerts.sql` in full; the new function must use the same recipient loop and title lookup.
  - The migration has three parts:
    1. Extend the `finance_alert_claims.kind` check, by dropping it and adding it again with the existing kinds plus `'inst_settlement_unconfirmed', 'inst_bank_gap', 'inst_exception_aged', 'inst_claim_overdue'`.
    2. Add the function, modelled on `fin_claim_accountant_alerts`:
       - candidates come from the four conditions in spec §6, with thresholds from `installation_settings`;
       - the subject ids are as in the spec, and `inst_bank_gap` uses the latest import id or 0;
       - it skips candidates already in `finance_alert_claims`;
       - it locks and inserts in (kind, subject_id) order with `on conflict do nothing`;
       - it calls `create_operational_notification(recipient, title, label, 'aw_finance', null, 'accountant')`;
       - the Arabic titles are «تسوية محجوزة بلا تأكيد», «لا كشف بنكي حديث», «استثناء قديم», «مطالبة متأخرة»;
       - the labels are the settlement or statement number, the last covered date, or the exception count, with no names or amounts.
    3. Grants: service_role only.
  - Worker: in `runAwFinanceAlerts`, after the existing claim and inside its own try/catch with the same `SKIPPED_SQLSTATES`, call `finance.claimInstallationAlerts({ limit: AW_FINANCE_ALERT_LIMIT })` only when `env.INSTALLATION_HTTP_ENABLED === "true"`. Add `result.installation = { claimed, notified }` with counts only.
  - Worker tests: the flag off means no call; on means a call with its counts in the result; a `55P03` error is skipped with a warning; any other error is logged by code only and does not stop the invariant step.
- [ ] **Step 4: Verification:** the SQL file plus the regression list from Task 6, the concurrency suite, the Worker test, lint, `staging:gate` and `staging:dry-run`.
- [ ] **Step 5: Commit** `feat(installation): urgent installation alerts (phase 6c)`. Stop for owner approval of PR 6c.

---

## Self-review notes

- **Spec coverage:**
  - §3 admin reads → T1; settings → T1; reads → T2; preview → T3.
  - §4 routes → T4-T5; status flag → T4.
  - §5 screens → T7-T11.
  - §6 alerts → T12.
  - §7 tests → per task; mutations → T3.
  - §8 rollback → flag off; nothing to code.
- **Checks deferred to execution** (each is a grep named in its step, and the SQL or the existing code wins over the sketch):
  - delivery channels, adjustment kinds and signed amounts (T5);
  - `PUT` support in the route matcher (T5);
  - the body-size list in `securityGateway` (T5);
  - a guard trigger on `installation_settings` (T1);
  - the columns of `installation_claim_deliveries` (T2).
