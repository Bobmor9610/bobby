# Zamil copper claims Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A technician records copper bought for a Zamil order. The accountant follows the claim with Zamil to a final decision. The reimbursement enters the contractor's settlement as an addition, and approved claims are billed to Zamil on a separate copper invoice.

**Architecture:**
- **Database.** One migration adds the claim tables, the copper invoice tables and the settlement additions table. It also redefines four settlement functions: the guard, reserve, cancel and read. Net becomes pay + additions − deductions.
- **Worker.** A new area `copper` adds the switch `INSTALLATION_COPPER_ENABLED`. A new module, `copperRoutes.js`, serves the technician and accountant routes.
- **Screens.** A section on the technician's order, a section «النحاس» in «محاسبة التركيب», and additions in the settlement file.

**Tech Stack:** Supabase Postgres (plpgsql, SECURITY INVOKER, service_role grants), Cloudflare Worker (node:test), React (Jest via `npm run test:ci`, DOM helpers in `frontend/src/components/installationAccounting/testUi.js`).

**Spec:** `docs/superpowers/specs/2026-12-17-zamil-copper-claims-design.md`

## Global Constraints

- **PRs.** Two PRs in order: A = Tasks 1-6 (SQL + Worker + docs), B = Tasks 7-10 (screens). Each leaves `main` green.
- **Environments.** No Production action of any kind. Staging only after owner approval of each push, PR, merge and gate.
- **Switch.** `INSTALLATION_COPPER_ENABLED` is never added to `wrangler.toml`. Copper routes need `AW_V2_HTTP_ENABLED`, `FINANCE_HTTP_ENABLED`, `INSTALLATION_HTTP_ENABLED` and `INSTALLATION_COPPER_ENABLED` = `"true"`. Writes also need `FINANCE_WRITES_ENABLED`. With the switch off, routes return 503 `INSTALLATION_COPPER_DISABLED`.
- **Roles.** The technician records and cancels their own `recorded` claims only. The accountant does every other write. Reads are for the accountant and admin. A technician reads only claims they recorded. SQL is the final check (`aw_require_actor`).
- **Money.** Money is a two-decimal string in and out (`aw_parse_money`, `inst_money`, `moneyText`), never a JS number. Metres use `numeric(8,2)`, `0 < meters ≤ 500`. The receipt is `0 < x ≤ 100000.00`.
- **Reasons.** A reason is 3-500 characters after trim, required for `partial` and `rejected` final outcomes.
- **Contractor.** The reimbursed contractor is the pay accrual's `contractor_technician_id` for the order, or `aw_contractor_for_technician(service_orders.technician_id)` when there is no pay accrual. Null → `INST_COPPER_NO_CONTRACTOR`.
- **Zamil account.** The account is the claim accrual's `customer_account_id` for the order, or `installation_entity_sources.customer_account_id` for the order's source key (`inst_order_qualification`). Null → `INST_COPPER_NO_ACCOUNT`. Only orders where `provider_id = 'zamil' or order_source_code = 'zamil'` may carry a copper claim (`INST_COPPER_NOT_ZAMIL`).
- **VAT.** The copper invoice VAT rate is `installation_settings.vat_rate`, copied into the invoice when it is created.
- **SQL function rules.** New functions are `security invoker` with `set search_path = ''`. Execute is revoked from public/anon/authenticated and granted to service_role. Commands use `aw_idempotency_begin/finish` except reads.
- **Logging.** Logs carry counts and codes only.
- **Commits.** Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never commit `frontend/public/pdf/*`.
- **Known failures.** Do not fix these Worker failures here: four `project*` tests (missing `write-excel-file`) and two ZATCA SDK tests.

## File map

| File | Responsibility | Task |
|---|---|---|
| `supabase/migrations/20261218100000_installation_copper_claims.sql` | tables, commands, settlement changes, invoices, reads | 1-4 |
| `supabase/tests/installation_copper_claims.sql` | SQL tests | 1-4 |
| `supabase/tests/run_aw_finance_checks.sh` | add the migration to MIGRATIONS | 1 |
| `edge-api/src/db/awFinanceRpc.js` | `COPPER_RPC` specs | 5 |
| `edge-api/src/db/supabaseAdapter.js` | `db.copper` store | 5 |
| `edge-api/src/services/awV2Common.js` | area `copper`, flag `installationCopper` | 5 |
| `edge-api/src/services/copperRoutes.js` | technician and accountant routes | 5 |
| `edge-api/src/services/awV2Service.js`, `edge-api/src/routeMatcher.js`, `edge-api/src/routeHandlers.js` | route table | 5 |
| `edge-api/test/copperRoutes.test.js` | route tests | 5 |
| `API.md`, `DATABASE.md`, `ARCHITECTURE.md` | docs | 6, 10 |
| `frontend/src/repositories/copperClaimsRepository.js` | HTTP client | 7 |
| `frontend/src/components/copper/TechnicianCopperSection.jsx` | technician order section | 7 |
| `frontend/src/components/installationAccounting/CopperSection.jsx`, `CopperClaimPanel.jsx`, `CopperInvoicePanel.jsx` | accountant section | 8-9 |
| `frontend/src/components/installationAccounting/SettlementFile.jsx` | additions | 10 |

---

## PR A

### Task 1: Claim tables, record and cancel

**Files:**
- Create: `supabase/migrations/20261218100000_installation_copper_claims.sql`
- Create: `supabase/tests/installation_copper_claims.sql`
- Modify: `supabase/tests/run_aw_finance_checks.sh` (append the migration after `20261217120000_installation_settlement_read_sources.sql`)

**Interfaces — Produces:**
- `inst_copper_order_parties(p_order_id bigint) returns table (contractor_technician_id bigint, customer_account_id bigint)`
- `inst_record_copper_claim(p_service_order_id bigint, p_meters text, p_receipt_amount text, p_receipt_file_id bigint, p_note text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`, which returns `{claimId, status, version}`.
- `inst_cancel_copper_claim(p_claim_id bigint, p_expected_version integer, p_reason text, p_actor_user_id bigint) returns jsonb`.

- [ ] **Step 1: Write the failing SQL test.** The header and fixtures follow `supabase/tests/installation_settlements.sql` (same `pg_temp.expect`, `pg_temp.id`, `fx` table).
  - Fixtures:
    - users: `acc` (accountant), `adm` (admin), `tech` (technician) and `tech2` (another technician);
    - a contractor technician row, with `tech` as its team member;
    - a Zamil order `z1` (`provider_id = 'zamil'`, `technician_id` = tech's technician, `work_type = 'Installation'`, `status = 'completed'`) whose source key is mapped in `installation_entity_sources` to a customer account `zacct`;
    - a non-Zamil order `n1`;
    - one `finance_files` row of purpose `copper_receipt` uploaded by `tech`.
  - Assertions:

```sql
-- record: the technician on the order records; returns status recorded
select public.inst_record_copper_claim(pg_temp.id('z1'), '12.50', '300.00', pg_temp.id('rcpt'), 'pipe 1/4+1/2',
  gen_random_uuid(), repeat('a', 64), pg_temp.id('tech')) ->> 'status' = 'recorded' as ok \gset
\if :ok \else \echo 'record failed' \quit \endif
insert into fx select 'c1', id from public.installation_copper_claims where service_order_id = pg_temp.id('z1');
-- refusals
select pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''b'',64), %s)',
  pg_temp.id('n1'), pg_temp.id('rcpt'), pg_temp.id('tech')), 'INST_COPPER_NOT_ZAMIL');
select pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''c'',64), %s)',
  pg_temp.id('z1'), pg_temp.id('rcpt'), pg_temp.id('tech2')), 'INST_COPPER_NOT_YOURS');
select pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''0.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''d'',64), %s)',
  pg_temp.id('z1'), pg_temp.id('rcpt'), pg_temp.id('tech')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''e'',64), %s)',
  pg_temp.id('z1'), pg_temp.id('rcpt'), pg_temp.id('adm')), 'AW_ACTOR_INVALID');
-- parties resolved
select (select contractor_technician_id from public.installation_copper_claims where id = pg_temp.id('c1')) = pg_temp.id('contractor') as ok \gset
\if :ok \else \echo 'contractor not resolved' \quit \endif
-- cancel by the technician while recorded, then cancel again refused
select public.inst_cancel_copper_claim(pg_temp.id('c1'), 1, 'recorded by mistake', pg_temp.id('tech')) ->> 'status' = 'cancelled' as ok \gset
\if :ok \else \echo 'cancel failed' \quit \endif
select pg_temp.expect(format('select public.inst_cancel_copper_claim(%s, 2, ''again please'', %s)', pg_temp.id('c1'), pg_temp.id('tech')),
  'INST_COPPER_STATE');
```

- [ ] **Step 2: Run** `bash supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_copper_claims.sql`. Expected: FAIL, `function public.inst_record_copper_claim(...) does not exist`.
- [ ] **Step 3: Implement.** Start the migration file with:

```sql
-- supabase/migrations/20261218100000_installation_copper_claims.sql
-- Zamil copper claims (docs/superpowers/specs/2026-12-17-zamil-copper-claims-design.md).
-- Codes: INST_COPPER_NOT_ZAMIL, INST_COPPER_NOT_YOURS, INST_COPPER_NO_CONTRACTOR, INST_COPPER_NO_ACCOUNT, INST_COPPER_NOT_FOUND,
--   INST_COPPER_STATE, INST_COPPER_FINAL, INST_COPPER_BILLED, INST_COPPER_INVOICE_STATE, INST_PAYLOAD_INVALID, INST_VERSION_CONFLICT.
set lock_timeout = '5s';

alter table public.finance_files drop constraint finance_files_purpose_check;
alter table public.finance_files add constraint finance_files_purpose_check
  check (purpose in ('company_approval', 'bank_proof', 'refund_proof', 'offset_proof', 'copper_receipt'));

create table public.installation_copper_claims (
  id bigint generated always as identity primary key,
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  meters numeric(8,2) not null check (meters > 0 and meters <= 500),
  receipt_amount numeric(12,2) not null check (receipt_amount > 0 and receipt_amount <= 100000),
  receipt_file_id bigint not null references public.finance_files(id) on delete restrict,
  note text not null default '' check (length(note) <= 500),
  status text not null default 'recorded'
    check (status in ('recorded', 'submitted', 'zamil_approved', 'zamil_partial', 'zamil_rejected', 'final', 'cancelled')),
  zamil_request_number text check (zamil_request_number is null or length(btrim(zamil_request_number)) between 1 and 60),
  zamil_approved_amount numeric(12,2) check (zamil_approved_amount is null or zamil_approved_amount >= 0),
  final_outcome text check (final_outcome in ('approved', 'partial', 'rejected')),
  reimbursement_amount numeric(12,2),
  bearer text check (bearer in ('none', 'company', 'technician')),
  final_reason text not null default '' check (length(final_reason) <= 500),
  finalized_at timestamptz,
  finalized_by_user_id bigint references public.users(id) on delete restrict,
  cancel_reason text not null default '' check (length(cancel_reason) <= 500),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint installation_copper_claims_final check (
    (status = 'final') = (final_outcome is not null and reimbursement_amount is not null and bearer is not null
      and finalized_at is not null and finalized_by_user_id is not null)),
  constraint installation_copper_claims_reimbursement check (
    reimbursement_amount is null or (reimbursement_amount >= 0 and reimbursement_amount <= receipt_amount)),
  constraint installation_copper_claims_approved check (final_outcome is distinct from 'approved' or reimbursement_amount = receipt_amount),
  constraint installation_copper_claims_reason check (final_outcome is null or final_outcome = 'approved' or length(btrim(final_reason)) >= 3),
  constraint installation_copper_claims_submitted check (status in ('recorded', 'cancelled') or zamil_request_number is not null)
);
create index installation_copper_claims_order on public.installation_copper_claims (service_order_id);
create index installation_copper_claims_open on public.installation_copper_claims (status) where status not in ('final', 'cancelled');
create index installation_copper_claims_contractor_final on public.installation_copper_claims (contractor_technician_id)
  where status = 'final' and reimbursement_amount > 0;

create table public.installation_copper_claim_events (
  id bigint generated always as identity primary key,
  claim_id bigint not null references public.installation_copper_claims(id) on delete restrict,
  kind text not null check (kind in ('recorded', 'submitted', 'resubmitted', 'decision', 'final', 'cancelled')),
  zamil_request_number text,
  amount numeric(12,2),
  note text not null default '' check (length(note) <= 500),
  actor_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index installation_copper_claim_events_claim on public.installation_copper_claim_events (claim_id, id);

alter table public.installation_copper_claims enable row level security;
alter table public.installation_copper_claim_events enable row level security;
revoke all on public.installation_copper_claims, public.installation_copper_claim_events from public, anon, authenticated;
grant select, insert, update on public.installation_copper_claims to service_role;
grant select, insert on public.installation_copper_claim_events to service_role;

-- The contractor reimbursed and the Zamil account billed, for one order.
create or replace function public.inst_copper_order_parties(p_order_id bigint)
returns table (contractor_technician_id bigint, customer_account_id bigint)
language plpgsql stable security invoker set search_path = '' as $$
declare o public.service_orders%rowtype; q record;
begin
  select * into o from public.service_orders where id = p_order_id;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  contractor_technician_id := (select a.contractor_technician_id from public.installation_accruals a
    where a.service_order_id = o.id and a.side = 'pay');
  if contractor_technician_id is null and o.technician_id is not null then
    contractor_technician_id := public.aw_contractor_for_technician(o.technician_id); end if;
  customer_account_id := (select a.customer_account_id from public.installation_accruals a
    where a.service_order_id = o.id and a.side = 'claim');
  if customer_account_id is null then
    select * into q from public.inst_order_qualification(o);
    if found then select es.customer_account_id into customer_account_id from public.installation_entity_sources es
      where es.source_key = q.source_key; end if;
  end if;
  return next;
end;
$$;

create or replace function public.inst_record_copper_claim(p_service_order_id bigint, p_meters text, p_receipt_amount text,
  p_receipt_file_id bigint, p_note text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint,
  p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; o public.service_orders%rowtype; m numeric; amt numeric; tech_id bigint; f public.finance_files%rowtype;
  pc bigint; pa bigint; cid bigint; why text := btrim(coalesce(p_note, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_record_copper_claim', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_meters !~ '^(0|[1-9]\d{0,2})\.\d{2}$' or length(why) > 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  m := p_meters::numeric;
  amt := public.aw_parse_money(p_receipt_amount, 100000);
  if m <= 0 or m > 500 or amt <= 0 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into o from public.service_orders where id = p_service_order_id;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if not (o.provider_id = 'zamil' or o.order_source_code = 'zamil') then raise exception 'INST_COPPER_NOT_ZAMIL' using errcode = 'P0001'; end if;
  select id into tech_id from public.technicians where user_id = p_actor_user_id order by id limit 1;
  if tech_id is null or o.technician_id is distinct from tech_id then raise exception 'INST_COPPER_NOT_YOURS' using errcode = 'P0001'; end if;
  select * into f from public.finance_files where id = p_receipt_file_id;
  if not found or f.purpose <> 'copper_receipt' or f.uploaded_by_user_id <> p_actor_user_id then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select x.contractor_technician_id, x.customer_account_id into pc, pa from public.inst_copper_order_parties(o.id) x;
  if pc is null then raise exception 'INST_COPPER_NO_CONTRACTOR' using errcode = 'P0001'; end if;
  if pa is null then raise exception 'INST_COPPER_NO_ACCOUNT' using errcode = 'P0001'; end if;
  insert into public.installation_copper_claims (service_order_id, contractor_technician_id, customer_account_id, recorded_by_user_id,
    meters, receipt_amount, receipt_file_id, note)
  values (o.id, pc, pa, p_actor_user_id, m, amt, f.id, why) returning id into cid;
  insert into public.installation_copper_claim_events (claim_id, kind, amount, note, actor_user_id)
  values (cid, 'recorded', amt, why, p_actor_user_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_record_copper_claim', p_fingerprint,
    jsonb_build_object('claimId', cid, 'status', 'recorded', 'version', 1));
end;
$$;

create or replace function public.inst_cancel_copper_claim(p_claim_id bigint, p_expected_version integer, p_reason text,
  p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare role_ text; c public.installation_copper_claims%rowtype; why text := btrim(coalesce(p_reason, ''));
begin
  role_ := public.aw_require_actor(p_actor_user_id, array['accountant', 'technician']);
  if length(why) not between 3 and 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into c from public.installation_copper_claims where id = p_claim_id for update;
  if not found or (role_ = 'technician' and c.recorded_by_user_id <> p_actor_user_id) then
    raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if c.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if c.status <> 'recorded' then raise exception 'INST_COPPER_STATE' using errcode = 'PT409'; end if;
  update public.installation_copper_claims set status = 'cancelled', cancel_reason = why, version = version + 1, updated_at = now()
    where id = c.id returning * into c;
  insert into public.installation_copper_claim_events (claim_id, kind, note, actor_user_id) values (c.id, 'cancelled', why, p_actor_user_id);
  return jsonb_build_object('claimId', c.id, 'status', c.status, 'version', c.version);
end;
$$;
```

  Add the grant block once, at the end of the migration. Later tasks append their function names to the array:

```sql
do $$
declare fn text;
begin
  foreach fn in array array['inst_copper_order_parties(bigint)',
    'inst_record_copper_claim(bigint, text, text, bigint, text, uuid, text, bigint, text)',
    'inst_cancel_copper_claim(bigint, integer, text, bigint)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;
```

  Check `finance_files_purpose_check` is the real constraint name first: `grep -n "purpose" supabase/migrations/20261209090000_aw_finance_parties.sql`. If the check is inline and unnamed, the name is `finance_files_purpose_check` (Postgres default). Confirm it on local with `select conname from pg_constraint where conrelid = 'public.finance_files'::regclass`.
- [ ] **Step 4: Run** the SQL test. Expected: PASS. Also run `installation_settlements.sql` and `installation_accountant_reads.sql`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(copper): copper claim table, record and cancel (copper A)`.

### Task 2: Submit, Zamil decision, final decision

**Files:** Modify the migration and the SQL test.

**Interfaces — Produces:**
- `inst_submit_copper_claim(p_claim_id bigint, p_expected_version integer, p_zamil_request_number text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`. It is allowed from `recorded` (event `submitted`) and from `zamil_partial` / `zamil_rejected` (event `resubmitted`, which clears `zamil_approved_amount`).
- `inst_record_copper_decision(p_claim_id bigint, p_expected_version integer, p_decision text, p_approved_amount text, p_note text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`. The decision is one of `approved`, `partial` or `rejected`, from `submitted`. It sets `zamil_approved_amount`:
  - `approved`: the given amount, which must be ≥ the receipt amount;
  - `partial`: the given amount, which must be strictly between 0 and the receipt amount;
  - `rejected`: 0.
  - The status becomes `zamil_approved`, `zamil_partial` or `zamil_rejected`.
- `inst_finalize_copper_claim(p_claim_id bigint, p_expected_version integer, p_choice text, p_reason text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`. It is allowed from `zamil_approved`, `zamil_partial` and `zamil_rejected`. The rules:
  - From `zamil_approved`: `p_choice` must be `receipt`. Outcome `approved`, reimbursement = the receipt, bearer `none`.
  - From `zamil_partial`: `p_choice` is `receipt` (reimbursement = receipt, bearer `company`) or `approved` (reimbursement = least(approved, receipt), bearer `technician`). The reason is required.
  - From `zamil_rejected`: `p_choice` is `company` (reimbursement = receipt, bearer `company`) or `technician` (reimbursement 0, bearer `technician`). The reason is required.
  - Any other combination → `INST_PAYLOAD_INVALID`. A claim already `final` → `INST_COPPER_FINAL`.

- [ ] **Step 1: Failing tests.** Append cases to the SQL test, using a fresh claim per case (helper `pg_temp.claim(name)` records one through `inst_record_copper_claim` and stores its id in `fx`):

```sql
create function pg_temp.claim(p_name text) returns bigint language plpgsql as $$
declare j jsonb;
begin
  j := public.inst_record_copper_claim(pg_temp.id('z1'), '10.00', '300.00', pg_temp.id('rcpt'), '', gen_random_uuid(), repeat('f', 64), pg_temp.id('tech'));
  insert into fx values (p_name, (j->>'claimId')::bigint);
  return (j->>'claimId')::bigint;
end;
$$;
create function pg_temp.v(p_name text) returns integer language sql stable as $$
  select version from public.installation_copper_claims where id = pg_temp.id(p_name) $$;
create function pg_temp.cmd(p_sql text) returns jsonb language plpgsql as $$ declare j jsonb; begin execute p_sql into j; return j; end; $$;
-- a: approved 300 of 300 -> final approved, reimburse 300, bearer none
select pg_temp.claim('a');
select public.inst_submit_copper_claim(pg_temp.id('a'), pg_temp.v('a'), 'ZM-1001', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'));
select public.inst_record_copper_decision(pg_temp.id('a'), pg_temp.v('a'), 'approved', '300.00', '', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'));
select public.inst_finalize_copper_claim(pg_temp.id('a'), pg_temp.v('a'), 'receipt', '', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'))
  ->> 'reimbursementAmount' = '300.00' as ok \gset
\if :ok \else \echo 'approved final wrong' \quit \endif
-- p: partial 200 of 300, choice approved -> reimburse 200, bearer technician; reason required
select pg_temp.claim('p');
select public.inst_submit_copper_claim(pg_temp.id('p'), pg_temp.v('p'), 'ZM-1002', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'));
select public.inst_record_copper_decision(pg_temp.id('p'), pg_temp.v('p'), 'partial', '200.00', 'only 8 m', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'));
select pg_temp.expect(format('select public.inst_finalize_copper_claim(%s, %s, ''approved'', '''', gen_random_uuid(), repeat(''a'',64), %s)',
  pg_temp.id('p'), pg_temp.v('p'), pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
-- resubmit after partial clears the approved amount
select public.inst_submit_copper_claim(pg_temp.id('p'), pg_temp.v('p'), 'ZM-1002-B', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'))
  ->> 'status' = 'submitted' as ok \gset
\if :ok \else \echo 'resubmit failed' \quit \endif
select public.inst_record_copper_decision(pg_temp.id('p'), pg_temp.v('p'), 'partial', '200.00', '', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'));
select public.inst_finalize_copper_claim(pg_temp.id('p'), pg_temp.v('p'), 'approved', 'Zamil final: 8 m', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'))
  ->> 'reimbursementAmount' = '200.00' as ok \gset
\if :ok \else \echo 'partial final wrong' \quit \endif
-- r: rejected, choice company -> reimburse 300, bearer company
select pg_temp.claim('r');
select public.inst_submit_copper_claim(pg_temp.id('r'), pg_temp.v('r'), 'ZM-1003', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'));
select public.inst_record_copper_decision(pg_temp.id('r'), pg_temp.v('r'), 'rejected', null, 'no photo', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'));
select (public.inst_finalize_copper_claim(pg_temp.id('r'), pg_temp.v('r'), 'company', 'site needed it', gen_random_uuid(), repeat('a',64), pg_temp.id('acc'))
  ->> 'bearer') = 'company' as ok \gset
\if :ok \else \echo 'rejected final wrong' \quit \endif
-- refusals: final again, technician cannot submit, wrong choice for approved
select pg_temp.expect(format('select public.inst_finalize_copper_claim(%s, %s, ''company'', ''again'', gen_random_uuid(), repeat(''a'',64), %s)',
  pg_temp.id('r'), pg_temp.v('r'), pg_temp.id('acc')), 'INST_COPPER_FINAL');
select pg_temp.claim('t');
select pg_temp.expect(format('select public.inst_submit_copper_claim(%s, %s, ''ZM-9'', gen_random_uuid(), repeat(''a'',64), %s)',
  pg_temp.id('t'), pg_temp.v('t'), pg_temp.id('tech')), 'AW_ACTOR_INVALID');
select pg_temp.expect(format('select public.inst_submit_copper_claim(%s, 99, ''ZM-9'', gen_random_uuid(), repeat(''a'',64), %s)',
  pg_temp.id('t'), pg_temp.id('acc')), 'INST_VERSION_CONFLICT');
```

- [ ] **Step 2: Run.** Expected: FAIL, the functions do not exist.
- [ ] **Step 3: Implement.** Add the three functions to the migration:

```sql
create or replace function public.inst_submit_copper_claim(p_claim_id bigint, p_expected_version integer, p_zamil_request_number text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; c public.installation_copper_claims%rowtype; num text := btrim(coalesce(p_zamil_request_number, '')); k text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_submit_copper_claim', p_fingerprint);
  if replay is not null then return replay; end if;
  if length(num) not between 1 and 60 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into c from public.installation_copper_claims where id = p_claim_id for update;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if c.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if c.status = 'final' then raise exception 'INST_COPPER_FINAL' using errcode = 'PT409'; end if;
  if c.status not in ('recorded', 'zamil_partial', 'zamil_rejected') then raise exception 'INST_COPPER_STATE' using errcode = 'PT409'; end if;
  k := case when c.status = 'recorded' then 'submitted' else 'resubmitted' end;
  update public.installation_copper_claims set status = 'submitted', zamil_request_number = num, zamil_approved_amount = null,
    version = version + 1, updated_at = now() where id = c.id returning * into c;
  insert into public.installation_copper_claim_events (claim_id, kind, zamil_request_number, actor_user_id)
    values (c.id, k, num, p_actor_user_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_submit_copper_claim', p_fingerprint,
    jsonb_build_object('claimId', c.id, 'status', c.status, 'version', c.version));
end;
$$;

create or replace function public.inst_record_copper_decision(p_claim_id bigint, p_expected_version integer, p_decision text,
  p_approved_amount text, p_note text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; c public.installation_copper_claims%rowtype; amt numeric; why text := btrim(coalesce(p_note, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_record_copper_decision', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_decision not in ('approved', 'partial', 'rejected') or length(why) > 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if p_decision = 'rejected' then
    if p_approved_amount is not null then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    amt := 0;
  else
    amt := public.aw_parse_money(p_approved_amount, 100000);
    if amt <= 0 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  end if;
  select * into c from public.installation_copper_claims where id = p_claim_id for update;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if c.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if c.status = 'final' then raise exception 'INST_COPPER_FINAL' using errcode = 'PT409'; end if;
  if c.status <> 'submitted' then raise exception 'INST_COPPER_STATE' using errcode = 'PT409'; end if;
  update public.installation_copper_claims set zamil_approved_amount = amt,
    status = case p_decision when 'approved' then 'zamil_approved' when 'partial' then 'zamil_partial' else 'zamil_rejected' end,
    version = version + 1, updated_at = now() where id = c.id returning * into c;
  insert into public.installation_copper_claim_events (claim_id, kind, zamil_request_number, amount, note, actor_user_id)
    values (c.id, 'decision', c.zamil_request_number, amt, why, p_actor_user_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_record_copper_decision', p_fingerprint,
    jsonb_build_object('claimId', c.id, 'status', c.status, 'approvedAmount', public.inst_money(amt), 'version', c.version));
end;
$$;

create or replace function public.inst_finalize_copper_claim(p_claim_id bigint, p_expected_version integer, p_choice text, p_reason text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; c public.installation_copper_claims%rowtype; why text := btrim(coalesce(p_reason, ''));
  outcome text; reimb numeric; who text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_finalize_copper_claim', p_fingerprint);
  if replay is not null then return replay; end if;
  if length(why) > 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into c from public.installation_copper_claims where id = p_claim_id for update;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if c.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if c.status = 'final' then raise exception 'INST_COPPER_FINAL' using errcode = 'PT409'; end if;
  if c.status = 'zamil_approved' and p_choice = 'receipt' then
    outcome := 'approved'; reimb := c.receipt_amount; who := case when c.zamil_approved_amount >= c.receipt_amount then 'none' else 'company' end;
  elsif c.status = 'zamil_partial' and p_choice in ('receipt', 'approved') and length(why) >= 3 then
    outcome := 'partial';
    reimb := case when p_choice = 'receipt' then c.receipt_amount else least(c.zamil_approved_amount, c.receipt_amount) end;
    who := case when p_choice = 'receipt' then 'company' else 'technician' end;
  elsif c.status = 'zamil_rejected' and p_choice in ('company', 'technician') and length(why) >= 3 then
    outcome := 'rejected'; reimb := case when p_choice = 'company' then c.receipt_amount else 0 end; who := p_choice;
  elsif c.status in ('zamil_approved', 'zamil_partial', 'zamil_rejected') then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001';
  else
    raise exception 'INST_COPPER_STATE' using errcode = 'PT409';
  end if;
  update public.installation_copper_claims set status = 'final', final_outcome = outcome, reimbursement_amount = reimb, bearer = who,
    final_reason = why, finalized_at = now(), finalized_by_user_id = p_actor_user_id, version = version + 1, updated_at = now()
    where id = c.id returning * into c;
  insert into public.installation_copper_claim_events (claim_id, kind, amount, note, actor_user_id)
    values (c.id, 'final', reimb, why, p_actor_user_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_finalize_copper_claim', p_fingerprint,
    jsonb_build_object('claimId', c.id, 'status', c.status, 'outcome', outcome, 'reimbursementAmount', public.inst_money(reimb),
      'bearer', who, 'version', c.version));
end;
$$;
```

  Append the three signatures to the grant array.
- [ ] **Step 4: Run** the SQL test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(copper): submit, Zamil decision and final decision (copper A)`.

### Task 3: Settlement additions

**Files:** Modify the migration and the SQL test. Read `supabase/migrations/20261216140000_installation_contractor_settlements.sql` lines 40-180 (tables, constraints, triggers) and the four functions named below before starting.

**Interfaces:**
- Consumes: the `final` claims from Task 2.
- Produces:
  - table `installation_settlement_additions`;
  - column `installation_settlements.addition_total`;
  - `inst_read_settlement` returns `additionTotal` and `additions: [{additionId, claimId, serviceOrderId, orderReference, zamilRequestNumber, amount, active}]`;
  - net = `payTotal + additionTotal − deductionTotal`.

Rules:
- An eligible addition is a claim with `status = 'final'` and `reimbursement_amount > 0` for this contractor, with `(finalized_at at time zone 'Asia/Riyadh')::date <= settlement.period_end`, that is not in an active row of `installation_settlement_additions`.
- A settlement may be reserved with zero pay lines if it has at least one addition; it is empty only when both are zero.
- `line_count` still counts pay lines. The screen's `expectedLineCount` is unchanged, and `expectedNet` includes additions.
- Cancelling a reserved settlement deactivates its additions, so they return to the next draft.

- [ ] **Step 1: Failing tests.** Append to the SQL test. Reuse the settlement fixtures from `installation_settlements.sql`, or add one approved pay accrual of 500.00 for the contractor in a closed period. Then:
  - (a) the draft read shows `additionTotal = '800.00'`. That is the claims finalized in Task 2 with reimbursement > 0: `a` (300), `p` (200) and `r` (300);
  - (b) reserve with `expectedNet = pay + 800 − deductions` succeeds, `net_total` matches, and three active addition rows exist;
  - (c) reserve with the old net (without additions) → `INST_SETTLEMENT_CHANGED`;
  - (d) cancel → additions inactive; the next draft read shows them again;
  - (e) a contractor with zero pay lines and one addition reserves with `lineCount 0`. Replace the `c = 0` empty check: empty only when `c = 0 and add_total = 0`. Also relax the Worker `count()` used for `expectedLineCount` (see Task 5) to accept 0;
  - (f) an `UPDATE` of `addition_total` on a reserved settlement → `INST_FIELDS_IMMUTABLE`.

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**

```sql
create table public.installation_settlement_additions (
  id bigint generated always as identity primary key,
  settlement_id bigint not null references public.installation_settlements(id) on delete restrict,
  source_kind text not null default 'copper_claim' check (source_kind = 'copper_claim'),
  copper_claim_id bigint not null references public.installation_copper_claims(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index installation_settlement_additions_one_active on public.installation_settlement_additions (copper_claim_id) where active;
create index installation_settlement_additions_settlement on public.installation_settlement_additions (settlement_id);
alter table public.installation_settlement_additions enable row level security;
revoke all on public.installation_settlement_additions from public, anon, authenticated;
grant select, insert, update on public.installation_settlement_additions to service_role;

alter table public.installation_settlements add column addition_total numeric(14,2) check (addition_total is null or addition_total >= 0);
alter table public.installation_settlements drop constraint installation_settlements_reserved;
alter table public.installation_settlements add constraint installation_settlements_reserved check (
  (status = 'draft') = (number is null and reserved_at is null and reserved_by_user_id is null and line_count is null
    and pay_total is null and deduction_total is null and net_total is null and addition_total is null));
alter table public.installation_settlements drop constraint installation_settlements_totals;
alter table public.installation_settlements add constraint installation_settlements_totals
  check (net_total is null or net_total = pay_total + coalesce(addition_total, 0) - deduction_total);

-- Claims whose reimbursement belongs in this contractor's settlement up to p_until.
create or replace function public.inst_copper_additions_ready(p_contractor bigint, p_until date)
returns table (claim_id bigint, amount numeric)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.reimbursement_amount from public.installation_copper_claims c
  where c.contractor_technician_id = p_contractor and c.status = 'final' and c.reimbursement_amount > 0
    and (c.finalized_at at time zone 'Asia/Riyadh')::date <= p_until
    and not exists (select 1 from public.installation_settlement_additions a where a.copper_claim_id = c.id and a.active)
  order by c.finalized_at, c.id;
$$;
```

  Redefine four functions. For each one, copy the CURRENT body: `guard_installation_settlement`, `inst_reserve_settlement` and `inst_cancel_settlement` from 20261216140000, and `inst_read_settlement` from `20261217120000_installation_settlement_read_sources.sql`. Then apply exactly these edits:

  1. **`guard_installation_settlement`.**
     - In the draft branch, after the line totals, add `a numeric;` to the declare block, then:
       ```sql
       select coalesce(sum(amount), 0) into a from public.installation_settlement_additions where settlement_id = new.id and active;
       if a <> coalesce(new.addition_total, 0) or new.net_total <> n + a then
         raise exception 'INST_LINE_INVALID' using errcode = 'P0001', detail = 'additions do not match'; end if;
       ```
     - Change the totals tuple check to compare `(c, p, d)` with `(new.line_count, new.pay_total, new.deduction_total)`. The net is checked by the line above.
     - In the immutable tuple after the draft branch, add `new.addition_total` / `old.addition_total`.
  2. **`inst_reserve_settlement`.**
     - Add `add_total numeric;` to the declare block.
     - After the deduction locks:
       ```sql
       perform 1 from public.installation_copper_claims c where c.contractor_technician_id = s.contractor_technician_id
         and c.status = 'final' order by c.id for update;
       select coalesce(sum(amount), 0) into add_total from public.inst_copper_additions_ready(s.contractor_technician_id, s.period_end);
       ```
     - Replace `if c = 0 then` with `if c = 0 and add_total = 0 then`.
     - Replace `pay - ded` everywhere with `pay + add_total - ded`.
     - Before `num := ...`:
       ```sql
       insert into public.installation_settlement_additions (settlement_id, copper_claim_id, amount)
       select s.id, x.claim_id, x.amount from public.inst_copper_additions_ready(s.contractor_technician_id, s.period_end) x;
       ```
     - In the update, set `addition_total = add_total`.
     - Add `'additionTotal', public.inst_money(s.addition_total)` to the returned object.
  3. **`inst_cancel_settlement`.** After the deductions update, add `update public.installation_settlement_additions set active = false where settlement_id = s.id and active;`.
  4. **`inst_read_settlement`.**
     - Draft branch: `additions` comes from `inst_copper_additions_ready(...)` joined to the claim and order (with `additionId` null and `active` true).
     - Reserved branch: `additions` comes from `installation_settlement_additions` joined the same way.
     - The top level adds `'additionTotal'`: for a draft, the sum of the ready amounts; otherwise `s.addition_total`.
     - The draft `netTotal` becomes pay − deductions + additions.

  Use the same `jsonb_build_object` style as the existing lines. Append `inst_copper_additions_ready(bigint, date)` to the grant array. The redefined functions keep their grants (`create or replace`).
- [ ] **Step 4: Run** the copper test, `installation_settlements.sql` and `installation_accountant_reads.sql`. Expected: all PASS. The existing settlement tests must not change.
- [ ] **Step 5: Commit** `feat(copper): reimbursements enter contractor settlements as additions (copper A)`.

### Task 4: Copper invoices and reads

**Files:** Modify the migration and the SQL test.

**Interfaces — Produces:**
- Tables `installation_copper_invoices(id, customer_account_id, status draft|issued|cancelled, line_count, net_total, vat_rate, vat_total, gross_total, invoice_number text unique null, created_by_user_id, issued_at, issued_by_user_id, cancel_reason, cancelled_at, version, created_at)` and `installation_copper_invoice_lines(id, invoice_id, claim_id, net_amount, vat_amount, gross_amount, active)`, with unique `(claim_id) where active`.
- `inst_create_copper_invoice(p_claim_ids jsonb, p_expected_net text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') returns jsonb`. Rules:
  - 1-200 claims, all with `zamil_approved_amount > 0` and status in `zamil_approved`, `zamil_partial` or `final`, one `customer_account_id`, none in an active invoice line. Otherwise `INST_COPPER_BILLED` or `INST_PAYLOAD_INVALID`.
  - Net = Σ `zamil_approved_amount`. Each line's VAT = round(net × rate, 2); the invoice totals are the sums of the lines.
  - `p_expected_net` must equal the computed net (`INST_COPPER_CHANGED`, PT409).
- `inst_record_copper_invoice_number(p_invoice_id bigint, p_expected_version integer, p_invoice_number text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')`: draft → issued. A duplicate number gives `INST_INVOICE_DUPLICATE`.
- `inst_cancel_copper_invoice(p_invoice_id bigint, p_expected_version integer, p_reason text, p_actor_user_id bigint)`: draft only. Its lines become inactive.
- Reads (actor `accountant` or `admin`; the technician variant is separate):
  - `inst_read_copper_claims(p_actor_user_id bigint, p_filter jsonb, p_after_id bigint, p_limit integer)`. The filter keys are `status` (one of the seven, or `open` = not final/cancelled), `contractorTechnicianId`, `serviceOrderId` and `billable` (true = approved amount > 0 and not in an active invoice line). Each row returns id, version, order reference, contractor, meters, receipt amount, status, Zamil request number, approved amount, outcome, reimbursement, bearer, the invoice id if billed, and created/finalized dates. Ordered by id desc, paged with `p_after_id`, 1-100.
  - `inst_read_copper_claim(p_claim_id bigint, p_actor_user_id bigint)`: the row plus `receiptFileId`, `events[]` and `settlementId` if it is in an active addition.
  - `inst_read_technician_copper_claims(p_actor_user_id bigint, p_service_order_id bigint)`: actor `technician`. Only claims with `recorded_by_user_id = actor`, optionally for one order. Returns id, version, order, meters, receipt, status, Zamil number, outcome and reimbursement.
  - `inst_read_copper_invoices(p_actor_user_id bigint, p_after_id bigint, p_limit integer)` and `inst_read_copper_invoice(p_invoice_id bigint, p_actor_user_id bigint)`, which includes the lines.

- [ ] **Step 1: Failing tests.**
  - Create an invoice from claims `a` (300) and `p` (200): net 500.00, VAT 75.00, gross 575.00.
  - Billing `a` again → `INST_COPPER_BILLED`.
  - Billing a `recorded` claim → `INST_PAYLOAD_INVALID`.
  - A wrong expected net → `INST_COPPER_CHANGED`.
  - Recording the number moves the invoice to issued; reusing the number on a second invoice → `INST_INVOICE_DUPLICATE`.
  - Cancelling a draft frees its claims to be billed again.
  - An admin can read but cannot write (`AW_ACTOR_INVALID`).
  - `tech` sees only their own claims; `tech2` sees none.
  - The billable filter excludes billed claims.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in the style of Tasks 1-2:
  - tables with RLS, revokes and grants;
  - a guard trigger on `installation_copper_invoices` that refuses changes to the totals after creation and allows only draft→issued and draft→cancelled;
  - the functions as specified. For the reads, copy the jsonb paging pattern from `inst_list_accruals` in `20261216160000_installation_accountant_reads.sql`.
  - Append all signatures to the grant array.
- [ ] **Step 4: Run** all copper and installation SQL tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(copper): Zamil copper invoices and reads (copper A)`.

### Task 5: Worker area, store and routes

**Files:**
- Modify: `edge-api/src/services/awV2Common.js`:
  - `AREAS.copper = { http: ["AW_V2_HTTP_ENABLED", "FINANCE_HTTP_ENABLED", "INSTALLATION_HTTP_ENABLED", "INSTALLATION_COPPER_ENABLED"], writes: "FINANCE_WRITES_ENABLED", off: "INSTALLATION_COPPER_DISABLED", writesOff: "FINANCE_WRITES_DISABLED" }`;
  - `flagState` gains `installationCopper: env.INSTALLATION_COPPER_ENABLED === "true"`;
  - the 503 code list gains `INSTALLATION_COPPER_DISABLED`;
  - `access` treats `area === "copper"` like `installation` for `db.installation`, and also requires `db.copper`.
- Modify: `edge-api/src/db/awFinanceRpc.js` (`COPPER_RPC`) and `edge-api/src/db/supabaseAdapter.js` (`copper` store). Copy how `INSTALLATION_RPC` / `db.installation` are wired; grep `INSTALLATION_RPC`.
- Create: `edge-api/src/services/copperRoutes.js`.
- Modify: `edge-api/src/services/awV2Service.js`, `edge-api/src/routeMatcher.js` and `edge-api/src/routeHandlers.js`.
- Modify: `edge-api/src/services/installationRoutes.js`. `settlementReserve` uses `count(b.expectedLineCount)`, which refuses 0. Change it to `countOrZero` (`Number.isSafeInteger(v) && v >= 0`) for that field only.
- Test: `edge-api/test/copperRoutes.test.js`. Update `edge-api/test/awV2Flags.test.js` (`INSTALLATION_COPPER_ENABLED` absent from wrangler.toml) and `edge-api/test/awFinanceAdapterContract.test.js` (the `COPPER_RPC` group and its exact method list).

**Routes** (ids start with `copper`):

| id | method | path | roles | store method |
|---|---|---|---|---|
| copperTechRecord | POST | `/api/technician/orders/:orderId/copper-claims` (multipart: `file`, `meters`, `receiptAmount`, `note`) | technician | `recordClaim` after `putFinanceFile(purpose "copper_receipt")` |
| copperTechList | GET | `/api/technician/copper-claims?orderId=` | technician | `readTechnicianClaims` |
| copperTechCancel | POST | `/api/technician/copper-claims/:id/cancel` `{expectedVersion, reason}` | technician | `cancelClaim` |
| copperClaims | GET | `/api/accounting/installations/copper-claims?status=&contractorId=&orderId=&billable=&cursor=&limit=` | accountant, admin | `readClaims` |
| copperClaim | GET | `/api/accounting/installations/copper-claims/:id` | accountant, admin | `readClaim` |
| copperReceipt | GET | `/api/accounting/installations/copper-claims/:id/receipt` | accountant, admin | streams the file, same as the existing finance file read (grep `finance_files` reads in `financeRoutes.js`) |
| copperCancel | POST | `/copper-claims/:id/cancel` `{expectedVersion, reason}` | accountant | `cancelClaim` |
| copperSubmit | POST | `/copper-claims/:id/submit` `{expectedVersion, zamilRequestNumber}` | accountant | `submitClaim` |
| copperDecision | POST | `/copper-claims/:id/decision` `{expectedVersion, decision, approvedAmount?, note?}` | accountant | `recordDecision` |
| copperFinalize | POST | `/copper-claims/:id/finalize` `{expectedVersion, choice, reason?}` | accountant | `finalizeClaim` |
| copperInvoices | GET | `/api/accounting/installations/copper-invoices` | accountant, admin | `readInvoices` |
| copperInvoice | GET | `/copper-invoices/:id` | accountant, admin | `readInvoice` |
| copperInvoiceCreate | POST | `/copper-invoices` `{claimIds, expectedNet}` | accountant | `createInvoice` |
| copperInvoiceNumber | POST | `/copper-invoices/:id/invoice-number` `{expectedVersion, invoiceNumber}` | accountant | `recordInvoiceNumber` |
| copperInvoiceCancel | POST | `/copper-invoices/:id/cancel` `{expectedVersion, reason}` | accountant | `cancelInvoice` |

Validation (Worker side; SQL re-checks):
- `meters` matches `/^(0|[1-9]\d{0,2})\.\d{2}$/`.
- `receiptAmount` and `approvedAmount` use `moneyText`.
- `decision` is one of approved/partial/rejected; `approvedAmount` is required unless rejected, and absent when rejected.
- `choice` is one of receipt/approved/company/technician.
- `zamilRequestNumber` and `invoiceNumber` use `text(…, 60, {required: true})`.
- `claimIds` is an array of 1-200 positive ids, unique.
- `reason` uses the same `reason()` as installationRoutes.
- Multipart uses `readFinanceFile`, exactly as `refundProof` in `awV2TechnicianRoutes.js`. Parse and validate everything before `putFinanceFile`.

- [ ] **Step 1: Failing tests.** In `copperRoutes.test.js`, mirror the structure of `edge-api/test/installationRoutes.test.js` (fake runtime/db). One test each for:
  - switch off → 503 `INSTALLATION_COPPER_DISABLED`;
  - writes off → 503 `FINANCE_WRITES_DISABLED`;
  - each role matrix row: admin can read and cannot write (403), technician cannot reach accounting routes;
  - the multipart record call: bad meters → 400 before any storage call; a valid call stores the file and then calls `recordClaim` with a `fileId`;
  - decision: `rejected` with an amount → 400;
  - finalize with a bad choice → 400;
  - invoice create with duplicate ids → 400;
  - every route id appears as a row in API.md (the existing drift guard covers this once Task 6 adds the rows. Run it after Task 6).
- [ ] **Step 2: Run** `node --test edge-api/test/copperRoutes.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** following `installationRoutes.js` (`c()` and `r()` helpers, with area `copper`) and `awV2TechnicianRoutes.js` (technician multipart).
- [ ] **Step 4: Run** `npm --prefix edge-api test` and `npm --prefix edge-api run lint`. Expected: only the known environmental failures.
- [ ] **Step 5: Commit** `feat(copper): Worker routes for copper claims and invoices (copper A)`.

### Task 6: Docs and PR A verification

- [ ] **API.md.**
  - Add a section "Zamil copper claims": a row per route `| METHOD | \`/path/:id\` |` with its roles and SQL function, and the switch.
  - Add the codes `INSTALLATION_COPPER_DISABLED` and `INST_COPPER_*`.
  - Update the settlement read row to mention `additionTotal` and `additions`.
- [ ] **DATABASE.md.** Add a section "Zamil copper claims" covering the tables, statuses, final outcomes, additions in settlements, the invoices and the `finance_files` purpose.
- [ ] **ARCHITECTURE.md.** Mention the routes paragraph, the switch and the fact that settlement net now includes additions.
- [ ] **Verification.**
  - Run every SQL check in `supabase/tests/installation_*.sql`, `daftra_client_sync.sql`, `aw_finance_privileges.sql` and the new copper test through `run_aw_finance_checks.sh`.
  - Run `npm --prefix edge-api test`, `npm --prefix edge-api run lint`, `npm --prefix edge-api run staging:gate` and `npm --prefix edge-api run staging:dry-run`.
- [ ] **Commit** `docs(copper): copper claims in API, DATABASE and ARCHITECTURE (copper A)`. Stop for owner approval of PR A.

---

## PR B

### Task 7: Repository and technician section

**Files:**
- Create: `frontend/src/repositories/copperClaimsRepository.js` (+ test). One function per route id without the `copper` prefix, in lowerCamel: `techRecord(orderId, {file, meters, receiptAmount, note}, key)`, `techList(orderId)`, `techCancel(id, body, key)`, `claims(query)`, `claim(id)`, `receiptUrl(id)`, `cancel(id, body, key)`, `submit`, `decision`, `finalize`, `invoices`, `invoice`, `invoiceCreate`, `invoiceNumber` and `invoiceCancel`. Each write takes the idempotency key last. `techRecord` sends `FormData` with the key header, the way the AW refund proof does (grep `refundProof` in `frontend/src`).
- Modify: `frontend/src/hooks/useAwStatus.js` (`OFF` gains `installationCopper: false`) and its test.
- Create: `frontend/src/components/copper/TechnicianCopperSection.jsx` (+ test). Mount it on the technician order detail, next to the AW section (grep `AwRequestForm` usage in the technician order page). Show it only when `installationCopper` is on and the order is Zamil (`provider_id`/`order_source_code` as the page already knows it; grep how the page reads the order source).

Behaviour, with one test per bullet:
- A form with metres, receipt amount (`moneyField`), receipt image or PDF (≤ 10 MB, jpg/png/webp/pdf) and a note. Submit is disabled until all are valid. On success the list reloads.
- The list shows each claim's status in Arabic. The words are: «مسجّل», «مرفوع للزامل», «موافق», «موافقة جزئية», «مرفوض – بانتظار القرار», «نهائي» and «ملغى». Final claims show the reimbursement amount.
- A `recorded` claim has «إلغاء» with a reason of at least 3 characters.
- Errors use `awV2Message`. Add Arabic and English for `INST_COPPER_*` to `frontend/src/utils/awV2.js` MESSAGES.

Commit `feat(copper): technician copper section and client (copper B)`.

### Task 8: Accountant «النحاس» section — claims

**Files:** Create `CopperSection.jsx` and `CopperClaimPanel.jsx` (+ tests) in `components/installationAccounting/`. Add `copper` to the page sections in `InstallationAccounting.jsx`, shown only when `installationCopper` is on. Otherwise the tab is hidden and the URL falls back to `exceptions`.

Behaviour, with one test per bullet:
- Status tabs: new (`recorded`), at Zamil (`submitted`), open after a decision (`zamil_partial` and `zamil_rejected`, plus `zamil_approved` awaiting final), final, and billable. Rows show the order reference, contractor name (`useLookups`), metres, receipt, Zamil number and approved amount. Pages through `nextCursor`.
- Panel:
  - The receipt link uses `receiptUrl`, and the events list shows each event.
  - Actions by status, each through `useFinanceCommand` with `expectedVersion`:
    - **Submit or resubmit:** a Zamil number.
    - **Decision:** approved, partial with an amount, or rejected with a note.
    - **Final decision:** the form shows only the choices valid for the status, with the resulting reimbursement and bearer computed in halalas before sending. A reason is required for partial and rejected.
    - **Cancel:** recorded only.
  - A 409 reloads the panel with the common conflict text.
- Admin, or `financeWrites` off, sees no action buttons. Reuse the `canWrite` path from the page.

Commit `feat(copper): accountant copper claims section (copper B)`.

### Task 9: Copper invoices

**Files:** Create `CopperInvoicePanel.jsx` (+ test).

Behaviour, with one test per bullet:
- In the billable tab, select claims of one account, up to 200. The panel shows the count, net, VAT and gross, computed in halalas using `installation_settings.vat_rate` from the settings read. Grep the `settings` repository function.
- «إنشاء فاتورة» sends `claimIds` and `expectedNet`. A 409 `INST_COPPER_CHANGED` reloads.
- The invoices list: draft invoices offer «رقم فاتورة دفترة» (after issuing in Daftra) and «إلغاء» with a reason. Issued invoices show the number.
- Selecting claims of two accounts disables «إنشاء فاتورة» with the hint «اختر مطالبات حساب واحد».
- Admin sees no actions.

Commit `feat(copper): Zamil copper invoices screen (copper B)`.

### Task 10: Settlement additions, navigation, docs and PR B verification

**Files:** Modify `SettlementFile.jsx`, `SettlementActions.jsx` (+ tests), `ARCHITECTURE.md` (finance frontend routes row: the copper section and the technician section) and `API.md` (screens row).

- The settlement file lists additions under «إضافات»: «تعويض نحاس – طلب الزامل رقم …» with the amount. The footer shows pay + additions − deductions = net. The test asserts that the footer net equals Σ line nets + Σ additions, in halalas.
- Reserve shows the net including additions. It is enabled when there are pay lines or additions; it is disabled only when both are zero.
- Full verification:

```bash
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
```

Commit `feat(copper): settlement additions on screen and docs (copper B)`. Stop for owner approval of PR B.

---

## Self-review notes

- **Spec coverage.**
  - §2 decisions 1-8: decision 1 → T4/T9; 2 → T4; 3 → T1/T2/T7/T8; 4 → T1/T3; 5 → T2/T3; 6 → T2 (resubmit); 7-8 → T2 (finalize).
  - §3 data → T1-T4. §4 roles → T1-T5. §5 routes → T5. §6 screens → T7-T10. §7 tests → per task. §8 order → the PR split. §9 open points → resolved in Global Constraints (contractor, account, VAT).
  - Alerts are deferred to 6c, as in the spec.
- **Checks deferred to execution** (each is a grep named in its step):
  - the `finance_files` purpose constraint name (T1);
  - the existing finance file streaming route (T5);
  - the technician order page mount point and order-source field (T7);
  - the settings read for `vat_rate` (T9).
- **Risk.** T3 redefines four settlement functions. The existing `installation_settlements.sql` must pass unchanged, and that is the guard against regressions.
