# Approved Billing Identity (D2 part 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The accountant approves one billing identity per company customer (name, VAT, CR, national address) with an evidence file and a reason; RentIT saves it as an immutable version, applies it to the customer account, snapshots it on issued claim statements, and queues a verified update of the chosen Daftra client record.

**Architecture:** One migration adds `customer_identity_versions`, `daftra_outbox`, link roles and the claim statement snapshot, plus SQL commands (`cust_approve_identity`, outbox claim/record/retry) that do every change of an approval in one transaction. The Worker adds pure identity rules, a Daftra GET/PUT client, an outbox runner on the existing alert cron behind a new secret switch `DAFTRA_WRITES_ENABLED`, and four routes. The frontend adds an «هوية الفوترة» card to the customer accounts screen and shows the snapshot buyer on claim statements.

**Tech Stack:** Supabase Postgres (plpgsql, service-role RPC through PostgREST), Cloudflare Worker (plain JS, `node:test`), React 18 (Jest, react-dom test renderer).

**Spec:** `docs/superpowers/specs/2026-12-19-billing-identity-design.md` (owner-approved 2026-12-19).

## Global Constraints

- Scope is company accounts only (`customer_accounts.kind = 'company'`); individuals are unchanged.
- Field rules (exact): legal name (Arabic) 2–300 chars, required; legal name (English) ≤ 300, optional; trade name ≤ 200, optional; VAT `^3[0-9]{13}3$`, required; VAT group `^3[0-9]{13}3$`, optional; CR `^[0-9]{10}$`, required; building number `^[0-9]{4}$`; street 1–120; district 1–120; city 1–80; postal code `^[0-9]{5}$`; additional number `^[0-9]{4}$`; short address `^[A-Z]{4}[0-9]{4}$`, optional. All address parts except short address are required.
- Every approval needs an evidence file (finance file purpose `identity_evidence`) and a reason of at least 3 characters; every approval is a new immutable version.
- Duplicate Daftra records are marked `role = 'duplicate'` and are never written to.
- All new tables: RLS enabled, no policies, `revoke all ... from public, anon, authenticated`, grants to `service_role` only. All new functions: `security invoker`, `set search_path = ''`, execute granted to `service_role` only.
- Error codes raised from SQL must start with `AW_`, `FIN_`, `INST_` or `DAFTRA_` (only those reach the client, see `databaseErrorCode` in `edge-api/src/services/awV2Common.js:75`).
- Daftra writing: switch `DAFTRA_WRITES_ENABLED`, exactly `"true"` to write, stored as a Worker secret, never in `wrangler.toml` (`edge-api/test/awV2Flags.test.js:114` already forbids it). With it off, rows stay `queued`.
- Retry schedule: after attempt 1 → 5 min, 2 → 15 min, 3 → 1 h, 4 → 6 h, 5 → 6 h; attempt 6 failing → `needs_attention`. 4xx (except 429), deleted or suspended client → `needs_attention` immediately.
- Never write over an unseen Daftra change; never resend automatically after a failed verification.
- Hard limits: no Daftra client creation, no invoices, no ZATCA calls, no write to a `duplicate` link.
- Logs carry ids, counts and codes only — never names, VAT numbers, CRs, addresses or the key.
- Synthetic test data only. Fake VATs `39999000000xxx3` style, fake CRs `70100000xx`. Never reuse fixture phones `05000000xx`.
- Repo rules: work in `/home/bob/rentit-billing-identity` (branch from `origin/main`); commit with explicit paths only; never commit `frontend/public/pdf/*`; never apply migration `20261119120000`; commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No push, PR, gate run, deploy, Staging/Production DB write or Daftra write without the owner's approval for that action.

## Rulings made while writing this plan

- **Stub Daftra on Staging (spec §7):** the Daftra client builds `https://<subdomain>.daftra.com`, so a network stub on Staging would need a new base-URL switch. Instead, every Daftra behaviour (changed record, rejected data, 5xx, verify mismatch, duplicate) is covered by Worker tests with an injected `fetchImpl`; the Staging E2E runs with writes off (rows stay `queued`), and the single end-to-end write check uses the Daftra **trial** account (Task 9, owner approval required).
- **Approval reads Daftra again:** the route re-reads the Daftra record at approval and refuses (`DAFTRA_CHANGED_SINCE_PREVIEW`) if its identity fingerprint differs from the `previewToken` the preview returned. The stored `before` is therefore exactly what the accountant saw.
- **Badge:** `fin_customer_account_json` gains `identityState` (`approved` | `needs_decision` | `incomplete`), so the existing list read carries the badge; no extra route.
- **Source key already mapped to another account:** approval refuses with `FIN_SOURCE_KEY_TAKEN` instead of silently moving it (the existing `inst_save_entity_source` would move it).
- **Superseding:** a new approval marks older `queued` / `retry` / `needs_attention` outbox rows of the same account `superseded`; it is refused with `DAFTRA_WRITE_IN_PROGRESS` while a row is `sending`.

## File map

| File | Responsibility | Task |
|---|---|---|
| `docs/superpowers/specs/2026-12-19-daftra-field-mapping.md` (create) | Verified Daftra field names and PUT behaviour | 1 |
| `supabase/migrations/20261219100000_customer_billing_identity.sql` (create) | Tables, approval, reads, snapshot, outbox commands | 2, 3 |
| `supabase/tests/customer_identity.sql` (create) | SQL checks run as `service_role` | 2, 3 |
| `edge-api/src/services/customerIdentity.js` (create) | Pure rules: normalise, Daftra mapping, diff, PUT body, fingerprint | 4 |
| `edge-api/src/services/daftraClients.js` (modify) | `DaftraError` gains `detail`; GET one client; PUT one client | 5 |
| `edge-api/src/services/daftraOutboxRunner.js` (create) | Cron runner: claim → GET → compare → PUT → verify → record | 5 |
| `edge-api/src/services/applicationService.js` (modify ~390) | Wire the runner on the alert cron | 5 |
| `edge-api/src/db/awFinanceRpc.js` (modify) | RPC specs | 5, 6 |
| `edge-api/src/services/customerIdentityRoutes.js` (create) | Four routes | 6 |
| `edge-api/src/services/awV2Service.js`, `routeMatcher.js`, `routeHandlers.js`, `awV2Common.js`, `financeRoutes.js` (modify) | Registration, error statuses, upload purpose | 6 |
| `API.md`, `DATABASE.md`, `ARCHITECTURE.md` (modify) | Canonical docs | 6 |
| `frontend/src/repositories/financeRepository.js` (modify) | Identity client calls | 7 |
| `frontend/src/components/awFinance/identityRules.js` (create) | Same field rules for the browser | 7 |
| `frontend/src/components/awFinance/IdentityCard.jsx` (+ test) (create) | The «هوية الفوترة» card | 7 |
| `frontend/src/components/awFinance/CustomerAccounts.jsx` (+ test) (modify) | Badge + card mount | 8 |
| `frontend/src/components/installationAccounting/ClaimStatement.jsx` (+ test) (modify) | Show snapshot buyer | 8 |
| `docs/superpowers/plans/2026-12-19-billing-identity-staging-check.md` (create) | Staging walk-through and trial-account check | 9 |

PR A = Tasks 1–6 (SQL + Worker, writes off). PR B = Tasks 7–9 (screens).

---

### Task 1: Daftra field mapping spike (trial account)

**Files:**
- Create: `docs/superpowers/specs/2026-12-19-daftra-field-mapping.md`

**Interfaces:**
- Produces: the final values of `DAFTRA_IDENTITY_KEYS`, `toDaftraIdentity`'s mapping, `DAFTRA_READ_ONLY_KEYS` and `isSuspended` used in Task 4/5. If the trial account shows dedicated fields (for example a building number or district field on the client), Task 4 uses them instead of the fallback mapping written there.

This task uses only the `daftra-trial` MCP (never the Production `daftra` MCP for writes). **Before any write on the trial account, ask the owner in chat and wait for a yes** (creating one test client and one draft invoice on the trial account).

- [ ] **Step 1: Confirm the account.** Call `mcp__daftra-trial__daftra_whoami`; the answer must name the trial account, not `trkeebpro`. If it names `trkeebpro`, stop.
- [ ] **Step 2: Read the client schema.** `daftra_search_tools` with queries "get client by id", "update client", "create client" (limit 3 each). Record every field name of the client object in the mapping file, especially anything for building number, district, additional/secondary number, short address, `bn1`, `bn2`, `suspend`.
- [ ] **Step 3 (owner-approved write):** create one test client on the trial account, type business, name `[CHECK] شركة اختبار الهوية`, VAT `399990000000993`, CR `7010000099`, and fill every address field Daftra offers with: building `1234`, street `شارع الاختبار`, district `حي الاختبار`, city `الدمام`, postal `32234`, additional `5678`, short address `ABCD1234`.
- [ ] **Step 4:** create one **draft** standard tax invoice for that client (one line, 1 × 100 SAR), read it with its get tool, and record which client fields appear in the buyer block (and, if the e-invoice XML or QR preview is readable, where building number, district and additional number land).
- [ ] **Step 5: Full PUT behaviour.** GET the test client, change only `address2` through the update tool with the complete record, GET again, and record: the GET URL and body shape (`data.Client` or other), the PUT body shape (`{"Client": {...}}`), read-only fields Daftra rejects or ignores (`id`, `created`, `modified`, others), and whether any field was cleared.
- [ ] **Step 6: Write the mapping file** with: endpoint URLs, body shapes, the identity keys to compare, the mapping table (RentIT field → Daftra field), read-only keys, the suspended flag, and the decision for the fallback (if Daftra has no dedicated fields, use: `address1 = "<building> <street>"`, `address2 = "<district> - <additional>"`, `city`, `postal_code`, `country_code = "SA"`; short address is not sent).
- [ ] **Step 7:** delete nothing on the trial account without asking; tell the owner the test client and draft invoice ids.
- [ ] **Step 8: Commit**

```bash
git add docs/superpowers/specs/2026-12-19-daftra-field-mapping.md
git commit -m "docs: verified Daftra client field mapping for billing identity

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Migration part 1 — identity tables, approval, reads, statement snapshot

**Files:**
- Create: `supabase/migrations/20261219100000_customer_billing_identity.sql`
- Create: `supabase/tests/customer_identity.sql`

**Interfaces:**
- Produces (SQL, all service_role only):
  - `public.cust_national_address_valid(jsonb) → boolean`
  - `public.cust_identity_state(bigint) → text` (`approved` | `needs_decision` | `incomplete`)
  - `public.cust_identity_version_json(public.customer_identity_versions) → jsonb`
  - `public.cust_read_identity(p_account_id bigint, p_actor_user_id bigint) → jsonb` with keys `account`, `current`, `history`, `sources`, `sourceKeys`, `outbox`, `state`
  - `public.cust_approve_identity(p_account_id bigint, p_expected_version integer, p_payload jsonb, p_daftra_before jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') → jsonb` (returns `cust_read_identity` of the account plus `replayed`)
  - `public.cust_statement_buyer(bigint) → jsonb`
  - `fin_customer_account_json` gains `tradeName`, `nationalAddress`, `identityVersionId`, `identityState`
  - `inst_read_claim_statement` gains `buyer`
  - `p_payload` keys: `identity` (`legalName`, `legalNameEn`, `tradeName`, `vatNumber`, `taxGroupVatNumber`, `crNumber`, `nationalAddress` {`buildingNumber`, `street`, `district`, `city`, `postalCode`, `additionalNumber`, `shortAddress`}), `invoiceBranchId`, `daftraClientId`, `duplicateDaftraClientIds`, `sourceKeys`, `evidenceFileId`, `reason`, `daftraPayload`.
- Consumes: `aw_require_actor`, `aw_idempotency_begin/finish`, `aw_audit`, `guard_aw_finance_append_only`, `inst_save_entity_source`, `daftra_log`, `fin_customer_account_json`.

- [ ] **Step 1: Write the failing SQL check file** `supabase/tests/customer_identity.sql`:

```sql
-- supabase/tests/customer_identity.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_identity.sql
-- Billing identity (2026-12-19-billing-identity-design.md): approval, versions, link roles, outbox, snapshot.
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
grant select, insert, update on fx to service_role;
grant select on public.users, public.user_workspace_roles, public.aw_command_log, public.customer_account_events to service_role;

create function pg_temp.expect(p_sql text, p_code text) returns void language plpgsql as $$
declare caught text := '';
begin
  begin execute p_sql; exception when others then caught := sqlerrm; end;
  if caught = '' then raise exception 'expected % but the statement succeeded: %', p_code, p_sql; end if;
  if position(p_code in caught) = 0 then raise exception 'expected %, got "%" for: %', p_code, caught, p_sql; end if;
end;
$$;
create function pg_temp.id(p text) returns bigint language sql stable as $$ select id from fx where name = p $$;
-- A valid approval payload; p_patch overrides top-level keys, p_identity overrides identity keys.
create function pg_temp.payload(p_patch jsonb default '{}', p_identity jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object(
    'identity', jsonb_build_object('legalName', 'شركة [CHECK] الهوية', 'legalNameEn', '[CHECK] Identity Co', 'tradeName', '',
      'vatNumber', '399990000000113', 'taxGroupVatNumber', null, 'crNumber', '7010000011',
      'nationalAddress', jsonb_build_object('buildingNumber', '4416', 'street', 'شارع 11', 'district', 'المدينة الصناعية الأولى',
        'city', 'الدمام', 'postalCode', '32234', 'additionalNumber', '7590', 'shortAddress', 'EDGA4416')) || p_identity,
    'invoiceBranchId', null, 'daftraClientId', 990001, 'duplicateDaftraClientIds', jsonb_build_array(990002),
    'sourceKeys', jsonb_build_array('chk_zamil'), 'evidenceFileId', pg_temp.id('file'), 'reason', 'PO from customer',
    'daftraPayload', jsonb_build_object('business_name', 'شركة [CHECK] الهوية', 'bn1', '399990000000113', 'bn2', '7010000011')) || p_patch
$$;
create function pg_temp.approve(p_patch jsonb default '{}', p_identity jsonb default '{}', p_version integer default null,
  p_key uuid default gen_random_uuid(), p_actor text default 'acc') returns jsonb language sql as $$
  select public.cust_approve_identity(pg_temp.id('company'),
    coalesce(p_version, (select version from public.customer_accounts where id = pg_temp.id('company'))),
    pg_temp.payload(p_patch, p_identity), jsonb_build_object('business_name', 'Old name', 'bn1', '399990000000113'),
    p_key, 'fp-' || p_key::text, pg_temp.id(p_actor), 'req-1')
$$;
grant execute on function pg_temp.expect(text, text), pg_temp.id(text), pg_temp.payload(jsonb, jsonb),
  pg_temp.approve(jsonb, jsonb, integer, uuid, text) to service_role;

set local session_replication_role = replica;
do $$
declare acc bigint; adm bigint; tech bigint; x bigint; run bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'cid.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] adm', 'cid.adm@local.test', 'x', 'admin', 'active') returning id into adm;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech', 'cid.tech@local.test', 'x', 'technician', 'active') returning id into tech;
  insert into fx values ('acc', acc), ('adm', adm), ('tech', tech);
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Company', 'registered', '399990000000113', '{"city": "Dammam"}', acc, acc) returning id into x;
  insert into fx values ('company', x);
  insert into public.customer_accounts (kind, legal_name, vat_status, address, created_by_user_id, updated_by_user_id)
    values ('individual', '[CHECK] Person', 'unknown', '{}', acc, acc) returning id into x;
  insert into fx values ('person', x);
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Other', 'registered', '399990000000123', '{}', acc, acc) returning id into x;
  insert into fx values ('other', x);
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('identity_evidence', 'finance/identity_evidence/' || acc || '/00000000-0000-4000-8000-000000000001/' || repeat('a', 64) || '.pdf',
      'po.pdf', 'application/pdf', 10, repeat('a', 64), acc) returning id into x;
  insert into fx values ('file', x);
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('bank_proof', 'finance/bank_proof/' || acc || '/00000000-0000-4000-8000-000000000002/' || repeat('b', 64) || '.pdf',
      'bank.pdf', 'application/pdf', 10, repeat('b', 64), acc) returning id into x;
  insert into fx values ('bankfile', x);
  insert into public.daftra_sync_runs (status, finished_at) values ('complete', now()) returning id into run;
  insert into public.daftra_clients (daftra_client_id, client_type, business_name, vat_number, fingerprint, first_seen_run_id, last_seen_run_id)
    values (990001, 3, '[CHECK] D primary', '399990000000113', repeat('c', 64), run, run),
           (990002, 3, '[CHECK] D duplicate', '399990000000113', repeat('d', 64), run, run),
           (990003, 3, '[CHECK] D other', '399990000000123', repeat('e', 64), run, run);
  insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status)
    values (990001, (select id from fx where name = 'company'), 'M1', 'linked') returning id into x;
  insert into fx values ('link1', x);
  insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status)
    values (990002, (select id from fx where name = 'company'), 'M1', 'needs_review') returning id into x;
  insert into fx values ('link2', x);
  insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status)
    values (990003, (select id from fx where name = 'other'), 'M1', 'linked') returning id into x;
  insert into fx values ('link3', x);
  insert into public.installation_entity_sources (source_key, customer_account_id, created_by_user_id, updated_by_user_id)
    values ('chk_taken', (select id from fx where name = 'other'), acc, acc);
end;
$$;
set local session_replication_role = origin;

-- 0. Grants: browsers never execute the new functions or read the new tables.
do $$
declare f text; t text;
begin
  foreach f in array array['public.cust_read_identity(bigint, bigint)',
    'public.cust_approve_identity(bigint, integer, jsonb, jsonb, uuid, text, bigint, text)',
    'public.cust_identity_state(bigint)', 'public.cust_statement_buyer(bigint)'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception 'browser role can execute %', f; end if;
    if not has_function_privilege('service_role', f, 'execute') then raise exception 'service_role cannot execute %', f; end if;
  end loop;
  foreach t in array array['public.customer_identity_versions', 'public.daftra_outbox'] loop
    if has_table_privilege('anon', t, 'select') or has_table_privilege('authenticated', t, 'select') then
      raise exception 'browser role can read %', t; end if;
    if not (select relrowsecurity from pg_class where oid = t::regclass) then raise exception 'RLS off on %', t; end if;
  end loop;
end;
$$;

set local role service_role;

-- 1. Badge before approval: a needs_review link (not yet marked duplicate) means a decision is needed.
do $$ begin
  if public.cust_identity_state(pg_temp.id('company')) <> 'needs_decision' then raise exception 'expected needs_decision'; end if;
  if public.cust_identity_state(pg_temp.id('other')) <> 'incomplete' then raise exception 'expected incomplete'; end if;
end $$;

-- 2. Refusals leave nothing behind.
select pg_temp.expect($q$ select pg_temp.approve(p_actor => 'tech') $q$, 'AW_ACTOR');
select pg_temp.expect($q$ select pg_temp.approve(p_version => 999) $q$, 'AW_VERSION_CONFLICT');
select pg_temp.expect($q$ select pg_temp.approve('{}', '{"vatNumber": "123"}') $q$, 'FIN_IDENTITY_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{}', '{"crNumber": null}') $q$, 'FIN_IDENTITY_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{}', '{"nationalAddress": {"buildingNumber": "44"}}') $q$, 'FIN_IDENTITY_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{"reason": "x"}') $q$, 'AW_REASON_REQUIRED');
select pg_temp.expect($q$ select pg_temp.approve(jsonb_build_object('evidenceFileId', pg_temp.id('bankfile'))) $q$, 'FIN_EVIDENCE_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{"daftraClientId": 990003}') $q$, 'DAFTRA_NOT_LINKED');
select pg_temp.expect($q$ select pg_temp.approve('{"duplicateDaftraClientIds": [990001]}') $q$, 'DAFTRA_DUPLICATE_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{"duplicateDaftraClientIds": [990003]}') $q$, 'DAFTRA_DUPLICATE_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{"sourceKeys": ["chk_taken"]}') $q$, 'FIN_SOURCE_KEY_TAKEN');
select pg_temp.expect($q$ select pg_temp.approve('{"sourceKeys": ["Bad Key"]}') $q$, 'FIN_IDENTITY_INVALID');
select pg_temp.expect($q$ select public.cust_approve_identity(pg_temp.id('person'), 1, pg_temp.payload(), null,
  gen_random_uuid(), 'fp', pg_temp.id('acc'), '') $q$, 'FIN_NOT_COMPANY');
do $$ begin
  if exists (select 1 from public.customer_identity_versions) or exists (select 1 from public.daftra_outbox) then
    raise exception 'a refused approval left rows behind'; end if;
end $$;

-- 3. A valid approval: one version, account updated, link roles, source key, outbox row, idempotent replay.
create temp table r (v jsonb) on commit drop;
grant select, insert on r to service_role;
insert into r select pg_temp.approve(p_key => '11111111-1111-4111-8111-111111111111');
do $$
declare a public.customer_accounts%rowtype; v public.customer_identity_versions%rowtype; o public.daftra_outbox%rowtype;
begin
  select * into a from public.customer_accounts where id = pg_temp.id('company');
  select * into v from public.customer_identity_versions where customer_account_id = a.id;
  if v.version_no <> 1 or a.identity_version_id <> v.id then raise exception 'version not applied'; end if;
  if a.legal_name <> 'شركة [CHECK] الهوية' or a.cr_number <> '7010000011' or a.national_address->>'buildingNumber' <> '4416'
     or a.vat_status <> 'registered' then raise exception 'account fields not copied'; end if;
  if (select role from public.daftra_client_links where id = pg_temp.id('link2')) <> 'duplicate' then raise exception 'duplicate not marked'; end if;
  if (select role from public.daftra_client_links where id = pg_temp.id('link1')) <> 'primary' then raise exception 'primary changed'; end if;
  if (select customer_account_id from public.installation_entity_sources where source_key = 'chk_zamil') <> a.id then
    raise exception 'source key not mapped'; end if;
  select * into o from public.daftra_outbox where identity_version_id = v.id;
  if o.status <> 'queued' or o.daftra_client_id <> 990001 or o.link_id <> pg_temp.id('link1') or o.before->>'business_name' <> 'Old name'
     or o.payload->>'bn2' <> '7010000011' then raise exception 'outbox row wrong'; end if;
  if public.cust_identity_state(a.id) <> 'approved' then raise exception 'badge should be approved'; end if;
  if (select fin_customer_account_json->>'identityState' from public.fin_customer_account_json(a.id)) <> 'approved' then
    raise exception 'account json lacks identityState'; end if;
end $$;
do $$
declare again jsonb;
begin
  again := public.cust_approve_identity(pg_temp.id('company'), 1, pg_temp.payload(), jsonb_build_object('business_name', 'Old name'),
    '11111111-1111-4111-8111-111111111111', 'fp-11111111-1111-4111-8111-111111111111', pg_temp.id('acc'), 'req-1');
  if (select count(*) from public.customer_identity_versions) <> 1 then raise exception 'replay created a second version'; end if;
end $$;

-- 4. The old expected version is now a conflict (a concurrent second approval fails the same way).
select pg_temp.expect($q$ select pg_temp.approve(p_version => 1) $q$, 'AW_VERSION_CONFLICT');

-- 5. Versions are append-only.
select pg_temp.expect($q$ update public.customer_identity_versions set reason = 'changed' $q$, 'append');
select pg_temp.expect($q$ delete from public.customer_identity_versions $q$, 'append');

-- 6. A second approval: version 2 points at version 1; the first outbox row is superseded; no write to the duplicate.
select pg_temp.approve('{"duplicateDaftraClientIds": []}', '{"legalNameEn": "[CHECK] Identity Co v2"}');
do $$ begin
  if (select count(*) from public.customer_identity_versions) <> 2 then raise exception 'expected two versions'; end if;
  if (select previous_version_id from public.customer_identity_versions where version_no = 2)
     <> (select id from public.customer_identity_versions where version_no = 1) then raise exception 'previous link missing'; end if;
  if (select array_agg(status order by id) from public.daftra_outbox) <> array['superseded', 'queued'] then
    raise exception 'old row not superseded'; end if;
  if exists (select 1 from public.daftra_outbox where daftra_client_id = 990002) then raise exception 'duplicate queued'; end if;
end $$;

-- 7. Reads: accountant and admin; technician refused.
do $$
declare v jsonb;
begin
  v := public.cust_read_identity(pg_temp.id('company'), pg_temp.id('adm'));
  if (v->'current'->>'versionNo')::int <> 2 or jsonb_array_length(v->'history') <> 2 or jsonb_array_length(v->'sources') < 2
     or v->>'state' <> 'approved' or jsonb_array_length(v->'outbox') <> 2 or not (v->'sourceKeys') ? 'chk_zamil' then
    raise exception 'read shape wrong: %', v; end if;
end $$;
select pg_temp.expect($q$ select public.cust_read_identity(pg_temp.id('company'), pg_temp.id('tech')) $q$, 'AW_ACTOR');

-- 8. Claim statement snapshot: set on issue, never changed after.
reset role;
set local session_replication_role = replica;
insert into public.installation_claim_statements (customer_account_id, kind, period_start, period_end, status, number, vat_rate, line_count,
  net_total, vat_total, gross_total, content_sha256, issued_at, issued_by_user_id)
  values (pg_temp.id('company'), 'regular', '2026-12-01', '2026-12-15', 'issued', 'CLM-2026-999001', 0.15, 1, 100, 15, 115, repeat('f', 64),
    now(), pg_temp.id('acc'));
set local session_replication_role = origin;
set local role service_role;
do $$
declare b jsonb;
begin
  b := public.cust_statement_buyer((select id from public.installation_claim_statements where number = 'CLM-2026-999001'));
  if (b->>'snapshot')::boolean then raise exception 'statement without snapshot must fall back to the live account'; end if;
end $$;
-- The issue path itself is checked in supabase/tests/installation_claims.sql (Step 6 adds the assertion there).

rollback;
```

- [ ] **Step 2: Run it to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_identity.sql`
Expected: FAIL (`function public.cust_identity_state(bigint) does not exist` or a missing table).

- [ ] **Step 3: Write migration part 1** in `supabase/migrations/20261219100000_customer_billing_identity.sql`:

```sql
-- supabase/migrations/20261219100000_customer_billing_identity.sql
-- Approved billing identity for company customers (docs/superpowers/specs/2026-12-19-billing-identity-design.md,
-- docs/superpowers/plans/2026-12-19-billing-identity.md). The accountant approves one identity per company with
-- evidence and a reason; each approval is an immutable version, is copied into the account, maps order source keys,
-- marks duplicate Daftra links and queues one Daftra client update. Issued claim statements keep the version they were
-- issued with. Service-role only; nothing here calls Daftra.

set lock_timeout = '5s';

-- A. Rules ----------------------------------------------------------------------------------------------------

create or replace function public.cust_national_address_valid(a jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(a) = 'object'
    and not exists (select 1 from jsonb_object_keys(a) k where k <> all(array['buildingNumber', 'street', 'district', 'city',
      'postalCode', 'additionalNumber', 'shortAddress']))
    and coalesce(a->>'buildingNumber', '') ~ '^[0-9]{4}$'
    and length(btrim(coalesce(a->>'street', ''))) between 1 and 120
    and length(btrim(coalesce(a->>'district', ''))) between 1 and 120
    and length(btrim(coalesce(a->>'city', ''))) between 1 and 80
    and coalesce(a->>'postalCode', '') ~ '^[0-9]{5}$'
    and coalesce(a->>'additionalNumber', '') ~ '^[0-9]{4}$'
    and (coalesce(a->>'shortAddress', '') = '' or a->>'shortAddress' ~ '^[A-Z]{4}[0-9]{4}$'), false)
$$;

-- B. Tables ---------------------------------------------------------------------------------------------------

create table public.customer_identity_versions (
  id bigint generated always as identity primary key,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  version_no integer not null check (version_no >= 1),
  legal_name text not null check (length(btrim(legal_name)) between 2 and 300),
  legal_name_en text not null default '' check (length(legal_name_en) <= 300),
  trade_name text not null default '' check (length(trade_name) <= 200),
  vat_number text not null check (vat_number ~ '^3[0-9]{13}3$'),
  tax_group_vat_number text check (tax_group_vat_number ~ '^3[0-9]{13}3$'),
  cr_number text not null check (cr_number ~ '^[0-9]{10}$'),
  national_address jsonb not null check (public.cust_national_address_valid(national_address)),
  invoice_branch_id bigint references public.customer_account_branches(id) on delete restrict,
  daftra_client_id bigint references public.daftra_clients(daftra_client_id) on delete restrict,
  source_keys text[] not null default '{}',
  evidence_file_id bigint not null references public.finance_files(id) on delete restrict,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  approved_by_user_id bigint not null references public.users(id) on delete restrict,
  approved_at timestamptz not null default now(),
  previous_version_id bigint references public.customer_identity_versions(id) on delete restrict,
  unique (customer_account_id, version_no)
);
create trigger customer_identity_versions_append_only before update or delete on public.customer_identity_versions
  for each row execute function public.guard_aw_finance_append_only();

alter table public.customer_accounts
  add column trade_name text not null default '' check (length(trade_name) <= 200),
  add column national_address jsonb check (national_address is null or public.cust_national_address_valid(national_address)),
  add column identity_version_id bigint references public.customer_identity_versions(id) on delete restrict;

alter table public.daftra_client_links
  add column role text not null default 'primary' check (role in ('primary', 'duplicate'));

create table public.daftra_outbox (
  id bigint generated always as identity primary key,
  kind text not null default 'client_update' check (kind = 'client_update'),
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  identity_version_id bigint not null unique references public.customer_identity_versions(id) on delete restrict,
  daftra_client_id bigint not null references public.daftra_clients(daftra_client_id) on delete restrict,
  link_id bigint not null references public.daftra_client_links(id) on delete restrict,
  before jsonb not null check (jsonb_typeof(before) = 'object'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and payload <> '{}'::jsonb),
  status text not null default 'queued' check (status in ('queued', 'sending', 'done', 'retry', 'needs_attention', 'superseded')),
  attempts integer not null default 0 check (attempts between 0 and 20),
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  last_error text not null default '' check (last_error ~ '^[A-Z0-9_]{0,64}$'),
  last_error_detail text not null default '' check (length(last_error_detail) <= 300),
  daftra_after jsonb check (daftra_after is null or jsonb_typeof(daftra_after) = 'object'),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'sending') = (claimed_at is not null))
);
create index daftra_outbox_due_idx on public.daftra_outbox (next_attempt_at, id) where status in ('queued', 'retry');
create index daftra_outbox_account_idx on public.daftra_outbox (customer_account_id, id desc);

-- Events of approvals and writes go to the D1 link history.
alter table public.daftra_sync_events drop constraint daftra_sync_events_action_check;
alter table public.daftra_sync_events add constraint daftra_sync_events_action_check check (action in ('auto_linked', 'suggested',
  'needs_review', 'confirmed', 'rejected', 'unlinked', 'superseded', 'conflict', 'conflict_cleared', 'conflict_accepted', 'created',
  'identity_approved', 'marked_duplicate', 'write_queued', 'write_sent', 'write_done', 'write_retry', 'write_needs_attention',
  'write_superseded', 'write_requeued'));

alter table public.customer_account_events drop constraint customer_account_events_action_check;
alter table public.customer_account_events add constraint customer_account_events_action_check
  check (action in ('created', 'updated', 'branch_created', 'branch_updated', 'identity_approved'));

alter table public.finance_files drop constraint finance_files_purpose_check;
alter table public.finance_files add constraint finance_files_purpose_check
  check (purpose in ('company_approval', 'bank_proof', 'refund_proof', 'offset_proof', 'copper_receipt', 'identity_evidence'));

-- Claim statements keep the identity they were issued with.
alter table public.installation_claim_statements
  add column identity_version_id bigint references public.customer_identity_versions(id) on delete restrict;

create or replace function public.installation_claim_statement_identity_snapshot()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then new.identity_version_id := null; return new; end if;
  if old.status = 'draft' and new.status = 'issued' then
    select a.identity_version_id into new.identity_version_id from public.customer_accounts a where a.id = new.customer_account_id;
  elsif new.identity_version_id is distinct from old.identity_version_id then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
-- Named after ..._guard so it fires after the guard (triggers fire in name order).
create trigger installation_claim_statements_identity_snapshot before insert or update on public.installation_claim_statements
  for each row execute function public.installation_claim_statement_identity_snapshot();

alter table public.customer_identity_versions enable row level security;
alter table public.daftra_outbox enable row level security;
revoke all on public.customer_identity_versions, public.daftra_outbox from public, anon, authenticated;
grant select, insert on public.customer_identity_versions to service_role;
grant select, insert, update on public.daftra_outbox to service_role;
grant update (trade_name, national_address, identity_version_id) on public.customer_accounts to service_role;
grant update (role) on public.daftra_client_links to service_role;
grant update (identity_version_id) on public.installation_claim_statements to service_role;

-- C. Reads ----------------------------------------------------------------------------------------------------

-- needs_decision: a primary link still open for a decision (suggested, needs_review or conflict); approved: a version
-- exists; otherwise incomplete. Duplicate links never ask for a decision.
create or replace function public.cust_identity_state(p_account_id bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select case
    when exists (select 1 from public.daftra_client_links l where l.customer_account_id = p_account_id and l.role = 'primary'
                 and l.status in ('suggested', 'needs_review', 'conflict')) then 'needs_decision'
    when (select a.identity_version_id from public.customer_accounts a where a.id = p_account_id) is not null then 'approved'
    else 'incomplete' end
$$;

create or replace function public.cust_identity_version_json(v public.customer_identity_versions)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', v.id, 'versionNo', v.version_no, 'legalName', v.legal_name, 'legalNameEn', v.legal_name_en,
    'tradeName', v.trade_name, 'vatNumber', v.vat_number, 'taxGroupVatNumber', v.tax_group_vat_number, 'crNumber', v.cr_number,
    'nationalAddress', v.national_address, 'invoiceBranchId', v.invoice_branch_id, 'daftraClientId', v.daftra_client_id,
    'sourceKeys', to_jsonb(v.source_keys), 'evidenceFileId', v.evidence_file_id,
    'evidenceFileName', (select f.file_name from public.finance_files f where f.id = v.evidence_file_id),
    'reason', v.reason, 'approvedByUserId', v.approved_by_user_id,
    'approvedByName', (select u.name from public.users u where u.id = v.approved_by_user_id),
    'approvedAt', v.approved_at, 'previousVersionId', v.previous_version_id)
$$;

create or replace function public.daftra_outbox_json(o public.daftra_outbox)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'customerAccountId', o.customer_account_id, 'identityVersionId', o.identity_version_id,
    'daftraClientId', o.daftra_client_id, 'linkId', o.link_id, 'before', o.before, 'payload', o.payload, 'status', o.status,
    'attempts', o.attempts, 'nextAttemptAt', o.next_attempt_at, 'lastError', o.last_error, 'lastErrorDetail', o.last_error_detail,
    'daftraAfter', o.daftra_after, 'version', o.version, 'createdAt', o.created_at, 'updatedAt', o.updated_at)
$$;

create or replace function public.cust_read_identity(p_account_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare a public.customer_accounts%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  select * into a from public.customer_accounts where id = p_account_id;
  if not found then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'account', public.fin_customer_account_json(a.id),
    'current', (select public.cust_identity_version_json(v) from public.customer_identity_versions v where v.id = a.identity_version_id),
    'history', coalesce((select jsonb_agg(public.cust_identity_version_json(v) order by v.version_no desc)
      from (select * from public.customer_identity_versions x where x.customer_account_id = a.id order by x.version_no desc limit 50) v), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('linkId', l.id, 'linkStatus', l.status, 'role', l.role,
        'linkVersion', l.version, 'client', public.daftra_client_json(c)) order by l.id)
      from public.daftra_client_links l join public.daftra_clients c on c.daftra_client_id = l.daftra_client_id
      where l.customer_account_id = a.id and l.status in ('linked', 'conflict', 'suggested', 'needs_review')), '[]'::jsonb),
    'sourceKeys', coalesce((select jsonb_agg(s.source_key order by s.source_key) from public.installation_entity_sources s
      where s.customer_account_id = a.id), '[]'::jsonb),
    'outbox', coalesce((select jsonb_agg(public.daftra_outbox_json(o) order by o.id desc)
      from (select * from public.daftra_outbox x where x.customer_account_id = a.id order by x.id desc limit 10) o), '[]'::jsonb),
    'state', public.cust_identity_state(a.id));
end;
$$;

-- The buyer printed on a claim statement: the identity version it was issued with, else the live account.
create or replace function public.cust_statement_buyer(p_statement_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(
    (select public.cust_identity_version_json(v) || jsonb_build_object('snapshot', true)
       from public.installation_claim_statements s join public.customer_identity_versions v on v.id = s.identity_version_id
      where s.id = p_statement_id),
    (select jsonb_build_object('legalName', a.legal_name, 'legalNameEn', a.legal_name_en, 'vatNumber', a.vat_number,
        'taxGroupVatNumber', a.tax_group_vat_number, 'crNumber', a.cr_number, 'nationalAddress', a.national_address, 'snapshot', false)
       from public.installation_claim_statements s join public.customer_accounts a on a.id = s.customer_account_id
      where s.id = p_statement_id))
$$;

-- The account JSON and the claim statement read gain the new keys. Each is redefined from its own current definition
-- with one exact insertion (same method as 20261216160000_installation_accountant_reads.sql).
do $$
declare fid oid; def text; n integer; old_text text; new_text text;
begin
  select p.oid into strict fid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fin_customer_account_json';
  def := pg_get_functiondef(fid);
  old_text := '''version'', a.version,';
  new_text := '''version'', a.version, ''tradeName'', a.trade_name, ''nationalAddress'', a.national_address, '
    || '''identityVersionId'', a.identity_version_id, ''identityState'', public.cust_identity_state(a.id),';
  n := (length(def) - length(replace(def, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception 'expected one version key in fin_customer_account_json, found %', n; end if;
  execute replace(def, old_text, new_text);

  select p.oid into strict fid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'inst_read_claim_statement';
  def := pg_get_functiondef(fid);
  old_text := '''version'', s.version, ''totals'', totals,';
  new_text := '''version'', s.version, ''buyer'', public.cust_statement_buyer(s.id), ''totals'', totals,';
  n := (length(def) - length(replace(def, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception 'expected one version key in inst_read_claim_statement, found %', n; end if;
  execute replace(def, old_text, new_text);
end;
$$;

-- D. Approval -------------------------------------------------------------------------------------------------

create or replace function public.cust_approve_identity(p_account_id bigint, p_expected_version integer, p_payload jsonb,
  p_daftra_before jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; acct public.customer_accounts%rowtype; v public.customer_identity_versions%rowtype; before_state jsonb;
  idn jsonb; addr jsonb; keys text[]; dup_ids bigint[]; daftra_id bigint; branch_id bigint; file_id bigint; why text;
  primary_link public.daftra_client_links%rowtype; k text; d bigint; l record; o record; next_no integer;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if jsonb_typeof(p_payload) is distinct from 'object' or jsonb_typeof(p_payload->'identity') is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_payload) x where x <> all(array['identity', 'invoiceBranchId', 'daftraClientId',
       'duplicateDaftraClientIds', 'sourceKeys', 'evidenceFileId', 'reason', 'daftraPayload'])) then
    raise exception 'FIN_IDENTITY_INVALID' using errcode = 'P0001'; end if;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'cust_approve_identity', p_fingerprint);
  if replay is not null then return replay || jsonb_build_object('replayed', true); end if;

  select * into acct from public.customer_accounts where id = p_account_id for update;
  if not found then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
  if acct.kind <> 'company' then raise exception 'FIN_NOT_COMPANY' using errcode = 'PT409'; end if;
  if acct.version is distinct from p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;

  idn := p_payload->'identity';
  addr := idn->'nationalAddress';
  why := btrim(coalesce(p_payload->>'reason', ''));
  if length(why) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
  begin
    file_id := (p_payload->>'evidenceFileId')::bigint;
    branch_id := (p_payload->>'invoiceBranchId')::bigint;
    daftra_id := (p_payload->>'daftraClientId')::bigint;
    select coalesce(array_agg(x::bigint), '{}') into dup_ids from jsonb_array_elements_text(coalesce(p_payload->'duplicateDaftraClientIds', '[]')) x;
    select coalesce(array_agg(distinct lower(btrim(x))), '{}') into keys from jsonb_array_elements_text(coalesce(p_payload->'sourceKeys', '[]')) x;
  exception when others then raise exception 'FIN_IDENTITY_INVALID' using errcode = 'P0001';
  end;
  if cardinality(keys) > 20 or exists (select 1 from unnest(keys) x where x !~ '^[a-z0-9_]{2,40}$') then
    raise exception 'FIN_IDENTITY_INVALID' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.finance_files f where f.id = file_id and f.purpose = 'identity_evidence') then
    raise exception 'FIN_EVIDENCE_INVALID' using errcode = 'P0001'; end if;
  if branch_id is not null and not exists (select 1 from public.customer_account_branches b
      where b.id = branch_id and b.customer_account_id = acct.id and b.status = 'active') then
    raise exception 'FIN_BRANCH_INVALID' using errcode = 'P0001'; end if;

  if daftra_id is not null then
    select * into primary_link from public.daftra_client_links
      where daftra_client_id = daftra_id and customer_account_id = acct.id and status = 'linked' for update;
    if not found then raise exception 'DAFTRA_NOT_LINKED' using errcode = 'PT409'; end if;
    if jsonb_typeof(p_daftra_before) is distinct from 'object' or jsonb_typeof(p_payload->'daftraPayload') is distinct from 'object'
       or p_payload->'daftraPayload' = '{}'::jsonb then
      raise exception 'DAFTRA_BEFORE_REQUIRED' using errcode = 'P0001'; end if;
    if exists (select 1 from public.daftra_outbox x where x.customer_account_id = acct.id and x.status = 'sending') then
      raise exception 'DAFTRA_WRITE_IN_PROGRESS' using errcode = 'PT409'; end if;
  end if;
  foreach d in array dup_ids loop
    if d = daftra_id or not exists (select 1 from public.daftra_client_links x where x.daftra_client_id = d
        and x.customer_account_id = acct.id and x.status in ('suggested', 'needs_review', 'conflict', 'rejected')) then
      raise exception 'DAFTRA_DUPLICATE_INVALID' using errcode = 'P0001'; end if;
  end loop;
  foreach k in array keys loop
    if exists (select 1 from public.installation_entity_sources s where s.source_key = k and s.customer_account_id <> acct.id) then
      raise exception 'FIN_SOURCE_KEY_TAKEN' using errcode = 'PT409'; end if;
  end loop;

  select coalesce(max(version_no), 0) + 1 into next_no from public.customer_identity_versions where customer_account_id = acct.id;
  before_state := public.fin_customer_account_json(acct.id);
  begin
    insert into public.customer_identity_versions (customer_account_id, version_no, legal_name, legal_name_en, trade_name, vat_number,
        tax_group_vat_number, cr_number, national_address, invoice_branch_id, daftra_client_id, source_keys, evidence_file_id, reason,
        approved_by_user_id, previous_version_id)
      values (acct.id, next_no, btrim(coalesce(idn->>'legalName', '')), btrim(coalesce(idn->>'legalNameEn', '')),
        btrim(coalesce(idn->>'tradeName', '')), idn->>'vatNumber', nullif(btrim(coalesce(idn->>'taxGroupVatNumber', '')), ''),
        idn->>'crNumber', addr - 'shortAddress' || case when coalesce(addr->>'shortAddress', '') = '' then '{}'::jsonb
          else jsonb_build_object('shortAddress', addr->>'shortAddress') end,
        branch_id, daftra_id, keys, file_id, why, p_actor_user_id, acct.identity_version_id)
      returning * into v;
    update public.customer_accounts set legal_name = v.legal_name, legal_name_en = v.legal_name_en, trade_name = v.trade_name,
        vat_status = 'registered', vat_number = v.vat_number, cr_number = v.cr_number, tax_group_vat_number = v.tax_group_vat_number,
        national_address = v.national_address,
        address = jsonb_build_object('line', concat_ws(' ', v.national_address->>'buildingNumber', v.national_address->>'street')
          || '، ' || (v.national_address->>'district'), 'city', v.national_address->>'city', 'postalCode', v.national_address->>'postalCode'),
        identity_version_id = v.id, version = version + 1, updated_by_user_id = p_actor_user_id, updated_at = now()
      where id = acct.id returning * into acct;
  exception
    when check_violation or not_null_violation or invalid_text_representation or null_value_not_allowed then
      raise exception 'FIN_IDENTITY_INVALID' using errcode = 'P0001';
    when unique_violation then raise exception 'FIN_CUSTOMER_ACCOUNT_EXISTS' using errcode = 'PT409';
  end;

  if daftra_id is not null then
    update public.daftra_client_links set role = 'primary', updated_at = now() where id = primary_link.id and role <> 'primary';
    perform public.daftra_log(primary_link.id, 'identity_approved', primary_link.status, primary_link.status, 'version ' || v.version_no, p_actor_user_id);
  end if;
  for l in select x.id, x.status from public.daftra_client_links x
           where x.customer_account_id = acct.id and x.daftra_client_id = any(dup_ids) and x.role <> 'duplicate' for update loop
    update public.daftra_client_links set role = 'duplicate', version = version + 1, updated_at = now() where id = l.id;
    perform public.daftra_log(l.id, 'marked_duplicate', l.status, l.status, 'version ' || v.version_no, p_actor_user_id);
  end loop;
  foreach k in array keys loop perform public.inst_save_entity_source(k, acct.id, p_actor_user_id); end loop;

  for o in select x.id, x.link_id from public.daftra_outbox x
           where x.customer_account_id = acct.id and x.status in ('queued', 'retry', 'needs_attention') for update loop
    update public.daftra_outbox set status = 'superseded', version = version + 1, updated_at = now() where id = o.id;
    perform public.daftra_log(o.link_id, 'write_superseded', null, 'superseded', 'outbox ' || o.id, p_actor_user_id);
  end loop;
  if daftra_id is not null then
    insert into public.daftra_outbox (customer_account_id, identity_version_id, daftra_client_id, link_id, before, payload)
      values (acct.id, v.id, daftra_id, primary_link.id, p_daftra_before, p_payload->'daftraPayload');
    perform public.daftra_log(primary_link.id, 'write_queued', null, 'queued', 'version ' || v.version_no, p_actor_user_id);
  end if;

  insert into public.customer_account_events (customer_account_id, action, before_state, after_state, actor_user_id, actor_role, worker_request_id)
    values (acct.id, 'identity_approved', before_state, public.fin_customer_account_json(acct.id), p_actor_user_id, 'accountant',
      left(btrim(coalesce(p_worker_request_id, '')), 200));
  perform public.aw_audit('finance', 'customer_account', acct.id, acct.legal_name, 'identity_approved', p_actor_user_id, 'accountant',
    before_state, public.fin_customer_account_json(acct.id),
    jsonb_build_object('workerRequestId', left(coalesce(p_worker_request_id, ''), 200), 'identityVersionId', v.id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'cust_approve_identity', p_fingerprint,
    public.cust_read_identity(acct.id, p_actor_user_id)) || jsonb_build_object('replayed', false);
end;
$$;

-- Z. Grants: service_role only (Task 3 appends its functions to this list). ----------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.cust_national_address_valid(jsonb)', 'public.cust_identity_state(bigint)',
    'public.cust_identity_version_json(public.customer_identity_versions)', 'public.daftra_outbox_json(public.daftra_outbox)',
    'public.cust_read_identity(bigint, bigint)', 'public.cust_statement_buyer(bigint)',
    'public.cust_approve_identity(bigint, integer, jsonb, jsonb, uuid, text, bigint, text)',
    'public.installation_claim_statement_identity_snapshot()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
```

Before running, verify three assumptions and fix the migration text if one is false (do not guess):
`grep -n "customer_account_events_action_check\|constraint" supabase/migrations/20261209090000_aw_finance_parties.sql | head` (the action check is the unnamed column check, so its name is `customer_account_events_action_check`); `grep -n "guard_aw_finance_append_only" supabase/migrations/*.sql | head -3` (the guard's message contains `append`; if not, change the two `'append'` expectations in the test to the guard's actual word); `grep -n "aw_idempotency_finish" -A6 supabase/migrations/20261209093000_aw_helpers.sql | head` (it returns its jsonb argument; replay returns the same stored value).

- [ ] **Step 4: Run the checks**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_identity.sql`
Expected: PASS (exit 0, ends with `ROLLBACK`).

- [ ] **Step 5: Re-run the neighbouring checks** (the account JSON and the claim read changed):

```bash
for f in daftra_client_sync installation_claims installation_accountant_reads aw_finance_commands aw_finance_privileges; do
  sh supabase/tests/run_aw_finance_checks.sh supabase/tests/$f.sql || echo "FAILED $f"; done
```
Expected: no `FAILED` line.

- [ ] **Step 6: Add the issue-path snapshot assertion** to the end of `supabase/tests/installation_claims.sql`, just before its final `rollback;`, using the issued statement that file already creates (find it with `grep -n "inst_issue_claim_statement" supabase/tests/installation_claims.sql`):

```sql
-- Billing identity (20261219100000): an issued statement keeps the account's identity version at issue time.
do $$
declare s public.installation_claim_statements%rowtype;
begin
  select * into s from public.installation_claim_statements where status = 'issued' order by id limit 1;
  if s.identity_version_id is distinct from (select identity_version_id from public.customer_accounts where id = s.customer_account_id) then
    raise exception 'issued statement did not snapshot the identity version'; end if;
end $$;
```
Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_claims.sql` → PASS.

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20261219100000_customer_billing_identity.sql supabase/tests/customer_identity.sql supabase/tests/installation_claims.sql
git commit -m "feat(db): approved billing identity versions, link roles, Daftra outbox, statement snapshot

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Migration part 2 — outbox claim, record and manual retry

**Files:**
- Modify: `supabase/migrations/20261219100000_customer_billing_identity.sql` (insert section E before section Z; extend the Z list)
- Modify: `supabase/tests/customer_identity.sql` (append before `rollback;`)

**Interfaces:**
- Consumes: `daftra_outbox`, `daftra_outbox_json`, `daftra_log` (Task 2).
- Produces:
  - `public.daftra_outbox_claim() → jsonb` (one job as `daftra_outbox_json`, or SQL null)
  - `public.daftra_outbox_record(p_outbox_id bigint, p_outcome text, p_error_code text, p_error_detail text, p_daftra_after jsonb) → jsonb`; `p_outcome` ∈ `done` | `retry` | `needs_attention`
  - `public.daftra_outbox_retry(p_outbox_id bigint, p_expected_version integer, p_new_before jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '') → jsonb`

- [ ] **Step 1: Append the failing checks** to `supabase/tests/customer_identity.sql` (before `rollback;`):

```sql
-- 9. Outbox: claim, retry schedule, needs_attention after 6 attempts, done, manual retry, never a duplicate.
reset role;
set local role service_role;
do $$
declare j jsonb; o public.daftra_outbox%rowtype; i integer;
begin
  j := public.daftra_outbox_claim();
  if j is null or j->>'status' <> 'sending' or (j->>'attempts')::int <> 1 or (j->>'daftraClientId')::bigint <> 990001 then
    raise exception 'claim wrong: %', j; end if;
  if public.daftra_outbox_claim() is not null then raise exception 'a second claim found work while one is sending'; end if;
  perform public.daftra_outbox_record((j->>'id')::bigint, 'retry', 'DAFTRA_HTTP_503', '', null);
  select * into o from public.daftra_outbox where id = (j->>'id')::bigint;
  if o.status <> 'retry' or o.next_attempt_at < now() + interval '4 minutes' or o.next_attempt_at > now() + interval '6 minutes' then
    raise exception 'first retry should be ~5 minutes'; end if;
  for i in 2..6 loop
    update public.daftra_outbox set next_attempt_at = now() - interval '1 second' where id = o.id;
    j := public.daftra_outbox_claim();
    perform public.daftra_outbox_record((j->>'id')::bigint, 'retry', 'DAFTRA_TIMEOUT', '', null);
  end loop;
  select * into o from public.daftra_outbox where id = o.id;
  if o.status <> 'needs_attention' or o.attempts <> 6 or o.last_error <> 'DAFTRA_TIMEOUT' then
    raise exception 'after 6 attempts expected needs_attention, got % / %', o.status, o.attempts; end if;
end $$;
select pg_temp.expect($q$ select public.daftra_outbox_record((select id from public.daftra_outbox where status = 'needs_attention'),
  'done', '', '', null) $q$, 'DAFTRA_OUTBOX_NOT_SENDING');
select pg_temp.expect($q$ select public.daftra_outbox_retry((select id from public.daftra_outbox where status = 'needs_attention'),
  1, null, gen_random_uuid(), 'fp', pg_temp.id('tech'), '') $q$, 'AW_ACTOR');
select pg_temp.expect($q$ select public.daftra_outbox_retry((select id from public.daftra_outbox where status = 'superseded'),
  (select version from public.daftra_outbox where status = 'superseded'), null, gen_random_uuid(), 'fp', pg_temp.id('acc'), '') $q$,
  'DAFTRA_OUTBOX_NOT_RETRYABLE');
do $$
declare o public.daftra_outbox%rowtype; j jsonb;
begin
  select * into o from public.daftra_outbox where status = 'needs_attention';
  perform public.daftra_outbox_retry(o.id, o.version, jsonb_build_object('business_name', 'Changed in Daftra'),
    gen_random_uuid(), 'fp-r', pg_temp.id('acc'), 'req-r');
  select * into o from public.daftra_outbox where id = o.id;
  if o.status <> 'queued' or o.attempts <> 0 or o.before->>'business_name' <> 'Changed in Daftra' then raise exception 'retry did not requeue'; end if;
  j := public.daftra_outbox_claim();
  perform public.daftra_outbox_record((j->>'id')::bigint, 'done', '', '', jsonb_build_object('bn2', '7010000011'));
  if (select status from public.daftra_outbox where id = o.id) <> 'done' then raise exception 'done not recorded'; end if;
end $$;

-- 10. A row whose link is no longer a linked primary is never claimed; it is parked as needs_attention.
--     (The superseded version-1 row is repointed at the duplicate link to simulate it.)
reset role;
update public.daftra_outbox set status = 'queued', daftra_client_id = 990002, link_id = pg_temp.id('link2'), next_attempt_at = now()
  where status = 'superseded';
set local role service_role;
do $$ begin
  if public.daftra_outbox_claim() is not null then raise exception 'claimed a duplicate link'; end if;
  if (select status || ':' || last_error from public.daftra_outbox where daftra_client_id = 990002) <> 'needs_attention:DAFTRA_LINK_NOT_PRIMARY' then
    raise exception 'duplicate row not parked'; end if;
end $$;

-- 11. A row stuck in sending for 15 minutes returns to retry.
reset role;
update public.daftra_outbox set status = 'sending', claimed_at = now() - interval '16 minutes' where daftra_client_id = 990001 and status = 'done';
set local role service_role;
do $$ begin
  perform public.daftra_outbox_claim();
  if (select last_error from public.daftra_outbox where daftra_client_id = 990001) <> 'DAFTRA_SENDING_STALE' then
    raise exception 'stale sending row not recovered'; end if;
end $$;
```

Also add the three functions to the `foreach f in array` list of check block 0.

- [ ] **Step 2: Run to verify it fails**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_identity.sql`
Expected: FAIL (`function public.daftra_outbox_claim() does not exist`).

- [ ] **Step 3: Insert section E** into the migration, before section Z:

```sql
-- E. Outbox (system runner and accountant retry) -------------------------------------------------------------

-- One job for the runner, oldest due first. Rows whose link stopped being a linked primary are parked; a row left in
-- sending for 15 minutes (a crashed run) returns to retry: the runner re-reads Daftra before any write.
create or replace function public.daftra_outbox_claim()
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare o public.daftra_outbox%rowtype; x record;
begin
  for x in select b.id, b.link_id from public.daftra_outbox b
           where b.status = 'sending' and b.claimed_at < now() - interval '15 minutes' for update skip locked loop
    update public.daftra_outbox set status = 'retry', claimed_at = null, next_attempt_at = now(), last_error = 'DAFTRA_SENDING_STALE',
      version = version + 1, updated_at = now() where id = x.id;
    perform public.daftra_log(x.link_id, 'write_retry', 'sending', 'retry', 'DAFTRA_SENDING_STALE', null);
  end loop;
  for x in select b.id, b.link_id from public.daftra_outbox b join public.daftra_client_links l on l.id = b.link_id
           where b.status in ('queued', 'retry') and not (l.status = 'linked' and l.role = 'primary' and l.daftra_client_id = b.daftra_client_id)
           for update of b skip locked loop
    update public.daftra_outbox set status = 'needs_attention', last_error = 'DAFTRA_LINK_NOT_PRIMARY', version = version + 1,
      updated_at = now() where id = x.id;
    perform public.daftra_log(x.link_id, 'write_needs_attention', null, 'needs_attention', 'DAFTRA_LINK_NOT_PRIMARY', null);
  end loop;
  if exists (select 1 from public.daftra_outbox where status = 'sending') then return null; end if;
  select b.* into o from public.daftra_outbox b
    where b.status in ('queued', 'retry') and b.next_attempt_at <= now()
    order by b.next_attempt_at, b.id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.daftra_outbox set status = 'sending', attempts = attempts + 1, claimed_at = now(), version = version + 1,
    updated_at = now() where id = o.id returning * into o;
  perform public.daftra_log(o.link_id, 'write_sent', null, 'sending', 'attempt ' || o.attempts, null);
  return public.daftra_outbox_json(o);
end;
$$;

create or replace function public.daftra_outbox_record(p_outbox_id bigint, p_outcome text, p_error_code text, p_error_detail text,
  p_daftra_after jsonb)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare o public.daftra_outbox%rowtype; outcome text := p_outcome;
  delays constant interval[] := array['5 minutes', '15 minutes', '1 hour', '6 hours', '6 hours']::interval[];
begin
  if outcome not in ('done', 'retry', 'needs_attention') or coalesce(p_error_code, '') !~ '^[A-Z0-9_]{0,64}$'
     or (p_daftra_after is not null and jsonb_typeof(p_daftra_after) <> 'object') then
    raise exception 'DAFTRA_OUTCOME_INVALID' using errcode = 'P0001'; end if;
  select * into o from public.daftra_outbox where id = p_outbox_id for update;
  if not found then raise exception 'DAFTRA_OUTBOX_NOT_FOUND' using errcode = 'P0001'; end if;
  if o.status <> 'sending' then raise exception 'DAFTRA_OUTBOX_NOT_SENDING' using errcode = 'PT409'; end if;
  if outcome = 'retry' and o.attempts >= 6 then outcome := 'needs_attention'; end if;
  update public.daftra_outbox set status = outcome, claimed_at = null,
      next_attempt_at = case when outcome = 'retry' then now() + delays[least(o.attempts, 5)] else next_attempt_at end,
      last_error = coalesce(p_error_code, ''), last_error_detail = left(coalesce(p_error_detail, ''), 300),
      daftra_after = coalesce(p_daftra_after, daftra_after), version = version + 1, updated_at = now()
    where id = o.id returning * into o;
  perform public.daftra_log(o.link_id, 'write_' || outcome, 'sending', outcome, coalesce(p_error_code, ''), null);
  return public.daftra_outbox_json(o);
end;
$$;

-- The accountant requeues a job from needs_attention or retry. p_new_before (the Daftra record read just now) replaces
-- the stored one only when the accountant accepted the record as it is in Daftra.
create or replace function public.daftra_outbox_retry(p_outbox_id bigint, p_expected_version integer, p_new_before jsonb,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; o public.daftra_outbox%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'daftra_outbox_retry', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into o from public.daftra_outbox where id = p_outbox_id for update;
  if not found then raise exception 'DAFTRA_OUTBOX_NOT_FOUND' using errcode = 'P0001'; end if;
  if o.status not in ('needs_attention', 'retry') then raise exception 'DAFTRA_OUTBOX_NOT_RETRYABLE' using errcode = 'PT409'; end if;
  if o.version is distinct from p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if p_new_before is not null and jsonb_typeof(p_new_before) <> 'object' then raise exception 'DAFTRA_BEFORE_REQUIRED' using errcode = 'P0001'; end if;
  update public.daftra_outbox set status = 'queued', attempts = 0, next_attempt_at = now(), last_error = '', last_error_detail = '',
      before = coalesce(p_new_before, before), version = version + 1, updated_at = now()
    where id = o.id returning * into o;
  perform public.daftra_log(o.link_id, 'write_requeued', null, 'queued', '', p_actor_user_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'daftra_outbox_retry', p_fingerprint, public.daftra_outbox_json(o));
end;
$$;
```

Append to the Z list: `'public.daftra_outbox_claim()', 'public.daftra_outbox_record(bigint, text, text, text, jsonb)', 'public.daftra_outbox_retry(bigint, integer, jsonb, uuid, text, bigint, text)'`.

- [ ] **Step 4: Run the checks**

Run: `sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_identity.sql`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261219100000_customer_billing_identity.sql supabase/tests/customer_identity.sql
git commit -m "feat(db): Daftra outbox claim, result and accountant retry with fixed retry schedule

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Worker identity rules (pure module)

**Files:**
- Create: `edge-api/src/services/customerIdentity.js`
- Test: `edge-api/test/customerIdentity.test.js`

**Interfaces:**
- Consumes: Task 1 mapping file (adjust `DAFTRA_ADDRESS_MAPPING`, `DAFTRA_READ_ONLY_KEYS`, `SUSPENDED_KEY` to what it recorded; the code below is the fallback mapping).
- Produces:
  - `normalizeIdentity(input) → { value, errors }` — `value` has `legalName, legalNameEn, tradeName, vatNumber, taxGroupVatNumber|null, crNumber, nationalAddress{buildingNumber, street, district, city, postalCode, additionalNumber, shortAddress?}`; `errors` is `{ [field]: "required" | "invalid" }`.
  - `DAFTRA_IDENTITY_KEYS: string[]`
  - `toDaftraIdentity(identity) → object` (only `DAFTRA_IDENTITY_KEYS`)
  - `pickDaftraIdentity(rawClient) → object` (only `DAFTRA_IDENTITY_KEYS`, trimmed strings)
  - `diffFields(before, after) → Array<{ field, from, to }>`
  - `buildDaftraPut(rawClient, approved) → { Client: object }`
  - `isSuspended(rawClient) → boolean`
  - `identityFingerprint(daftraIdentity) → Promise<string>` (64 hex)
  - `accountIdentity(account) → identity` (RentIT current values in the `normalizeIdentity` shape)

- [ ] **Step 1: Write the failing test** `edge-api/test/customerIdentity.test.js`:

```js
// edge-api/test/customerIdentity.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { DAFTRA_IDENTITY_KEYS, accountIdentity, buildDaftraPut, diffFields, identityFingerprint, isSuspended, normalizeIdentity,
  pickDaftraIdentity, toDaftraIdentity } from "../src/services/customerIdentity.js";

const GOOD = { legalName: " شركة [CHECK] ", legalNameEn: "", tradeName: "", vatNumber: "399990000000113", taxGroupVatNumber: "",
  crNumber: "7010000011", nationalAddress: { buildingNumber: "4416", street: "شارع 11", district: "الصناعية الأولى", city: "الدمام",
    postalCode: "32234", additionalNumber: "7590", shortAddress: "EDGA4416" } };

test("normalizeIdentity trims, converts Arabic digits and accepts a complete identity", () => {
  const { value, errors } = normalizeIdentity({ ...GOOD, crNumber: "٧٠١٠٠٠٠٠١١" });
  assert.deepEqual(errors, {});
  assert.equal(value.legalName, "شركة [CHECK]");
  assert.equal(value.crNumber, "7010000011");
  assert.equal(value.taxGroupVatNumber, null);
  assert.equal(value.nationalAddress.shortAddress, "EDGA4416");
});

test("normalizeIdentity reports every missing or invalid field by name", () => {
  const { errors } = normalizeIdentity({ legalName: "x", vatNumber: "300", crNumber: "", taxGroupVatNumber: "12",
    nationalAddress: { buildingNumber: "44", street: "", district: "d", city: "c", postalCode: "1", additionalNumber: "", shortAddress: "abc" } });
  assert.deepEqual(errors, { legalName: "invalid", vatNumber: "invalid", crNumber: "required", taxGroupVatNumber: "invalid",
    "nationalAddress.buildingNumber": "invalid", "nationalAddress.street": "required", "nationalAddress.postalCode": "invalid",
    "nationalAddress.additionalNumber": "required", "nationalAddress.shortAddress": "invalid" });
  assert.equal(normalizeIdentity(null).errors.legalName, "required");
});

test("toDaftraIdentity maps only identity keys and never sends the short address", () => {
  const d = toDaftraIdentity(normalizeIdentity(GOOD).value);
  assert.deepEqual(Object.keys(d).sort(), [...DAFTRA_IDENTITY_KEYS].sort());
  assert.equal(d.bn1, "399990000000113");
  assert.equal(d.bn2, "7010000011");
  assert.ok(!JSON.stringify(d).includes("EDGA4416"));
});

test("pickDaftraIdentity reads data.Client, data or Client shapes and ignores other fields", () => {
  const raw = { id: 5, business_name: " A ", bn1: "399990000000113", email: "x@y", balance: 9 };
  for (const shape of [raw, { Client: raw }]) {
    const p = pickDaftraIdentity(shape);
    assert.equal(p.business_name, "A");
    assert.equal(p.email, undefined);
    assert.equal(p.address1, "");
  }
});

test("diffFields lists changed keys only, in key order", () => {
  assert.deepEqual(diffFields({ a: "1", b: "2" }, { a: "1", b: "3", c: "" }), [{ field: "b", from: "2", to: "3" }]);
  assert.deepEqual(diffFields({ a: "1" }, { a: "1" }), []);
});

test("buildDaftraPut keeps every other field, drops read-only keys and replaces approved fields", () => {
  const raw = { id: 5, created: "x", modified: "y", business_name: "Old", email: "keep@x.test", notes: "keep", bn1: "",
    ClientAddress: [{ id: 1, address1: "keep" }] };
  const body = buildDaftraPut({ Client: raw }, { business_name: "New", bn1: "399990000000113" });
  assert.deepEqual(body, { Client: { business_name: "New", email: "keep@x.test", notes: "keep", bn1: "399990000000113",
    ClientAddress: [{ id: 1, address1: "keep" }] } });
  assert.throws(() => buildDaftraPut(raw, { email: "x" }), /DAFTRA_PAYLOAD_KEY/);
});

test("identityFingerprint is stable under key order and changes with a value", async () => {
  const a = await identityFingerprint({ bn1: "1", business_name: "A" });
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, await identityFingerprint({ business_name: "A", bn1: "1" }));
  assert.notEqual(a, await identityFingerprint({ business_name: "B", bn1: "1" }));
});

test("isSuspended and accountIdentity", () => {
  assert.equal(isSuspended({ suspend: "1" }), true);
  assert.equal(isSuspended({ Client: { suspend: 0 } }), false);
  const acct = { legalName: "A", legalNameEn: "", tradeName: "", vatNumber: "399990000000113", crNumber: null, taxGroupVatNumber: null,
    nationalAddress: null };
  assert.equal(accountIdentity(acct).crNumber, "");
  assert.equal(accountIdentity(acct).nationalAddress.city, "");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test edge-api/test/customerIdentity.test.js`
Expected: FAIL (`Cannot find module .../customerIdentity.js`).

- [ ] **Step 3: Implement** `edge-api/src/services/customerIdentity.js`:

```js
// edge-api/src/services/customerIdentity.js
// Billing identity rules (docs/superpowers/specs/2026-12-19-billing-identity-design.md section 3) and the Daftra mapping
// verified in docs/superpowers/specs/2026-12-19-daftra-field-mapping.md. Pure functions: no I/O, no logging.

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const digits = (v) => String(v ?? "").replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) & 0xf)).replace(/[\s-]/g, "");
const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

const VAT = /^3[0-9]{13}3$/;
const RULES = Object.freeze({
  legalName: { required: true, min: 2, max: 300 },
  legalNameEn: { max: 300 },
  tradeName: { max: 200 },
  vatNumber: { required: true, digits: true, pattern: VAT },
  taxGroupVatNumber: { digits: true, pattern: VAT },
  crNumber: { required: true, digits: true, pattern: /^[0-9]{10}$/ },
});
const ADDRESS_RULES = Object.freeze({
  buildingNumber: { required: true, digits: true, pattern: /^[0-9]{4}$/ },
  street: { required: true, min: 1, max: 120 },
  district: { required: true, min: 1, max: 120 },
  city: { required: true, min: 1, max: 80 },
  postalCode: { required: true, digits: true, pattern: /^[0-9]{5}$/ },
  additionalNumber: { required: true, digits: true, pattern: /^[0-9]{4}$/ },
  shortAddress: { upper: true, pattern: /^[A-Z]{4}[0-9]{4}$/ },
});

function check(rule, raw) {
  let value = rule.digits ? digits(raw) : clean(raw);
  if (rule.upper) value = value.toUpperCase().replace(/\s/g, "");
  if (!value) return { value: "", error: rule.required ? "required" : null };
  if (rule.pattern && !rule.pattern.test(value)) return { value, error: "invalid" };
  if ((rule.min && value.length < rule.min) || (rule.max && value.length > rule.max)) return { value, error: "invalid" };
  return { value, error: null };
}

export function normalizeIdentity(input) {
  const src = input && typeof input === "object" ? input : {};
  const addr = src.nationalAddress && typeof src.nationalAddress === "object" ? src.nationalAddress : {};
  const value = { nationalAddress: {} };
  const errors = {};
  for (const [key, rule] of Object.entries(RULES)) {
    const r = check(rule, src[key]);
    value[key] = r.value;
    if (r.error) errors[key] = r.error;
  }
  for (const [key, rule] of Object.entries(ADDRESS_RULES)) {
    const r = check(rule, addr[key]);
    if (r.value || key !== "shortAddress") value.nationalAddress[key] = r.value;
    if (r.error) errors[`nationalAddress.${key}`] = r.error;
  }
  value.taxGroupVatNumber = value.taxGroupVatNumber || null;
  return { value, errors };
}

// Fallback mapping (no dedicated Daftra fields); Task 1 of the plan replaces it if Daftra has them.
const DAFTRA_ADDRESS_MAPPING = Object.freeze({
  address1: (a) => [a.buildingNumber, a.street].filter(Boolean).join(" "),
  address2: (a) => [a.district, a.additionalNumber].filter(Boolean).join(" - "),
  city: (a) => a.city,
  postal_code: (a) => a.postalCode,
  country_code: () => "SA",
});
export const DAFTRA_IDENTITY_KEYS = Object.freeze(["business_name", "bn1", "bn2", ...Object.keys(DAFTRA_ADDRESS_MAPPING)]);
const DAFTRA_READ_ONLY_KEYS = Object.freeze(["id", "created", "modified"]);
const SUSPENDED_KEY = "suspend";

export function toDaftraIdentity(identity) {
  const a = identity.nationalAddress || {};
  return { business_name: identity.legalName, bn1: identity.vatNumber, bn2: identity.crNumber,
    ...Object.fromEntries(Object.entries(DAFTRA_ADDRESS_MAPPING).map(([key, fn]) => [key, clean(fn(a))])) };
}

const unwrap = (raw) => raw?.Client ?? raw ?? {};
export const pickDaftraIdentity = (raw) => {
  const c = unwrap(raw);
  return Object.fromEntries(DAFTRA_IDENTITY_KEYS.map((key) => [key, clean(c[key])]));
};
export const isSuspended = (raw) => String(unwrap(raw)[SUSPENDED_KEY] ?? "0") === "1";

export function diffFields(before, after) {
  return Object.keys(after).filter((key) => clean(before?.[key]) !== clean(after[key]))
    .map((field) => ({ field, from: clean(before?.[field]), to: clean(after[field]) }));
}

// Daftra's update is a full PUT: carry every field of the record read just now, replace only the approved ones.
export function buildDaftraPut(raw, approved) {
  for (const key of Object.keys(approved)) if (!DAFTRA_IDENTITY_KEYS.includes(key)) throw new Error("DAFTRA_PAYLOAD_KEY");
  const client = { ...unwrap(raw) };
  for (const key of DAFTRA_READ_ONLY_KEYS) delete client[key];
  return { Client: { ...client, ...approved } };
}

export async function identityFingerprint(identity) {
  const canonical = JSON.stringify(Object.keys(identity).sort().map((key) => [key, clean(identity[key])]));
  const hash = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function accountIdentity(account = {}) {
  const a = account.nationalAddress || {};
  return { legalName: account.legalName || "", legalNameEn: account.legalNameEn || "", tradeName: account.tradeName || "",
    vatNumber: account.vatNumber || "", taxGroupVatNumber: account.taxGroupVatNumber || null, crNumber: account.crNumber || "",
    nationalAddress: Object.fromEntries(Object.keys(ADDRESS_RULES).map((key) => [key, a[key] || ""])) };
}
```

- [ ] **Step 4: Run the test**

Run: `node --test edge-api/test/customerIdentity.test.js`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add edge-api/src/services/customerIdentity.js edge-api/test/customerIdentity.test.js
git commit -m "feat(edge-api): billing identity rules and Daftra full-record update builder

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Daftra GET/PUT, outbox runner and cron wiring

**Files:**
- Modify: `edge-api/src/services/daftraClients.js` (DaftraError detail; `getClient`; `putClient`; `isRetryableDaftraError`)
- Modify: `edge-api/src/db/awFinanceRpc.js` (`DAFTRA_RPC.claimOutbox`, `DAFTRA_RPC.recordOutbox`)
- Create: `edge-api/src/services/daftraOutboxRunner.js`
- Modify: `edge-api/src/services/applicationService.js` (after line 390)
- Test: `edge-api/test/daftraClients.test.js` (append), `edge-api/test/daftraOutboxRunner.test.js` (create)

**Interfaces:**
- Consumes: Task 4 (`pickDaftraIdentity`, `buildDaftraPut`, `identityFingerprint`, `isSuspended`), Task 3 SQL.
- Produces:
  - `getClient({ env, id, fetchImpl }) → Promise<rawClient>`; `putClient({ env, id, body, fetchImpl }) → Promise<void>`; both throw `DaftraError(code, detail)`.
  - `isRetryableDaftraError(error) → boolean`
  - `DAFTRA_RPC.claimOutbox` = `spec("daftra_outbox_claim", [])`, `DAFTRA_RPC.recordOutbox` = `spec("daftra_outbox_record", ["outboxId", "outcome", "errorCode", "errorDetail", "daftraAfter"])`
  - `isDaftraWritesEnabled(env)`, `runDaftraOutbox(env, { getDatabase, fetchImpl, logger, maxJobs = 5 }) → { processed, outcomes: string[] }`, `scheduleDaftraOutbox(event, env, ctx, { getDatabase, prepareEnv, fetchImpl, logger }) → boolean`

- [ ] **Step 1: Append failing tests to** `edge-api/test/daftraClients.test.js` (extend its import line with `getClient, putClient, isRetryableDaftraError`):

```js
test("getClient reads one client with GET and maps 404 to DAFTRA_CLIENT_GONE", async () => {
  const seen = [];
  const raw = await getClient({ env: ENV, id: 5, fetchImpl: async (url, init) => { seen.push([url, init.method, init.headers.apikey]);
    return json({ data: { Client: { id: 5, business_name: "A" } } }); } });
  assert.deepEqual(seen, [["https://trkeebpro.daftra.com/api2/clients/5.json", "GET", "test-key-not-real"]]);
  assert.equal(raw.business_name, "A");
  await assert.rejects(getClient({ env: ENV, id: 5, fetchImpl: async () => json({}, 404) }), { code: "DAFTRA_CLIENT_GONE" });
  await assert.rejects(getClient({ env: ENV, id: 0, fetchImpl: async () => json({}) }), { code: "DAFTRA_CLIENT_ID_INVALID" });
});

test("putClient sends one PUT with the JSON body; 4xx keeps a short detail without the key", async () => {
  let sent;
  await putClient({ env: ENV, id: 5, body: { Client: { business_name: "B" } }, fetchImpl: async (url, init) => { sent = [url, init.method, init.body]; return json({ result: "successful" }); } });
  assert.deepEqual(sent, ["https://trkeebpro.daftra.com/api2/clients/5.json", "PUT", JSON.stringify({ Client: { business_name: "B" } })]);
  const error = await putClient({ env: ENV, id: 5, body: {}, fetchImpl: async () => json({ message: "bn1 is invalid test-key-not-real" }, 422) }).catch((e) => e);
  assert.equal(error.code, "DAFTRA_HTTP_422");
  assert.ok(error.detail.includes("bn1 is invalid"));
  assert.ok(!error.detail.includes("test-key-not-real"));
  assert.equal(isRetryableDaftraError(error), false);
  for (const code of ["DAFTRA_TIMEOUT", "DAFTRA_NETWORK", "DAFTRA_HTTP_429", "DAFTRA_HTTP_503", "DAFTRA_RESPONSE_INVALID"]) {
    assert.equal(isRetryableDaftraError({ code }), true, code);
  }
});
```

- [ ] **Step 2: Write the failing runner test** `edge-api/test/daftraOutboxRunner.test.js`:

```js
// edge-api/test/daftraOutboxRunner.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { identityFingerprint, pickDaftraIdentity } from "../src/services/customerIdentity.js";
import { isDaftraWritesEnabled, runDaftraOutbox, scheduleDaftraOutbox } from "../src/services/daftraOutboxRunner.js";
import { MONITORING_ALERT_CRON } from "../src/services/monitoringAlertService.js";

const ENV = { DAFTRA_SYNC_ENABLED: "true", DAFTRA_WRITES_ENABLED: "true", DAFTRA_SUBDOMAIN: "trkeebpro", DAFTRA_API_KEY: "test-key-not-real" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const RAW = { id: 5, business_name: "Old", bn1: "399990000000113", bn2: "", address1: "", address2: "", city: "", postal_code: "",
  country_code: "SA", email: "keep@x.test" };
const PAYLOAD = { business_name: "New", bn2: "7010000011" };
const job = (over = {}) => ({ id: 7, daftraClientId: 5, before: pickDaftraIdentity(RAW), payload: PAYLOAD, attempts: 1, ...over });

function harness({ jobs = [job()], responses }) {
  const recorded = [];
  const queue = [...jobs];
  const db = { daftra: { claimOutbox: async () => queue.shift() ?? null,
    recordOutbox: async (args) => { recorded.push(args); return {}; } } };
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push(init.method); const next = responses.shift(); return typeof next === "function" ? next(url, init) : next; };
  const logs = [];
  const logger = { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
  return { recorded, calls, logs, run: () => runDaftraOutbox(ENV, { getDatabase: () => db, fetchImpl, logger }) };
}

test("writes needs DAFTRA_WRITES_ENABLED exactly true plus the sync switch and key", () => {
  assert.equal(isDaftraWritesEnabled(ENV), true);
  assert.equal(isDaftraWritesEnabled({ ...ENV, DAFTRA_WRITES_ENABLED: "1" }), false);
  assert.equal(isDaftraWritesEnabled({ ...ENV, DAFTRA_SYNC_ENABLED: "false" }), false);
  assert.equal(isDaftraWritesEnabled({ ...ENV, DAFTRA_API_KEY: "" }), false);
});

test("happy path: GET, full PUT keeping other fields, GET verify, done", async () => {
  let putBody;
  const h = harness({ responses: [json({ data: { Client: RAW } }), (_u, init) => { putBody = JSON.parse(init.body); return json({ result: "successful" }); },
    json({ data: { Client: { ...RAW, ...PAYLOAD } } })] });
  const result = await h.run();
  assert.deepEqual(h.calls, ["GET", "PUT", "GET"]);
  assert.equal(putBody.Client.email, "keep@x.test");
  assert.equal(putBody.Client.business_name, "New");
  assert.equal(putBody.Client.id, undefined);
  assert.equal(h.recorded[0].outcome, "done");
  assert.deepEqual(result, { processed: 1, outcomes: ["done"] });
});

test("a change made in Daftra after the preview stops the job without writing", async () => {
  const h = harness({ responses: [json({ data: { Client: { ...RAW, business_name: "Edited by hand" } } })] });
  await h.run();
  assert.deepEqual(h.calls, ["GET"]);
  assert.equal(h.recorded[0].outcome, "needs_attention");
  assert.equal(h.recorded[0].errorCode, "DAFTRA_CHANGED_IN_DAFTRA");
  assert.equal(h.recorded[0].daftraAfter.business_name, "Edited by hand");
});

test("a record that already holds the approved values is done without a PUT (recovery after a lost answer)", async () => {
  const h = harness({ responses: [json({ data: { Client: { ...RAW, ...PAYLOAD } } }), json({ data: { Client: { ...RAW, ...PAYLOAD } } })] });
  await h.run();
  assert.deepEqual(h.calls, ["GET", "GET"]);
  assert.equal(h.recorded[0].outcome, "done");
});

test("verification mismatch is needs_attention, never a resend", async () => {
  const h = harness({ responses: [json({ data: { Client: RAW } }), json({ result: "successful" }), json({ data: { Client: RAW } })] });
  await h.run();
  assert.deepEqual(h.calls, ["GET", "PUT", "GET"]);
  assert.equal(h.recorded[0].errorCode, "DAFTRA_VERIFY_MISMATCH");
});

test("5xx and timeouts retry; 4xx, deleted and suspended clients need attention", async () => {
  const cases = [
    [[json({}, 503)], "retry", "DAFTRA_HTTP_503"],
    [[json({ data: { Client: RAW } }), json({ message: "bad bn2" }, 422)], "needs_attention", "DAFTRA_HTTP_422"],
    [[json({}, 404)], "needs_attention", "DAFTRA_CLIENT_GONE"],
    [[json({ data: { Client: { ...RAW, suspend: "1" } } })], "needs_attention", "DAFTRA_CLIENT_SUSPENDED"],
    [[async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }], "retry", "DAFTRA_TIMEOUT"],
  ];
  for (const [responses, outcome, code] of cases) {
    const h = harness({ responses });
    await h.run();
    assert.equal(h.recorded[0].outcome, outcome, code);
    assert.equal(h.recorded[0].errorCode, code);
  }
});

test("logs never carry names, VAT numbers or the key", async () => {
  const h = harness({ responses: [json({ data: { Client: RAW } }), json({ result: "successful" }), json({ data: { Client: { ...RAW, ...PAYLOAD } } })] });
  await h.run();
  const text = JSON.stringify(h.logs);
  for (const secret of ["New", "Old", "399990000000113", "7010000011", "test-key-not-real"]) assert.ok(!text.includes(secret), secret);
});

test("at most maxJobs jobs per firing, one at a time; nothing when the queue is empty", async () => {
  const many = Array.from({ length: 8 }, (_, i) => job({ id: i + 1 }));
  const responses = many.flatMap(() => [json({ data: { Client: { ...RAW, ...PAYLOAD } } }), json({ data: { Client: { ...RAW, ...PAYLOAD } } })]);
  const h = harness({ jobs: many, responses });
  assert.equal((await h.run()).processed, 5);
  assert.equal((await harness({ jobs: [], responses: [] }).run()).processed, 0);
});

test("scheduleDaftraOutbox runs only on the alert cron with writes on", () => {
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  const opts = { getDatabase: () => ({ daftra: { claimOutbox: async () => null } }) };
  assert.equal(scheduleDaftraOutbox({ cron: "0 * * * *" }, ENV, ctx, opts), false);
  assert.equal(scheduleDaftraOutbox({ cron: MONITORING_ALERT_CRON }, { ...ENV, DAFTRA_WRITES_ENABLED: "false" }, ctx, opts), false);
  assert.equal(scheduleDaftraOutbox({ cron: MONITORING_ALERT_CRON }, ENV, ctx, opts), true);
  assert.equal(waits.length, 1);
});

test("fingerprint helper used by the routes matches the runner's comparison", async () => {
  assert.equal(await identityFingerprint(pickDaftraIdentity(RAW)), await identityFingerprint(job().before));
});
```

- [ ] **Step 3: Run both to verify they fail**

Run: `node --test edge-api/test/daftraClients.test.js edge-api/test/daftraOutboxRunner.test.js`
Expected: FAIL (`getClient` not exported; runner module missing).

- [ ] **Step 4: Implement in** `edge-api/src/services/daftraClients.js`. Replace the `DaftraError` class and append the new functions (update the header comment: the module now also sends one PUT, used only by the outbox runner):

```js
export class DaftraError extends Error {
  constructor(code, detail = "") { super(code); this.code = code; this.detail = detail; }
}
```

```js
// One client (D2). URLs and body shapes: docs/superpowers/specs/2026-12-19-daftra-field-mapping.md.
const RETRYABLE = /^DAFTRA_(TIMEOUT|NETWORK|RESPONSE_INVALID|HTTP_429|HTTP_5\d\d)$/;
export const isRetryableDaftraError = (error) => RETRYABLE.test(String(error?.code || ""));

async function clientRequest({ env, id, method, body, fetchImpl }) {
  const config = daftraConfig(env);
  if (!config) throw new DaftraError("DAFTRA_NOT_CONFIGURED");
  if (!Number.isSafeInteger(id) || id <= 0) throw new DaftraError("DAFTRA_CLIENT_ID_INVALID");
  const headers = { apikey: config.apiKey, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) };
  let response;
  try {
    response = await fetchImpl(`https://${config.subdomain}.daftra.com/api2/clients/${id}.json`, { method, headers,
      ...(body ? { body: JSON.stringify(body) } : {}), signal: globalThis.AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new DaftraError(error?.name === "TimeoutError" || error?.name === "AbortError" ? "DAFTRA_TIMEOUT" : "DAFTRA_NETWORK");
  }
  let parsed = null;
  try { parsed = await response.json(); } catch { parsed = null; }
  if (response.status === 404) throw new DaftraError("DAFTRA_CLIENT_GONE");
  if (!response.ok) {
    const detail = clean(parsed?.message ?? parsed?.errors ? JSON.stringify(parsed?.message ?? parsed?.errors) : "", 300)
      .split(config.apiKey).join("[key]");
    throw new DaftraError(`DAFTRA_HTTP_${response.status}`, detail);
  }
  return parsed;
}

export async function getClient({ env, id, fetchImpl = fetch }) {
  const body = await clientRequest({ env, id, method: "GET", fetchImpl });
  const raw = body?.data?.Client ?? body?.data ?? body?.Client;
  if (!raw || typeof raw !== "object" || Number(raw.id) !== id) throw new DaftraError("DAFTRA_RESPONSE_INVALID");
  return raw;
}

export async function putClient({ env, id, body, fetchImpl = fetch }) {
  await clientRequest({ env, id, method: "PUT", body, fetchImpl });
}
```

Note: in the 4xx test the message contains the key; the `split(...).join("[key]")` removes it. Adjust the `getClient` id check if Task 1 found Daftra returns `id` as a string (keep `Number(raw.id) !== id`, which already handles strings).

- [ ] **Step 5: Add RPC specs** in `edge-api/src/db/awFinanceRpc.js`, inside `DAFTRA_RPC` after `createAccount`:

```js
  // Billing identity outbox (20261219100000): the system runner, no actor.
  claimOutbox: spec("daftra_outbox_claim", []),
  recordOutbox: spec("daftra_outbox_record", ["outboxId", "outcome", "errorCode", "errorDetail", "daftraAfter"]),
```

- [ ] **Step 6: Implement** `edge-api/src/services/daftraOutboxRunner.js`:

```js
// edge-api/src/services/daftraOutboxRunner.js
// Daftra client updates from approved billing identities (docs/superpowers/specs/2026-12-19-billing-identity-design.md
// section 5). On the monitoring-alert cron, only when DAFTRA_WRITES_ENABLED is exactly "true" (a Worker secret, never in
// wrangler.toml) and the D1 sync switch and key are set. One job at a time, at most five per firing:
// GET → unseen change? stop → already applied? verify → full PUT → GET verify. Never resends after a failed verification.
// Writes only rows the database hands out (a linked primary link); never creates clients, invoices or ZATCA documents.
// Logs carry ids, outcomes and codes only.
import { DaftraError, getClient, isRetryableDaftraError, putClient } from "./daftraClients.js";
import { isDaftraSyncEnabled } from "./daftraClientSync.js";
import { buildDaftraPut, identityFingerprint, isSuspended, pickDaftraIdentity } from "./customerIdentity.js";
import { MONITORING_ALERT_CRON } from "./monitoringAlertService.js";

export const isDaftraWritesEnabled = (env = {}) => env?.DAFTRA_WRITES_ENABLED === "true" && isDaftraSyncEnabled(env);

const holds = (record, payload) => Object.entries(payload).every(([key, value]) => String(record[key] ?? "").trim() === String(value ?? "").trim());

async function processJob(env, job, fetchImpl) {
  const id = Number(job.daftraClientId);
  try {
    const raw = await getClient({ env, id, fetchImpl });
    if (isSuspended(raw)) return { outcome: "needs_attention", errorCode: "DAFTRA_CLIENT_SUSPENDED" };
    const current = pickDaftraIdentity(raw);
    if (!holds(current, job.payload)) {
      if (await identityFingerprint(current) !== await identityFingerprint(pickDaftraIdentity(job.before))) {
        return { outcome: "needs_attention", errorCode: "DAFTRA_CHANGED_IN_DAFTRA", daftraAfter: current };
      }
      await putClient({ env, id, body: buildDaftraPut(raw, job.payload), fetchImpl });
    }
    const after = pickDaftraIdentity(await getClient({ env, id, fetchImpl }));
    return holds(after, job.payload) ? { outcome: "done", daftraAfter: after }
      : { outcome: "needs_attention", errorCode: "DAFTRA_VERIFY_MISMATCH", daftraAfter: after };
  } catch (error) {
    const code = error instanceof DaftraError ? error.code : "DAFTRA_WRITE_FAILED";
    return { outcome: isRetryableDaftraError(error) ? "retry" : "needs_attention", errorCode: code, errorDetail: error?.detail || "" };
  }
}

export async function runDaftraOutbox(env, { getDatabase, fetchImpl = fetch, logger = console, maxJobs = 5 } = {}) {
  const daftra = getDatabase(env).daftra;
  const outcomes = [];
  for (let i = 0; i < maxJobs; i += 1) {
    const job = await daftra.claimOutbox({});
    if (!job) break;
    const r = await processJob(env, job, fetchImpl);
    await daftra.recordOutbox({ outboxId: job.id, outcome: r.outcome, errorCode: r.errorCode || "", errorDetail: r.errorDetail || "",
      daftraAfter: r.daftraAfter ?? null });
    outcomes.push(r.outcome);
    const log = { outboxId: Number(job.id), daftraClientId: Number(job.daftraClientId), attempt: Number(job.attempts) || 0,
      outcome: r.outcome, code: r.errorCode || "" };
    if (r.outcome === "done") logger.info("Daftra client update", log); else logger.warn("Daftra client update not done", log);
  }
  return { processed: outcomes.length, outcomes };
}

export function scheduleDaftraOutbox(event, env, ctx, { getDatabase, prepareEnv = (value) => value, fetchImpl, logger = console } = {}) {
  if (event?.cron !== MONITORING_ALERT_CRON || !isDaftraWritesEnabled(env)) return false;
  ctx.waitUntil(
    Promise.resolve()
      .then(() => runDaftraOutbox(prepareEnv(env), { getDatabase, fetchImpl, logger }))
      .catch((error) => logger.error("Daftra outbox failed", { code: String(error?.code || "").slice(0, 64), status: Number(error?.status) || 0 }))
  );
  return true;
}
```

- [ ] **Step 7: Wire the cron** in `edge-api/src/services/applicationService.js`: add `import { scheduleDaftraOutbox } from "./daftraOutboxRunner.js";` next to the `scheduleDaftraClientPull` import, and right after the `scheduleDaftraClientPull(...)` call (line ~390):

```js
    // Daftra client updates from approved billing identities: same alert cron, only with DAFTRA_WRITES_ENABLED="true"
    // (a Worker secret) plus the D1 switch and key. One job at a time, at most five per firing. Never throws.
    scheduleDaftraOutbox(event, env, ctx, { getDatabase, prepareEnv: createRuntimeDatabaseEnv });
```

- [ ] **Step 8: Run the tests**

Run: `node --test edge-api/test/daftraClients.test.js edge-api/test/daftraOutboxRunner.test.js edge-api/test/awV2Flags.test.js`
Expected: PASS. Then `npm --prefix edge-api test` and `npm --prefix edge-api run lint` → PASS.

- [ ] **Step 9: Commit**

```bash
git add edge-api/src/services/daftraClients.js edge-api/src/services/daftraOutboxRunner.js edge-api/src/services/applicationService.js \
  edge-api/src/db/awFinanceRpc.js edge-api/test/daftraClients.test.js edge-api/test/daftraOutboxRunner.test.js
git commit -m "feat(edge-api): Daftra outbox runner behind DAFTRA_WRITES_ENABLED with read-compare-write-verify

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Identity routes, registration and docs (end of PR A)

**Files:**
- Create: `edge-api/src/services/customerIdentityRoutes.js`
- Modify: `edge-api/src/db/awFinanceRpc.js` (`FINANCE_RPC`), `edge-api/src/services/awV2Service.js`, `edge-api/src/routeMatcher.js` (after line 157), `edge-api/src/routeHandlers.js` (after line 439), `edge-api/src/services/awV2Common.js` (`STATUS_BY_CODE`), `edge-api/src/services/financeRoutes.js:13` (`UPLOAD_PURPOSES`)
- Modify: `API.md`, `DATABASE.md`, `ARCHITECTURE.md`
- Test: `edge-api/test/customerIdentityRoutes.test.js` (create)

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces (HTTP, area `finance`; reads accountant + admin; writes accountant; JSON ≤ 16 KiB; `Idempotency-Key` on writes):
  - `GET /api/accounting/customer-accounts/:id/identity` → `cust_read_identity` JSON + `daftraConfigured: boolean`
  - `POST .../identity/preview` body `{ identity, invoiceBranchId?, daftraClientId?, duplicateDaftraClientIds?, sourceKeys? }` → `{ fieldErrors, identity, rentit: { changes }, daftra: null | { clientId, before, after, changes, previewToken }, duplicates }`; field errors return **200** with `fieldErrors` non-empty (the card shows them).
  - `POST .../identity/approve` body `{ identity, invoiceBranchId, daftraClientId, duplicateDaftraClientIds, sourceKeys, evidenceFileId, reason, expectedVersion, previewToken }` → `cust_read_identity` JSON + `replayed`
  - `POST .../identity/outbox/:outboxId/retry` body `{ expectedVersion, acceptCurrentDaftra }` → outbox JSON
  - Error codes: `FIN_IDENTITY_INVALID` 422, `FIN_EVIDENCE_INVALID` 422, `FIN_BRANCH_INVALID` 422, `FIN_NOT_COMPANY` 409, `FIN_SOURCE_KEY_TAKEN` 409, `DAFTRA_NOT_LINKED` 409, `DAFTRA_DUPLICATE_INVALID` 422, `DAFTRA_BEFORE_REQUIRED` 422, `DAFTRA_WRITE_IN_PROGRESS` 409, `DAFTRA_CHANGED_SINCE_PREVIEW` 409, `DAFTRA_OUTBOX_NOT_RETRYABLE` 409, `DAFTRA_OUTBOX_NOT_FOUND` 404, `DAFTRA_CLIENT_GONE` 409, `DAFTRA_UNREACHABLE` 503.

- [ ] **Step 1: Write the failing test** `edge-api/test/customerIdentityRoutes.test.js`:

```js
// edge-api/test/customerIdentityRoutes.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createRouteHandlers } from "../src/routeHandlers.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const ON = { AW_V2_HTTP_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true", DAFTRA_SYNC_ENABLED: "true",
  DAFTRA_SUBDOMAIN: "trkeebpro", DAFTRA_API_KEY: "test-key-not-real" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const RAW = { id: 5, business_name: "Old", bn1: "399990000000113", bn2: "", address1: "", address2: "", city: "", postal_code: "", country_code: "" };
const IDENTITY = { legalName: "شركة [CHECK]", vatNumber: "399990000000113", crNumber: "7010000011",
  nationalAddress: { buildingNumber: "4416", street: "شارع 11", district: "الصناعية", city: "الدمام", postalCode: "32234", additionalNumber: "7590" } };
const READ = { account: { id: 3, kind: "company", version: 4, legalName: "Old", vatNumber: "399990000000113" }, state: "incomplete",
  sources: [{ linkId: 1, linkStatus: "linked", role: "primary", client: { daftraClientId: 5 } }], outbox: [] };

const setup = (role, { reply = () => READ, fetchImpl = async () => json({ data: { Client: RAW } }) } = {}) => {
  const calls = [];
  const store = new Proxy({}, { get: (_t, method) => async (args) => { calls.push([method, args]); return reply(method, args); } });
  const service = createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store, installation: store, daftra: store }), json, fetchImpl,
    systemAuthority: { isSystemOwner: async () => false },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "22", role } : null) });
  return { routes: service.identity, calls };
};
const post = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", "idempotency-key": KEY } });
const get = () => new Request("https://api.test/x");
const body = async (res) => res.json();

test("identity routes resolve and are wired", () => {
  const base = "/api/accounting/customer-accounts/3/identity";
  assert.deepEqual(matchRoute(base, "GET"), { id: "financeCustomerIdentity", params: { id: "3" } });
  assert.deepEqual(matchRoute(`${base}/preview`, "POST"), { id: "financeCustomerIdentityPreview", params: { id: "3" } });
  assert.deepEqual(matchRoute(`${base}/approve`, "POST"), { id: "financeCustomerIdentityApprove", params: { id: "3" } });
  assert.deepEqual(matchRoute(`${base}/outbox/9/retry`, "POST"), { id: "financeCustomerIdentityRetry", params: { id: "3", outboxId: "9" } });
  assert.equal(matchRoute("/api/accounting/customer-accounts/0/identity", "GET").id, "notFound");
  const handlers = createRouteHandlers({ awV2: { identity: {} } });
  for (const name of ["financeCustomerIdentity", "financeCustomerIdentityPreview", "financeCustomerIdentityApprove", "financeCustomerIdentityRetry"]) {
    assert.equal(typeof handlers[name], "function", name);
  }
});

test("read: accountant and admin; technician 403 with no database call", async () => {
  for (const role of ["accountant", "admin"]) {
    const { routes } = setup(role);
    const res = await routes.read(get(), { id: "3" }, ON);
    assert.equal(res.status, 200);
    assert.equal((await body(res)).daftraConfigured, true);
  }
  const { routes, calls } = setup("technician");
  assert.equal((await routes.read(get(), { id: "3" }, ON)).status, 403);
  assert.deepEqual(calls, []);
});

test("preview returns field errors without calling Daftra", async () => {
  let fetched = 0;
  const { routes } = setup("accountant", { fetchImpl: async () => { fetched += 1; return json({}); } });
  const res = await routes.preview(post({ identity: { ...IDENTITY, crNumber: "12" }, daftraClientId: 5 }), { id: "3" }, ON);
  assert.equal(res.status, 200);
  assert.equal((await body(res)).fieldErrors.crNumber, "invalid");
  assert.equal(fetched, 0);
});

test("preview reads the live Daftra record and returns the diff and a token", async () => {
  const { routes } = setup("accountant");
  const out = await body(await routes.preview(post({ identity: IDENTITY, daftraClientId: 5 }), { id: "3" }, ON));
  assert.deepEqual(out.fieldErrors, {});
  assert.equal(out.daftra.before.business_name, "Old");
  assert.equal(out.daftra.after.business_name, "شركة [CHECK]");
  assert.ok(out.daftra.changes.some((c) => c.field === "bn2"));
  assert.match(out.daftra.previewToken, /^[0-9a-f]{64}$/);
  assert.ok(out.rentit.changes.some((c) => c.field === "legalName"));
});

test("preview refuses a Daftra record that is not this account's linked primary", async () => {
  const { routes } = setup("accountant");
  const res = await routes.preview(post({ identity: IDENTITY, daftraClientId: 99 }), { id: "3" }, ON);
  assert.equal(res.status, 409);
  assert.equal((await body(res)).code, "DAFTRA_NOT_LINKED");
});

test("approve re-reads Daftra and refuses when it changed since the preview", async () => {
  const preview = await body(await setup("accountant").routes.preview(post({ identity: IDENTITY, daftraClientId: 5 }), { id: "3" }, ON));
  const { routes, calls } = setup("accountant", { fetchImpl: async () => json({ data: { Client: { ...RAW, business_name: "Edited" } } }) });
  const res = await routes.approve(post({ identity: IDENTITY, daftraClientId: 5, duplicateDaftraClientIds: [], sourceKeys: ["zamil"],
    evidenceFileId: 8, reason: "PO 123", expectedVersion: 4, previewToken: preview.daftra.previewToken }), { id: "3" }, ON);
  assert.equal(res.status, 409);
  assert.equal((await body(res)).code, "DAFTRA_CHANGED_SINCE_PREVIEW");
  assert.ok(!calls.some(([m]) => m === "approveIdentity"));
});

test("approve sends the payload, the Daftra before and the idempotency key to one RPC", async () => {
  const preview = await body(await setup("accountant").routes.preview(post({ identity: IDENTITY, daftraClientId: 5 }), { id: "3" }, ON));
  const { routes, calls } = setup("accountant", { reply: (m) => (m === "approveIdentity" ? { ...READ, replayed: false } : READ) });
  const res = await routes.approve(post({ identity: IDENTITY, daftraClientId: 5, duplicateDaftraClientIds: [76], sourceKeys: ["zamil"],
    evidenceFileId: 8, reason: "PO 123", expectedVersion: 4, previewToken: preview.daftra.previewToken }), { id: "3" }, ON);
  assert.equal(res.status, 200);
  const [, args] = calls.find(([m]) => m === "approveIdentity");
  assert.equal(args.accountId, 3);
  assert.equal(args.expectedVersion, 4);
  assert.equal(args.idempotencyKey, KEY);
  assert.equal(args.actorUserId, 22);
  assert.equal(args.daftraBefore.business_name, "Old");
  assert.equal(args.payload.daftraPayload.bn2, "7010000011");
  assert.deepEqual(args.payload.duplicateDaftraClientIds, [76]);
  assert.match(args.fingerprint, /^[0-9a-f]{64}$/);
});

test("approve refuses invalid fields, a short reason and missing evidence before any call", async () => {
  for (const [patch, code] of [[{ identity: { ...IDENTITY, vatNumber: "1" } }, "FIN_IDENTITY_INVALID"], [{ reason: "x" }, "AW_REASON_REQUIRED"],
    [{ evidenceFileId: null }, "FIN_EVIDENCE_INVALID"]]) {
    const { routes, calls } = setup("accountant");
    const res = await routes.approve(post({ identity: IDENTITY, daftraClientId: null, sourceKeys: [], duplicateDaftraClientIds: [],
      evidenceFileId: 8, reason: "PO 123", expectedVersion: 4, previewToken: null, ...patch }), { id: "3" }, ON);
    assert.equal((await body(res)).code, code);
    assert.ok(!calls.some(([m]) => m === "approveIdentity"));
  }
});

test("writes are closed when FINANCE_WRITES_ENABLED is off; admin cannot approve", async () => {
  const { routes, calls } = setup("accountant");
  const res = await routes.approve(post({}), { id: "3" }, { ...ON, FINANCE_WRITES_ENABLED: "false" });
  assert.equal((await body(res)).code, "FINANCE_WRITES_DISABLED");
  assert.deepEqual(calls, []);
  assert.equal((await setup("admin").routes.approve(post({}), { id: "3" }, ON)).status, 403);
});

test("retry with acceptCurrentDaftra reads Daftra and passes the record as the new before", async () => {
  const { routes, calls } = setup("accountant", { reply: (m) => (m === "readIdentity"
    ? { ...READ, outbox: [{ id: 9, daftraClientId: 5, status: "needs_attention", version: 2 }] } : { id: 9, status: "queued" }) });
  const res = await routes.retry(post({ expectedVersion: 2, acceptCurrentDaftra: true }), { id: "3", outboxId: "9" }, ON);
  assert.equal(res.status, 200);
  const [, args] = calls.find(([m]) => m === "retryIdentityWrite");
  assert.equal(args.outboxId, 9);
  assert.equal(args.newBefore.business_name, "Old");
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test edge-api/test/customerIdentityRoutes.test.js`
Expected: FAIL (`service.identity` undefined / route ids missing).

- [ ] **Step 3: RPC specs** — in `FINANCE_RPC` (`edge-api/src/db/awFinanceRpc.js`, after `openInvoices`):

```js
  // Billing identity (20261219100000).
  readIdentity: spec("cust_read_identity", ["accountId", "actorUserId"]),
  approveIdentity: spec("cust_approve_identity", ["accountId", "expectedVersion", "payload", "daftraBefore", ...K]),
  retryIdentityWrite: spec("daftra_outbox_retry", ["outboxId", "expectedVersion", "newBefore", ...K]),
```

Check `K` is `["idempotencyKey", "fingerprint", "actorUserId", "workerRequestId"]` in that order (`grep -n "const K" edge-api/src/db/awFinanceRpc.js`); the SQL parameter order above matches it.

- [ ] **Step 4: Routes** — create `edge-api/src/services/customerIdentityRoutes.js`:

```js
// edge-api/src/services/customerIdentityRoutes.js
// Billing identity of a company account (docs/superpowers/specs/2026-12-19-billing-identity-design.md section 6). Area
// "finance". Reads: accountant and admin. Preview, approve and retry: accountant. The Worker reads Daftra here (GET only);
// writes to Daftra happen only in daftraOutboxRunner.js behind DAFTRA_WRITES_ENABLED.
import { AW_V2_ROLES, AwV2Error, commandFingerprint, expectedVersion, idempotencyKey, invalid, onlyKeys, optionalId, positiveId,
  readBoundedJson, text, workerRequestId } from "./awV2Common.js";
import { DaftraError, daftraConfig, getClient } from "./daftraClients.js";
import { accountIdentity, diffFields, identityFingerprint, normalizeIdentity, pickDaftraIdentity, toDaftraIdentity } from "./customerIdentity.js";

const READ = [...AW_V2_ROLES.accountingRead];
const ACC = [...AW_V2_ROLES.accountant];
const SOURCE_KEY = /^[a-z0-9_]{2,40}$/;
const accountId = (params) => positiveId(params.id, "AW_PAYLOAD_INVALID");

function idList(value, code) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 20) invalid(code);
  return [...new Set(value.map((v) => positiveId(v, code)))];
}
function keyList(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 20) invalid("FIN_IDENTITY_INVALID");
  const keys = [...new Set(value.map((v) => String(v ?? "").trim().toLowerCase()))];
  if (keys.some((k) => !SOURCE_KEY.test(k))) invalid("FIN_IDENTITY_INVALID");
  return keys;
}
function flatIdentity(identity) {
  const { nationalAddress = {}, ...rest } = identity;
  return { ...rest, ...Object.fromEntries(Object.entries(nationalAddress).map(([k, v]) => [`nationalAddress.${k}`, v])) };
}

export function createCustomerIdentityRoutes({ runtime, fetchImpl = (...args) => fetch(...args) }) {
  const { access, handle, json } = runtime;
  const area = "finance";

  // The Daftra record must be this account's linked primary; returns the raw record.
  async function readDaftra(env, current, daftraClientId) {
    const source = (current.sources || []).find((s) => Number(s.client?.daftraClientId) === daftraClientId);
    if (!source || source.linkStatus !== "linked" || source.role !== "primary") throw new AwV2Error("DAFTRA_NOT_LINKED", 409);
    if (!daftraConfig(env)) throw new AwV2Error("DAFTRA_NOT_CONFIGURED", 503);
    try {
      return await getClient({ env, id: daftraClientId, fetchImpl });
    } catch (error) {
      if (error instanceof DaftraError && error.code === "DAFTRA_CLIENT_GONE") throw new AwV2Error("DAFTRA_CLIENT_GONE", 409);
      throw new AwV2Error("DAFTRA_UNREACHABLE", 503);
    }
  }

  function selection(b) {
    return { daftraClientId: optionalId(b.daftraClientId, "FIN_IDENTITY_INVALID"),
      duplicateDaftraClientIds: idList(b.duplicateDaftraClientIds, "DAFTRA_DUPLICATE_INVALID"),
      invoiceBranchId: optionalId(b.invoiceBranchId, "FIN_BRANCH_INVALID"), sourceKeys: keyList(b.sourceKeys) };
  }

  return {
    read: handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles: READ });
      const out = await a.finance.readIdentity({ accountId: accountId(params), actorUserId: a.userId });
      return json({ ...out, daftraConfigured: Boolean(daftraConfig(env)) }, 200, request, env);
    }),

    preview: handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles: ACC });
      const b = await readBoundedJson(request);
      onlyKeys(b, ["identity", "invoiceBranchId", "daftraClientId", "duplicateDaftraClientIds", "sourceKeys"], "FIN_IDENTITY_INVALID");
      const sel = selection(b);
      const { value, errors } = normalizeIdentity(b.identity);
      if (Object.keys(errors).length) return json({ fieldErrors: errors, identity: value }, 200, request, env);
      const current = await a.finance.readIdentity({ accountId: accountId(params), actorUserId: a.userId });
      const rentit = { changes: diffFields(flatIdentity(accountIdentity(current.account)), flatIdentity(value)) };
      let daftra = null;
      if (sel.daftraClientId) {
        const before = pickDaftraIdentity(await readDaftra(env, current, sel.daftraClientId));
        const after = toDaftraIdentity(value);
        daftra = { clientId: sel.daftraClientId, before, after, changes: diffFields(before, after), previewToken: await identityFingerprint(before) };
      }
      const duplicates = (current.sources || []).filter((s) => sel.duplicateDaftraClientIds.includes(Number(s.client?.daftraClientId)));
      return json({ fieldErrors: {}, identity: value, rentit, daftra, duplicates }, 200, request, env);
    }),

    approve: handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles: ACC, write: true });
      const key = idempotencyKey(request);
      const b = await readBoundedJson(request);
      onlyKeys(b, ["identity", "invoiceBranchId", "daftraClientId", "duplicateDaftraClientIds", "sourceKeys", "evidenceFileId", "reason",
        "expectedVersion", "previewToken"], "FIN_IDENTITY_INVALID");
      const sel = selection(b);
      const { value, errors } = normalizeIdentity(b.identity);
      if (Object.keys(errors).length) invalid("FIN_IDENTITY_INVALID");
      const reason = text(b.reason, 500);
      if (reason.length < 3) invalid("AW_REASON_REQUIRED");
      const evidenceFileId = optionalId(b.evidenceFileId, "FIN_EVIDENCE_INVALID");
      if (!evidenceFileId) invalid("FIN_EVIDENCE_INVALID");
      const id = accountId(params);
      const payload = { identity: value, ...sel, evidenceFileId, reason, daftraPayload: sel.daftraClientId ? toDaftraIdentity(value) : null };
      let daftraBefore = null;
      if (sel.daftraClientId) {
        const current = await a.finance.readIdentity({ accountId: id, actorUserId: a.userId });
        daftraBefore = pickDaftraIdentity(await readDaftra(env, current, sel.daftraClientId));
        if (await identityFingerprint(daftraBefore) !== String(b.previewToken || "")) throw new AwV2Error("DAFTRA_CHANGED_SINCE_PREVIEW", 409);
      }
      const input = { accountId: id, expectedVersion: expectedVersion(b.expectedVersion), payload };
      const fingerprint = await commandFingerprint("cust_approve_identity", input);
      const out = await a.finance.approveIdentity({ ...input, daftraBefore, idempotencyKey: key, fingerprint, actorUserId: a.userId,
        workerRequestId: workerRequestId(request) });
      return json(out, 200, request, env);
    }),

    retry: handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles: ACC, write: true });
      const key = idempotencyKey(request);
      const b = await readBoundedJson(request);
      onlyKeys(b, ["expectedVersion", "acceptCurrentDaftra"], "AW_PAYLOAD_INVALID");
      const outboxId = positiveId(params.outboxId, "AW_PAYLOAD_INVALID");
      let newBefore = null;
      if (b.acceptCurrentDaftra === true) {
        const current = await a.finance.readIdentity({ accountId: accountId(params), actorUserId: a.userId });
        const row = (current.outbox || []).find((o) => Number(o.id) === outboxId);
        if (!row) throw new AwV2Error("DAFTRA_OUTBOX_NOT_FOUND", 404);
        newBefore = pickDaftraIdentity(await readDaftra(env, current, Number(row.daftraClientId)));
      }
      const input = { outboxId, expectedVersion: expectedVersion(b.expectedVersion), newBefore };
      const fingerprint = await commandFingerprint("daftra_outbox_retry", input);
      const out = await a.finance.retryIdentityWrite({ ...input, idempotencyKey: key, fingerprint, actorUserId: a.userId,
        workerRequestId: workerRequestId(request) });
      return json(out, 200, request, env);
    }),
  };
}
```

Check before running: `grep -n "accountingRead\|accountant:" edge-api/src/services/awV2Common.js` (both role lists exist; `accountingRead` includes accountant and admin). If `readBoundedJson` rejects a missing content-type with `AW_CONTENT_TYPE_REQUIRED`, the test requests already send it.

- [ ] **Step 5: Register.**
  - `edge-api/src/services/awV2Service.js`: `import { createCustomerIdentityRoutes } from "./customerIdentityRoutes.js";` and next to `daftra:` add `identity: createCustomerIdentityRoutes({ runtime, fetchImpl }),`.
  - `edge-api/src/routeMatcher.js` after line 157:

```js
  { id: "financeCustomerIdentity", method: "GET", pattern: /^\/api\/accounting\/customer-accounts\/([1-9]\d{0,15})\/identity$/ },
  { id: "financeCustomerIdentityPreview", method: "POST", pattern: /^\/api\/accounting\/customer-accounts\/([1-9]\d{0,15})\/identity\/preview$/ },
  { id: "financeCustomerIdentityApprove", method: "POST", pattern: /^\/api\/accounting\/customer-accounts\/([1-9]\d{0,15})\/identity\/approve$/ },
  { id: "financeCustomerIdentityRetry", method: "POST", pattern: /^\/api\/accounting\/customer-accounts\/([1-9]\d{0,15})\/identity\/outbox\/([1-9]\d{0,15})\/retry$/, params: ["id", "outboxId"] },
```

  Check how a pattern with two groups names its params: `grep -n "params:" edge-api/src/routeMatcher.js | head -5`. If the matcher uses a different key than `params: [...]` for multi-group routes, use that; if it only supports `id`, follow the existing two-id route's convention and update the test's expected params accordingly.
  - `edge-api/src/routeHandlers.js` after line 439:

```js
    financeCustomerIdentity: ({ request, params, env, executionContext }) => awV2.identity.read(request, params, env, executionContext),
    financeCustomerIdentityPreview: ({ request, params, env, executionContext }) => awV2.identity.preview(request, params, env, executionContext),
    financeCustomerIdentityApprove: ({ request, params, env, executionContext }) => awV2.identity.approve(request, params, env, executionContext),
    financeCustomerIdentityRetry: ({ request, params, env, executionContext }) => awV2.identity.retry(request, params, env, executionContext),
```

  - `edge-api/src/services/awV2Common.js` `STATUS_BY_CODE`: add `"DAFTRA_OUTBOX_NOT_FOUND"` to the 404 list; `"FIN_NOT_COMPANY", "FIN_SOURCE_KEY_TAKEN", "DAFTRA_NOT_LINKED", "DAFTRA_WRITE_IN_PROGRESS", "DAFTRA_CHANGED_SINCE_PREVIEW", "DAFTRA_OUTBOX_NOT_RETRYABLE", "DAFTRA_OUTBOX_NOT_SENDING", "DAFTRA_CLIENT_GONE"` to 409; `"FIN_IDENTITY_INVALID", "FIN_EVIDENCE_INVALID", "FIN_BRANCH_INVALID", "DAFTRA_DUPLICATE_INVALID", "DAFTRA_BEFORE_REQUIRED"` to 422; `"DAFTRA_UNREACHABLE"` to 503.
  - `edge-api/src/services/financeRoutes.js:13`: `const UPLOAD_PURPOSES = Object.freeze(["company_approval", "bank_proof", "offset_proof", "identity_evidence"]);` and confirm `fin_attach_file` allows the accountant for any purpose not in its technician list (`grep -n "p_purpose in" supabase/migrations/20261218100000_installation_copper_claims.sql`).

- [ ] **Step 6: Run the Worker checks**

```bash
node --test edge-api/test/customerIdentityRoutes.test.js
npm --prefix edge-api test
npm --prefix edge-api run lint
npm --prefix edge-api run staging:gate
npm --prefix edge-api run staging:dry-run
```
Expected: all PASS. The dry run must not show `DAFTRA_WRITES_ENABLED` in vars.

- [ ] **Step 7: Docs.**
  - `API.md`: under the accounting/Daftra section, the four routes with roles, bodies, responses, error codes and the note "nothing here writes to Daftra; writes run only from the outbox runner behind the `DAFTRA_WRITES_ENABLED` secret".
  - `DATABASE.md`: `customer_identity_versions` (append-only), `daftra_outbox` (statuses, retry schedule), new columns on `customer_accounts`, `daftra_client_links.role`, `installation_claim_statements.identity_version_id`, the new finance file purpose, and the functions.
  - `ARCHITECTURE.md`: the alert-cron job list gains "Daftra outbox (billing identity), secret `DAFTRA_WRITES_ENABLED`, one job at a time, ≤ 5 per firing".

- [ ] **Step 8: Commit**

```bash
git add edge-api/src/services/customerIdentityRoutes.js edge-api/src/services/awV2Service.js edge-api/src/routeMatcher.js \
  edge-api/src/routeHandlers.js edge-api/src/services/awV2Common.js edge-api/src/services/financeRoutes.js edge-api/src/db/awFinanceRpc.js \
  edge-api/test/customerIdentityRoutes.test.js API.md DATABASE.md ARCHITECTURE.md
git commit -m "feat(edge-api): billing identity read, preview, approve and Daftra write retry routes

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 9: Stop for the owner.** PR A is complete locally. Ask the owner before pushing the branch, opening PR A, or running the Staging gate (each a separate approval).

---

### Task 7: Frontend repository, rules and IdentityCard

**Files:**
- Modify: `frontend/src/repositories/financeRepository.js`
- Create: `frontend/src/components/awFinance/identityRules.js`
- Create: `frontend/src/components/awFinance/IdentityCard.jsx`
- Test: `frontend/src/components/awFinance/IdentityCard.test.jsx`

**Interfaces:**
- Consumes: Task 6 HTTP routes; `useAwCommand` (`run(buildBody, send)`, `busy`, `touch`), `finance.uploadEvidence(purpose, file, key)`.
- Produces:
  - `finance.identity(accountId)`, `finance.previewIdentity(accountId, body)`, `finance.approveIdentity(accountId, body, key)`, `finance.retryIdentityWrite(accountId, outboxId, body, key)`
  - `identityRules.js`: `IDENTITY_FIELDS` (ordered list `{ key, ar, en, required }`), `fieldError(key, value) → '' | 'required' | 'invalid'`, `optionsFor(key, read) → Array<{ source, label, value }>`
  - `<IdentityCard lang accountId readOnly canWrite onApproved />`

- [ ] **Step 1: Repository** — add to `financeRepository.js` after `openInvoices`:

```js
  identity: (accountId) => data(api.get(`/accounting/customer-accounts/${accountId}/identity`)),
  previewIdentity: (accountId, body) => data(api.post(`/accounting/customer-accounts/${accountId}/identity/preview`, body)),
  approveIdentity: (accountId, body, key) => data(api.post(`/accounting/customer-accounts/${accountId}/identity/approve`, body, withKey(key))),
  retryIdentityWrite: (accountId, outboxId, body, key) =>
    data(api.post(`/accounting/customer-accounts/${accountId}/identity/outbox/${outboxId}/retry`, body, withKey(key))),
```

- [ ] **Step 2: Rules** — create `frontend/src/components/awFinance/identityRules.js` (same rules as `edge-api/src/services/customerIdentity.js`; the server is the authority, this only colours the table):

```js
// Billing identity field rules for the card (server rules: edge-api/src/services/customerIdentity.js).
const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
export const toLatinDigits = (v) => String(v ?? '').replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) & 0xf));

export const IDENTITY_FIELDS = Object.freeze([
  { key: 'legalName', ar: 'الاسم النظامي (عربي)', en: 'Legal name (Arabic)', required: true, min: 2, max: 300 },
  { key: 'legalNameEn', ar: 'الاسم النظامي (إنجليزي)', en: 'Legal name (English)', max: 300 },
  { key: 'tradeName', ar: 'الاسم التجاري', en: 'Trade name', max: 200 },
  { key: 'vatNumber', ar: 'الرقم الضريبي', en: 'VAT number', required: true, pattern: /^3[0-9]{13}3$/ },
  { key: 'taxGroupVatNumber', ar: 'رقم المجموعة الضريبية', en: 'VAT group number', pattern: /^3[0-9]{13}3$/ },
  { key: 'crNumber', ar: 'السجل التجاري', en: 'CR', required: true, pattern: /^[0-9]{10}$/ },
  { key: 'nationalAddress.buildingNumber', ar: 'رقم المبنى', en: 'Building number', required: true, pattern: /^[0-9]{4}$/ },
  { key: 'nationalAddress.street', ar: 'الشارع', en: 'Street', required: true, min: 1, max: 120 },
  { key: 'nationalAddress.district', ar: 'الحي', en: 'District', required: true, min: 1, max: 120 },
  { key: 'nationalAddress.city', ar: 'المدينة', en: 'City', required: true, min: 1, max: 80 },
  { key: 'nationalAddress.postalCode', ar: 'الرمز البريدي', en: 'Postal code', required: true, pattern: /^[0-9]{5}$/ },
  { key: 'nationalAddress.additionalNumber', ar: 'الرقم الإضافي', en: 'Additional number', required: true, pattern: /^[0-9]{4}$/ },
  { key: 'nationalAddress.shortAddress', ar: 'العنوان المختصر', en: 'Short address', pattern: /^[A-Z]{4}[0-9]{4}$/ },
]);

export function fieldError(key, raw) {
  const f = IDENTITY_FIELDS.find((x) => x.key === key);
  const value = f.pattern ? toLatinDigits(raw).replace(/\s/g, '') : String(raw ?? '').trim();
  if (!value) return f.required ? 'required' : '';
  if (f.pattern && !f.pattern.test(value)) return 'invalid';
  if ((f.min && value.length < f.min) || (f.max && value.length > f.max)) return 'invalid';
  return '';
}

const get = (obj, key) => key.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
// Candidate values per field: the current RentIT account and each Daftra record linked or suggested for it.
// Daftra has no dedicated national-address fields in the fallback mapping, so only name, VAT and CR come from it.
const DAFTRA_KEYS = { legalName: 'businessName', vatNumber: 'vatNumber', crNumber: 'crNumber', 'nationalAddress.city': 'address.city' };
export function optionsFor(key, read) {
  const out = [];
  const accountValue = get({ ...read?.account, nationalAddress: read?.account?.nationalAddress || {} }, key);
  if (accountValue) out.push({ source: 'rentit', label: 'RentIT', value: String(accountValue) });
  for (const s of read?.sources || []) {
    const v = DAFTRA_KEYS[key] ? get(s.client, DAFTRA_KEYS[key]) : '';
    if (v) out.push({ source: `daftra-${s.client.daftraClientId}`, label: `دفترة ${s.client.daftraClientId}`, value: String(v) });
  }
  return out;
}
export const setPath = (obj, key, value) => {
  const [head, tail] = key.split('.');
  return tail ? { ...obj, [head]: { ...(obj[head] || {}), [tail]: value } } : { ...obj, [head]: value };
};
export const getPath = get;
```

If Task 1 added dedicated Daftra address fields, extend `DAFTRA_KEYS` with them (the D1 mirror keeps only `address.line1/line2/city/postalCode`; a value there is shown as-is).

- [ ] **Step 3: Write the failing card test** `frontend/src/components/awFinance/IdentityCard.test.jsx`:

```jsx
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import IdentityCard from './IdentityCard';
import finance from '../../repositories/financeRepository';

let mockKey = 0;
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, newCommandKey: () => { mockKey += 1; return `k-${mockKey}`; }, default: {} }));
jest.mock('../../repositories/financeRepository', () => ({ __esModule: true, default: { identity: jest.fn(), previewIdentity: jest.fn(),
  approveIdentity: jest.fn(), retryIdentityWrite: jest.fn(), uploadEvidence: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
const flush = () => new Promise((r) => setTimeout(r, 0));
let container; let root;
const q = (s) => container.querySelector(s);
const setValue = (el, value) => act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true })); });
const click = (s) => act(async () => { q(s).click(); await flush(); });

const READ = { account: { id: 3, kind: 'company', version: 4, legalName: 'شركة أ', vatNumber: '399990000000113', crNumber: null, nationalAddress: null },
  state: 'needs_decision', current: null, history: [], sourceKeys: [], outbox: [], daftraConfigured: true,
  sources: [{ linkId: 1, linkStatus: 'linked', role: 'primary', client: { daftraClientId: 5, businessName: 'شركة أ - دفترة', vatNumber: '399990000000113' } },
    { linkId: 2, linkStatus: 'needs_review', role: 'primary', client: { daftraClientId: 76, businessName: 'شركة ب', vatNumber: '399990000000113' } }] };

beforeEach(async () => {
  mockKey = 0;
  Object.values(finance).forEach((f) => f.mockReset());
  finance.identity.mockResolvedValue(READ);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(<IdentityCard lang="ar" accountId={3} readOnly={false} canWrite />); await flush(); });
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

test('shows one row per field; differing sources are amber and missing required fields are red', () => {
  expect(container.querySelectorAll('[data-identity-row]').length).toBe(13);
  expect(q('[data-identity-row="legalName"]').dataset.state).toBe('choose');
  expect(q('[data-identity-row="vatNumber"]').dataset.state).toBe('agreed');
  expect(q('[data-identity-row="crNumber"]').dataset.state).toBe('missing');
});

test('approve stays disabled until fields, evidence and reason are complete; preview then approve sends one command', async () => {
  expect(q('[data-action="identity-preview"]').disabled).toBe(true);
  await click('[data-identity-row="legalName"] [data-option="rentit"]');
  const fill = { crNumber: '7010000011', 'nationalAddress.buildingNumber': '4416', 'nationalAddress.street': 'شارع 11',
    'nationalAddress.district': 'الصناعية', 'nationalAddress.city': 'الدمام', 'nationalAddress.postalCode': '32234', 'nationalAddress.additionalNumber': '7590' };
  for (const [k, v] of Object.entries(fill)) setValue(q(`[data-identity-row="${k}"] input[data-manual]`), v);
  await click('[data-daftra-primary="5"]');
  await click('[data-daftra-duplicate="76"]');
  setValue(q('input[data-source-keys]'), 'zamil');
  finance.previewIdentity.mockResolvedValue({ fieldErrors: {}, rentit: { changes: [{ field: 'crNumber', from: '', to: '7010000011' }] },
    daftra: { clientId: 5, before: {}, after: {}, changes: [{ field: 'bn2', from: '', to: '7010000011' }], previewToken: 'a'.repeat(64) }, duplicates: [] });
  await click('[data-action="identity-preview"]');
  expect(finance.previewIdentity).toHaveBeenCalledTimes(1);
  expect(q('[data-identity-preview]').textContent).toContain('bn2');
  expect(q('[data-action="identity-approve"]').disabled).toBe(true);
  const file = new File(['x'], 'po.pdf', { type: 'application/pdf' });
  await act(async () => { Object.defineProperty(q('input[data-evidence]'), 'files', { value: [file] });
    q('input[data-evidence]').dispatchEvent(new Event('change', { bubbles: true })); await flush(); });
  setValue(q('input[data-reason]'), 'أمر شراء 123');
  finance.uploadEvidence.mockResolvedValue({ fileId: 55 });
  finance.approveIdentity.mockResolvedValue({ ...READ, state: 'approved', replayed: false });
  await click('[data-action="identity-approve"]');
  expect(finance.uploadEvidence).toHaveBeenCalledWith('identity_evidence', file, 'k-1');
  const [id, body, key] = finance.approveIdentity.mock.calls[0];
  expect([id, key]).toEqual([3, 'k-1']);
  expect(body).toMatchObject({ daftraClientId: 5, duplicateDaftraClientIds: [76], sourceKeys: ['zamil'], evidenceFileId: 55,
    reason: 'أمر شراء 123', expectedVersion: 4, previewToken: 'a'.repeat(64) });
  expect(body.identity.crNumber).toBe('7010000011');
});

test('choosing a source fills the field and marks the choice', async () => {
  await click('[data-identity-row="legalName"] [data-option="rentit"]');
  expect(q('[data-identity-row="legalName"] input[data-manual]').value).toBe('شركة أ');
  expect(q('[data-identity-row="legalName"]').dataset.state).toBe('chosen');
  expect(q('[data-identity-row="legalName"] [data-option="rentit"]').getAttribute('aria-pressed')).toBe('true');
});

test('shows the Daftra write status and offers retry from needs_attention', async () => {
  finance.identity.mockResolvedValue({ ...READ, state: 'approved', current: { versionNo: 1, reason: 'PO', approvedByName: 'محاسب',
    approvedAt: '2026-12-19T10:00:00Z', evidenceFileName: 'po.pdf', daftraClientId: 5 },
    history: [{ id: 1, versionNo: 1, reason: 'PO', approvedByName: 'محاسب', approvedAt: '2026-12-19T10:00:00Z', evidenceFileName: 'po.pdf' }],
    outbox: [{ id: 9, status: 'needs_attention', lastError: 'DAFTRA_CHANGED_IN_DAFTRA', version: 3, before: { business_name: 'A' },
      daftraAfter: { business_name: 'B' }, payload: { business_name: 'C' } }] });
  await act(async () => { root.render(<IdentityCard lang="ar" accountId={3} readOnly={false} canWrite key="2" />); await flush(); });
  expect(q('[data-outbox-status="needs_attention"]')).not.toBeNull();
  expect(q('[data-identity-history]').textContent).toContain('po.pdf');
  finance.retryIdentityWrite.mockResolvedValue({ id: 9, status: 'queued' });
  await click('[data-action="identity-retry-accept"]');
  expect(finance.retryIdentityWrite).toHaveBeenCalledWith(3, 9, { expectedVersion: 3, acceptCurrentDaftra: true }, 'k-1');
});

test('read-only users see the card without any command', async () => {
  await act(async () => { root.render(<IdentityCard lang="ar" accountId={3} readOnly canWrite={false} key="ro" />); await flush(); });
  expect(q('[data-action="identity-preview"]')).toBeNull();
  expect(q('[data-action="identity-approve"]')).toBeNull();
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm --prefix frontend run test:ci -- IdentityCard`
Expected: FAIL (`Cannot find module './IdentityCard'`).

- [ ] **Step 5: Implement** `frontend/src/components/awFinance/IdentityCard.jsx`:

```jsx
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { awV2Message } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';
import { IDENTITY_FIELDS, fieldError, getPath, optionsFor, setPath } from './identityRules';

const OUTBOX_WORDS = { queued: ['في الانتظار', 'Queued'], sending: ['قيد الإرسال', 'Sending'], done: ['تم وتحقق', 'Done and verified'],
  retry: ['إعادة محاولة مجدولة', 'Retry scheduled'], needs_attention: ['يحتاج متابعة', 'Needs attention'], superseded: ['استُبدل', 'Superseded'] };
const ERROR_WORDS = { required: ['مطلوب', 'Required'], invalid: ['غير صحيح', 'Invalid'] };

// choose: sources differ and nothing is chosen yet (amber); chosen: sources differ and a value is set;
// missing / invalid: red; agreed: one source value or an optional empty field.
function rowState(key, options, value) {
  const differ = new Set(options.map((o) => o.value)).size > 1;
  if (differ && !String(value).trim()) return 'choose';
  const err = fieldError(key, value);
  if (err) return err === 'required' ? 'missing' : 'invalid';
  return differ ? 'chosen' : 'agreed';
}

export default function IdentityCard({ lang, accountId, readOnly, canWrite }) {
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const [read, setRead] = useState(null);
  const [identity, setIdentity] = useState({ nationalAddress: {} });
  const [primary, setPrimary] = useState(null);
  const [duplicates, setDuplicates] = useState([]);
  const [keys, setKeys] = useState('');
  const [file, setFile] = useState(null);
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState('');

  const load = useCallback(() => finance.identity(accountId).then((d) => {
    setRead(d);
    // Preselect each field where all sources agree; leave the rest for the accountant.
    let next = { nationalAddress: {} };
    for (const f of IDENTITY_FIELDS) {
      const opts = optionsFor(f.key, d);
      const current = d.current ? getPath(d.current, f.key) : undefined;
      const agreed = new Set(opts.map((o) => o.value)).size === 1 ? opts[0].value : '';
      next = setPath(next, f.key, current ?? agreed ?? '');
    }
    setIdentity(next);
    setPrimary(d.current?.daftraClientId ?? d.sources.find((s) => s.linkStatus === 'linked' && s.role === 'primary')?.client.daftraClientId ?? null);
    setKeys((d.sourceKeys || []).join(' '));
    setPreview(null);
  }).catch((e) => setMessage(awV2Message(e, lang))), [accountId, lang]);
  useEffect(() => { load(); }, [load]);

  const cmd = useAwCommand({ lang, onApplied: () => { setFile(null); setReason(''); load(); }, onMessage: setMessage });
  const change = (key, value) => { setIdentity((x) => setPath(x, key, value)); setPreview(null); cmd.touch(); };
  const errors = useMemo(() => IDENTITY_FIELDS.map((f) => fieldError(f.key, getPath(identity, f.key))).filter(Boolean), [identity]);
  const sourceKeys = keys.split(/[\s,،]+/).map((k) => k.trim().toLowerCase()).filter(Boolean);
  const selection = { invoiceBranchId: null, daftraClientId: primary, duplicateDaftraClientIds: duplicates, sourceKeys };
  const canPreview = !readOnly && canWrite && errors.length === 0;
  const canApprove = canPreview && preview && !Object.keys(preview.fieldErrors || {}).length && file && reason.trim().length >= 3;

  const runPreview = () => finance.previewIdentity(accountId, { identity, ...selection })
    .then(setPreview).catch((e) => setMessage(awV2Message(e, lang)));
  const approve = () => cmd.run(() => ({ identity, ...selection, reason: reason.trim(), expectedVersion: read.account.version,
    previewToken: preview?.daftra?.previewToken ?? null }), async (body, key) => {
    const uploaded = await finance.uploadEvidence('identity_evidence', file, key);
    return finance.approveIdentity(accountId, { ...body, evidenceFileId: uploaded.fileId ?? uploaded.id }, key);
  });
  const retry = (row, acceptCurrentDaftra) => cmd.run(() => ({ expectedVersion: row.version, acceptCurrentDaftra }),
    (body, key) => finance.retryIdentityWrite(accountId, row.id, body, key));

  if (!read) return <article className="panel"><h3>{t('هوية الفوترة', 'Billing identity')}</h3>{message ? <p role="alert">{message}</p> : null}</article>;
  const latest = (read.outbox || [])[0];
  return (
    <article className="panel" data-identity-card>
      <h3>{t('هوية الفوترة', 'Billing identity')}</h3>
      {message ? <p role="alert">{message}</p> : null}
      <table className="aw2-table">
        <thead><tr><th>{t('الحقل', 'Field')}</th><th>{t('المصادر', 'Sources')}</th><th>{t('القيمة المعتمدة', 'Approved value')}</th></tr></thead>
        <tbody>{IDENTITY_FIELDS.map((f) => {
          const opts = optionsFor(f.key, read);
          const value = getPath(identity, f.key) ?? '';
          const state = rowState(f.key, opts, value);
          const err = fieldError(f.key, value);
          return (
            <tr key={f.key} data-identity-row={f.key} data-state={state} className={`identity-${state}`}>
              <th scope="row">{t(f.ar, f.en)}{f.required ? ' *' : ''}</th>
              <td>{opts.map((o) => <button key={o.source} type="button" className="btn-light" data-option={o.source} disabled={readOnly || !canWrite}
                aria-pressed={value === o.value} onClick={() => change(f.key, o.value)}>{o.label}: {o.value}</button>)}</td>
              <td><input data-manual aria-label={t(f.ar, f.en)} value={value} disabled={readOnly || !canWrite}
                aria-invalid={err ? 'true' : undefined} onChange={(e) => change(f.key, e.target.value)} />
                {err ? <small className="aw2-error">{t(...ERROR_WORDS[err])}</small> : null}</td>
            </tr>);
        })}</tbody>
      </table>
      <fieldset><legend>{t('سجلات دفترة', 'Daftra records')}</legend>
        {read.sources.map((s) => (
          <p key={s.linkId}>{s.client.daftraClientId} · {s.client.businessName} · {s.linkStatus}{s.role === 'duplicate' ? t(' · مكرر غير مستخدم', ' · duplicate, not used') : ''}
            {!readOnly && canWrite ? <>
              <button type="button" className="btn-light" data-daftra-primary={s.client.daftraClientId} disabled={s.linkStatus !== 'linked'}
                aria-pressed={primary === s.client.daftraClientId} onClick={() => { setPrimary(s.client.daftraClientId); setPreview(null); cmd.touch(); }}>
                {t('السجل المعتمد', 'Primary')}</button>
              <button type="button" className="btn-light" data-daftra-duplicate={s.client.daftraClientId} disabled={s.linkStatus === 'linked'}
                aria-pressed={duplicates.includes(s.client.daftraClientId)}
                onClick={() => { setDuplicates((d) => (d.includes(s.client.daftraClientId) ? d.filter((x) => x !== s.client.daftraClientId) : [...d, s.client.daftraClientId]));
                  setPreview(null); cmd.touch(); }}>{t('مكرر', 'Duplicate')}</button></> : null}
          </p>))}
        {read.sources.some((s) => s.role === 'duplicate') ? <p className="aw2-hint">{t('ذكّر: عطّل السجلات المكررة أو ادمجها يدويًا في دفترة.', 'Reminder: deactivate or merge duplicate records by hand in Daftra.')}</p> : null}
      </fieldset>
      {!readOnly && canWrite ? <>
        <label>{t('مفاتيح مصدر الطلبات', 'Order source keys')} <input data-source-keys value={keys} onChange={(e) => { setKeys(e.target.value); setPreview(null); cmd.touch(); }} /></label>
        <button type="button" data-action="identity-preview" disabled={!canPreview} onClick={runPreview}>{t('معاينة', 'Preview')}</button>
      </> : null}
      {preview ? <section data-identity-preview>
        <h4>{t('التغييرات في RentIT', 'Changes in RentIT')}</h4>
        <ul>{(preview.rentit?.changes || []).map((c) => <li key={c.field}>{c.field}: {c.from || '—'} ← {c.to}</li>)}</ul>
        {preview.daftra ? <><h4>{t('التغييرات في سجل دفترة', 'Changes to the Daftra record')} {preview.daftra.clientId}</h4>
          <ul>{preview.daftra.changes.map((c) => <li key={c.field}>{c.field}: {c.from || '—'} ← {c.to}</li>)}</ul></> : null}
        {duplicates.length ? <p>{t('ستُعلَّم كمكررة:', 'Will be marked duplicate:')} {duplicates.join('، ')}</p> : null}
      </section> : null}
      {!readOnly && canWrite ? <>
        <label>{t('ملف الإثبات', 'Evidence file')} <input type="file" data-evidence accept="application/pdf,image/jpeg,image/png,image/webp"
          onChange={(e) => { setFile(e.target.files?.[0] || null); cmd.touch(); }} /></label>
        <label>{t('السبب', 'Reason')} <input data-reason value={reason} onChange={(e) => { setReason(e.target.value); cmd.touch(); }} /></label>
        <button type="button" data-action="identity-approve" disabled={!canApprove || cmd.busy} onClick={approve}>{t('اعتماد', 'Approve')}</button>
      </> : null}
      {latest ? <section data-outbox-status={latest.status}>
        <h4>{t('حالة التحديث في دفترة', 'Daftra update')}: {t(...(OUTBOX_WORDS[latest.status] || [latest.status, latest.status]))}</h4>
        {latest.lastError ? <p>{latest.lastError}{latest.lastErrorDetail ? ` · ${latest.lastErrorDetail}` : ''}</p> : null}
        {latest.status === 'needs_attention' && latest.daftraAfter ? <p>{t('في دفترة الآن:', 'In Daftra now:')} {JSON.stringify(latest.daftraAfter)}</p> : null}
        {!readOnly && canWrite && ['needs_attention', 'retry'].includes(latest.status) ? <>
          <button type="button" data-action="identity-retry" disabled={cmd.busy} onClick={() => retry(latest, false)}>{t('إعادة المحاولة', 'Retry')}</button>
          <button type="button" data-action="identity-retry-accept" disabled={cmd.busy} onClick={() => retry(latest, true)}>
            {t('قبول سجل دفترة الحالي ثم إعادة المحاولة', 'Accept the current Daftra record, then retry')}</button></> : null}
      </section> : null}
      <section data-identity-history><h4>{t('سجل الاعتمادات', 'Approval history')}</h4>
        <ul>{(read.history || []).map((v) => <li key={v.id}>{v.versionNo} · {v.approvedByName} · {new Date(v.approvedAt).toLocaleString(ar ? 'ar-SA' : 'en-GB')} · {v.reason} · {v.evidenceFileName}</li>)}</ul>
      </section>
    </article>
  );
}
```

Check `useAwCommand`'s returned names (`run`, `touch`, `busy`) at `frontend/src/components/awV2/useAwCommand.js` end of file, and what `uploadEvidence` returns (`grep -n "fileId" edge-api/src/services/financeRoutes.js`); the code accepts `fileId` or `id`.

- [ ] **Step 6: Run the tests**

Run: `npm --prefix frontend run test:ci -- IdentityCard`
Expected: PASS (5 tests). Fix only the component (not the test) unless a test contradicts the spec.

- [ ] **Step 7: Commit**

```bash
git add frontend/src/repositories/financeRepository.js frontend/src/components/awFinance/identityRules.js \
  frontend/src/components/awFinance/IdentityCard.jsx frontend/src/components/awFinance/IdentityCard.test.jsx
git commit -m "feat(frontend): billing identity card with preview, evidence, approval and Daftra write status

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Mount the card, list badge and statement buyer

**Files:**
- Modify: `frontend/src/components/awFinance/CustomerAccounts.jsx` (list item at line 265; selected-account panel at line 290)
- Modify: `frontend/src/components/awFinance/CustomerAccounts.test.jsx`
- Modify: `frontend/src/components/installationAccounting/ClaimStatement.jsx:45`
- Modify: `frontend/src/components/installationAccounting/ClaimStatement.test.jsx`
- Modify: the stylesheet that holds `aw2-` classes (find it: `grep -rln "\.aw2-hint" frontend/src --include=*.css`)

**Interfaces:**
- Consumes: `account.identityState` (Task 2), `<IdentityCard>` (Task 7), `stmt.buyer` (Task 2).

- [ ] **Step 1: Failing tests.** In `CustomerAccounts.test.jsx` add `jest.mock('./IdentityCard', () => ({ __esModule: true, default: (p) => <div data-identity-card-mock={p.accountId} /> }));` next to the other mocks, add `identityState: 'needs_decision'` to the `account` fixture, and append:

```jsx
test('the account list shows the identity badge and a company account mounts the identity card', async () => {
  await render();
  expect(container.querySelector('[data-account="3"] [data-identity-badge="needs_decision"]').textContent).toBe('يحتاج قرارًا');
  await click('[data-account="3"]');
  expect(container.querySelector('[data-identity-card-mock="3"]')).not.toBeNull();
});
```

In `ClaimStatement.test.jsx`, append a test that renders an issued statement whose fixture carries `buyer: { legalName: 'اسم معتمد', vatNumber: '399990000000113', snapshot: true }` while `lookups.accountName` returns `'اسم حي'`, and asserts the heading contains `'اسم معتمد'` and not `'اسم حي'` (reuse that file's existing render helper and fixture; add `buyer` to a copy of it).

Run: `npm --prefix frontend run test:ci -- CustomerAccounts ClaimStatement` → FAIL.

- [ ] **Step 2: Implement.**
  - `CustomerAccounts.jsx`: `import IdentityCard from './IdentityCard';` and a constant
    ```js
    const IDENTITY_BADGES = { approved: ['معتمدة', 'Approved'], needs_decision: ['يحتاج قرارًا', 'Needs a decision'], incomplete: ['ناقصة', 'Incomplete'] };
    ```
    Inside the list button at line 265, after the account name: `{a.kind === 'company' && a.identityState ? <span className={`aw2-badge identity-${a.identityState}`} data-identity-badge={a.identityState}>{pickText(IDENTITY_BADGES, a.identityState, ar)}</span> : null}` — check `pickText`'s expected map shape first (`grep -n "const pickText\|function pickText" -A3 frontend/src/components/awFinance/CustomerAccounts.jsx`) and shape `IDENTITY_BADGES` like `KINDS`.
    In the selected-account panel (after line 292, before the branch tabs): `{selected.kind === 'company' ? <IdentityCard lang={lang} accountId={selected.id} readOnly={readOnly} canWrite={canWrite} key={selected.id} /> : null}`. After an approval the account version changed: pass `onApproved={refresh}` only if the existing refresh function (`fetchAccounts`) exists under that name; otherwise leave the card self-contained (it reloads itself) and note it.
  - `ClaimStatement.jsx:45`: replace `{lookups.accountName(stmt.customerAccountId)}` with `{stmt.buyer?.legalName || lookups.accountName(stmt.customerAccountId)}`, and under the heading add `{stmt.buyer?.vatNumber ? <p className="aw2-hint">{word2('الرقم الضريبي', 'VAT')}: {stmt.buyer.vatNumber}{stmt.buyer.crNumber ? ` · ${word2('السجل التجاري', 'CR')}: ${stmt.buyer.crNumber}` : ''}</p> : null}` using that file's existing Arabic/English helper (find its name in the file; do not add a new helper).
  - Stylesheet: `.identity-choose td, .identity-choose th, .identity-chosen th { background: #fff4d6; }` `.identity-missing td, .identity-missing th, .identity-invalid td { background: #fde2e1; }` and badge colours for `.identity-approved` (green), `.identity-needs_decision` (amber), `.identity-incomplete` (red), following the existing badge class pattern in that file.

- [ ] **Step 3: Run the frontend checks**

```bash
npm --prefix frontend run test:ci
npm --prefix frontend run worker:test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run staging:gate
npm --prefix frontend run staging:build:verify
```
Expected: all PASS.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/awFinance/CustomerAccounts.jsx frontend/src/components/awFinance/CustomerAccounts.test.jsx \
  frontend/src/components/installationAccounting/ClaimStatement.jsx frontend/src/components/installationAccounting/ClaimStatement.test.jsx \
  <the stylesheet path found in this task>
git commit -m "feat(frontend): identity badge, identity card on company accounts, snapshot buyer on claim statements

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Staging walk-through and trial-account check (end of PR B)

**Files:**
- Create: `docs/superpowers/plans/2026-12-19-billing-identity-staging-check.md`

**Interfaces:**
- Consumes: everything above, deployed to Staging only after the owner approves each gate run.

Every step below that deploys, writes to the Staging database, changes a Staging secret or writes to the Daftra trial account needs the owner's approval for that action first. Production is out of scope for this plan (spec §7 rollout steps 3–4 are separate approvals).

- [ ] **Step 1: Write the checklist file** with these sections and fill in results as they are run:
  1. **Gate:** PR A merged → `npm run ops:staging-gate:remote` → Staging migration history includes `20261219100000`; Supabase security and performance advisors on the Staging ref show nothing new above INFO; `customer_identity_versions` and `daftra_outbox` have RLS on and no browser grants (query `pg_class.relrowsecurity` and `has_table_privilege('anon', ...)`).
  2. **Writes off (Staging):** `DAFTRA_WRITES_ENABLED` absent. As the Staging accountant E2E account on `staging.trkeebpro.app`: create a synthetic company `[CHECK] شركة تجريبية`, upload a synthetic PDF as evidence, fill the identity, preview, approve. Expected: card shows «معتمدة», history row with the file name, outbox row `queued` (only when a Daftra link exists), and no Daftra call in `wrangler tail` (search for `Daftra client update`: none).
  3. **Refusals in the browser:** invalid VAT → red row and preview disabled; reason of 2 characters → approve disabled; second tab approving with the old version → «تعارض في النسخة» message.
  4. **Claim statement:** issue a synthetic statement after approval; its heading shows the approved name; approving a version 2 afterwards does not change that statement.
  5. **Trial-account write check (separate owner approval):** set Staging secrets `DAFTRA_SUBDOMAIN` and `DAFTRA_API_KEY` to the trial account (owner saves the key in a mode-600 file; `wrangler secret put ... < file`; delete the file), run a pull, link the Task 1 test client, approve an identity, then set `DAFTRA_WRITES_ENABLED` to `true` on Staging only. Expected within one alert-cron firing: outbox `done`; the trial client shows the new values; other fields unchanged. Then edit the client by hand in the trial account, approve a version 2, and confirm `needs_attention` with `DAFTRA_CHANGED_IN_DAFTRA` and both versions shown; send an invalid value through a manual edit of the payload path is not possible from the UI, so check rejected data by temporarily using a VAT the trial account refuses (if it refuses none, record that). Confirm the duplicate test client was never modified (its `modified` time unchanged).
  6. **Restore:** remove `DAFTRA_WRITES_ENABLED` from Staging; restore the Staging Daftra secrets to their previous state (record which, without values).
- [ ] **Step 2:** Run sections 1–4 after the owner approves the PR B gate run; run section 5 only after its own approval.
- [ ] **Step 3: Commit**

```bash
git add docs/superpowers/plans/2026-12-19-billing-identity-staging-check.md
git commit -m "docs: billing identity Staging walk-through and trial-account write check

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Self-review (done while writing)

- **Spec coverage:** §1 decisions 1–4 → Tasks 2 (versions, evidence, reason, duplicates, companies only), 5 (auto update). Decision 4's flag "a Daftra record typed as an individual but carrying a VAT or CR" is already raised by D1 matching (`client_type` and M-rules); the card shows `linkStatus` for such records — no new code. §3 screen → Tasks 7–8. §4 data model → Tasks 2–3. §5 writing → Task 5 (+ retry in Task 3/6). §6 routes → Task 6. §7 testing and rollout → Tasks 2–9 tests and Task 9. §8 open point 1 → Task 1; open point 2 is the accountant's decision in the card, no code.
- **Placeholder scan:** the only deliberate variables are the Daftra mapping constants (fixed by Task 1 with an explicit fallback) and the stylesheet path (found by a given grep). Each "check before running" step names the exact command and the fix.
- **Names checked across tasks:** `readIdentity` / `approveIdentity` / `retryIdentityWrite` (FINANCE_RPC, Task 6) ↔ SQL `cust_read_identity` / `cust_approve_identity` / `daftra_outbox_retry`; `claimOutbox` / `recordOutbox` (DAFTRA_RPC, Task 5) ↔ `daftra_outbox_claim` / `daftra_outbox_record`; route ids `financeCustomerIdentity*` (matcher ↔ handlers ↔ test); `identityState` (SQL JSON ↔ list badge); `buyer` (SQL ↔ ClaimStatement); `previewToken` (preview ↔ approve ↔ card).
