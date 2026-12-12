-- supabase/tests/einvoice_persistence.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role), so missing grants fail
-- here; tamper attempts run as service_role and as the superuser.
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/einvoice_persistence.sql
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
grant select, insert on fx to service_role;
do $$
declare u bigint; t bigint; so bigint; so2 bigint; r bigint; r2 bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'einv.acc@local.test', 'x', 'accountant', 'active') returning id into u;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm', u, 'manager', '0500000000', 'E2E') returning id into t;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] customer', '0500000000', 'addr', 'Riyadh', 'scheduled', t, 'split') returning id into so;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] customer 2', '0500000000', 'addr', 'Riyadh', 'scheduled', t, 'split') returning id into so2;
  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id,
    submitted_by_user_id, buyer_kind, execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total)
    values ('AWR-2026-900001', so, t, t, u, 'individual', '{}'::jsonb, 'awaiting_payment', 1, 0.15, 100.00, 15.00, 115.00)
    returning id into r;
  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id,
    submitted_by_user_id, buyer_kind, execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total)
    values ('AWR-2026-900002', so2, t, t, u, 'individual', '{}'::jsonb, 'awaiting_payment', 1, 0.15, 100.00, 15.00, 115.00)
    returning id into r2;
  insert into fx values ('r', r), ('r2', r2);
end;
$$;

-- Helpers (pg_temp, rolled back). h(n) is a well-formed invoice hash; doc() commits one document.
create function pg_temp.h(n integer) returns text language sql immutable as $$ select encode(sha256(('h' || n)::bytea), 'base64') $$;
create function pg_temp.xml(n integer) returns text language sql immutable as $$ select '<Invoice>' || repeat('<cbc:Note>x</cbc:Note>', 6) || n || '</Invoice>' $$;
create function pg_temp.doc(p_env text, p_unit bigint, p_icv bigint, p_pih text, p_n integer, p_key text, p_type text,
  p_request bigint, p_ref bigint default null, p_bad_digest boolean default false, p_hash text default null)
returns jsonb language sql as $$
  select public.einv_commit_document(p_env, p_unit, p_icv, p_pih, coalesce(p_hash, pg_temp.h(p_n)), p_key, 'INV-' || p_n,
    gen_random_uuid(), p_type, '0200000', p_request, p_ref, date '2026-12-12', time '10:15:00', 100.00, 15.00, 115.00,
    pg_temp.xml(p_n), case when p_bad_digest then repeat('0', 64) else encode(sha256(convert_to(pg_temp.xml(p_n), 'UTF8')), 'hex') end,
    'AQID', '1234567890')
$$;
create function pg_temp.expect(p_sql text, p_code text) returns void language plpgsql as $$
declare caught text := '';
begin
  begin
    execute p_sql;
  exception when others then caught := sqlerrm;
  end;
  if caught = '' then raise exception 'expected % but the statement succeeded: %', p_code, p_sql; end if;
  if position(p_code in caught) = 0 then raise exception 'expected %, got "%" for: %', p_code, caught, p_sql; end if;
end;
$$;
grant execute on function pg_temp.h(integer), pg_temp.xml(integer), pg_temp.expect(text, text),
  pg_temp.doc(text, bigint, bigint, text, integer, text, text, bigint, bigint, boolean, text) to service_role;

-- Browser roles see nothing.
do $$
declare tbl text;
begin
  foreach tbl in array array['einvoice_units', 'einvoice_issue_jobs', 'einvoice_documents', 'einvoice_submissions'] loop
    if has_table_privilege('anon', 'public.' || tbl, 'select') or has_table_privilege('authenticated', 'public.' || tbl, 'select')
       or has_table_privilege('authenticated', 'public.' || tbl, 'insert') then raise exception 'browser role can read %', tbl; end if;
    if has_table_privilege('service_role', 'public.' || tbl, 'delete') then raise exception 'service_role can delete %', tbl; end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || tbl)::regclass) then raise exception 'RLS off on %', tbl; end if;
  end loop;
  if has_function_privilege('authenticated', 'public.einv_open_unit(text, text)', 'execute') then raise exception 'browser can open units'; end if;
end;
$$;

set local role service_role;

-- Units and head.
do $$
declare v jsonb; unit bigint; prod bigint;
begin
  v := public.einv_open_unit('sandbox', 'EGS sandbox 1');
  unit := (v->>'unitId')::bigint;
  if (v->>'lastIcv')::bigint <> 0 or v->>'lastHash' <> 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==' then
    raise exception 'new unit head wrong: %', v; end if;
  perform pg_temp.expect($q$select public.einv_open_unit('sandbox', 'EGS sandbox 2')$q$, 'EINV_UNIT_ALREADY_ACTIVE');
  perform pg_temp.expect($q$select public.einv_open_unit('staging', 'x unit')$q$, 'EINV_UNIT_INVALID');
  prod := (public.einv_open_unit('production', 'EGS production 1')->>'unitId')::bigint;
  if (public.einv_read_chain_head('sandbox')->>'unitId')::bigint <> unit then raise exception 'head read wrong unit'; end if;
  if public.einv_read_chain_head('simulation') is not null then raise exception 'head for an environment without unit'; end if;
  insert into fx values ('unit', unit), ('prod', prod);
end;
$$;

-- Jobs are idempotent per key.
do $$
declare v jsonb; r bigint := (select id from fx where name = 'r');
begin
  v := public.einv_enqueue_issue_job('AWR-2026-900001:386', r, '386', 'prepayment_received');
  if not (v->>'created')::boolean or v->>'status' <> 'pending' then raise exception 'enqueue: %', v; end if;
  v := public.einv_enqueue_issue_job('AWR-2026-900001:386', r, '386', 'prepayment_received');
  if (v->>'created')::boolean then raise exception 'second enqueue created a job'; end if;
  perform pg_temp.expect(format($q$select public.einv_enqueue_issue_job('AWR-2026-900001:386', %s, '388', 'final_settlement')$q$, r), 'EINV_JOB_MISMATCH');
  if (select count(*) from public.einvoice_issue_jobs) <> 1 then raise exception 'job count'; end if;
end;
$$;

-- First document, replay, and refusals that store nothing.
do $$
declare v jsonb; unit bigint := (select id from fx where name = 'unit'); r bigint := (select id from fx where name = 'r');
  c0 text := 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';
begin
  perform pg_temp.expect(format($q$select pg_temp.doc('production', %s, 1, %L, 1, 'AWR-2026-900001:386', '386', %s)$q$, unit, c0, r), 'EINV_ENVIRONMENT_MISMATCH');
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 1, %L, 1, 'AWR-2026-900001:nope', '386', %s)$q$, unit, c0, r), 'EINV_JOB_NOT_FOUND');
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 1, %L, 1, 'AWR-2026-900001:386', '388', %s)$q$, unit, c0, r), 'EINV_JOB_MISMATCH');
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 2, %L, 1, 'AWR-2026-900001:386', '386', %s)$q$, unit, c0, r), 'EINV_CHAIN_HEAD_MOVED');
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 1, %L, 1, 'AWR-2026-900001:386', '386', %s)$q$, unit, pg_temp.h(99), r), 'EINV_CHAIN_HEAD_MOVED');
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 1, %L, 1, 'AWR-2026-900001:386', '386', %s, null, true)$q$, unit, c0, r), 'EINV_XML_DIGEST_MISMATCH');
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 1, %L, 1, 'AWR-2026-900001:386', '386', %s, null, false, 'not-a-hash')$q$, unit, c0, r), 'EINV_DOCUMENT_INVALID');
  if (select count(*) from public.einvoice_documents) <> 0 or (select last_icv from public.einvoice_units where id = unit) <> 0 then
    raise exception 'a refused commit stored something'; end if;

  v := pg_temp.doc('sandbox', unit, 1, c0, 1, 'AWR-2026-900001:386', '386', r);
  if (v->>'icv')::bigint <> 1 or (v->>'replayed')::boolean then raise exception 'first commit: %', v; end if;
  insert into fx values ('d386', (v->>'documentId')::bigint);
  if (select last_icv from public.einvoice_units where id = unit) <> 1 or (select last_hash from public.einvoice_units where id = unit) <> pg_temp.h(1) then
    raise exception 'head did not move'; end if;
  if (select status from public.einvoice_issue_jobs where document_key = 'AWR-2026-900001:386') <> 'issued' then raise exception 'job not issued'; end if;

  -- Same key and same hash is a replay; a different hash for an issued key is refused.
  v := pg_temp.doc('sandbox', unit, 1, c0, 1, 'AWR-2026-900001:386', '386', r);
  if not (v->>'replayed')::boolean or (v->>'documentId')::bigint <> (select id from fx where name = 'd386') then raise exception 'replay: %', v; end if;
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 2, %L, 7, 'AWR-2026-900001:386', '386', %s)$q$, unit, pg_temp.h(1), r), 'EINV_ALREADY_ISSUED');
  if (select count(*) from public.einvoice_documents) <> 1 then raise exception 'replay stored a document'; end if;
end;
$$;

-- References: 381 needs a 386/388 of the same request; 388 may reference only a 386 (or nothing, for companies).
do $$
declare v jsonb; unit bigint := (select id from fx where name = 'unit'); r bigint := (select id from fx where name = 'r');
  r2 bigint := (select id from fx where name = 'r2'); d386 bigint := (select id from fx where name = 'd386');
begin
  perform public.einv_enqueue_issue_job('AWR-2026-900001:381:line-1:line_canceled', r, '381', 'line_canceled');
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 2, %L, 2, 'AWR-2026-900001:381:line-1:line_canceled', '381', %s)$q$, unit, pg_temp.h(1), r), 'EINV_DOCUMENT_INVALID');
  perform public.einv_enqueue_issue_job('AWR-2026-900002:381:line-1:line_canceled', r2, '381', 'line_canceled');
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 2, %L, 2, 'AWR-2026-900002:381:line-1:line_canceled', '381', %s, %s)$q$, unit, pg_temp.h(1), r2, d386), 'EINV_REFERENCE_INVALID');
  v := pg_temp.doc('sandbox', unit, 2, pg_temp.h(1), 2, 'AWR-2026-900001:381:line-1:line_canceled', '381', r, d386);
  insert into fx values ('d381', (v->>'documentId')::bigint);
  perform public.einv_enqueue_issue_job('AWR-2026-900001:388', r, '388', 'final_settlement');
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 3, %L, 3, 'AWR-2026-900001:388', '388', %s, %s)$q$, unit, pg_temp.h(2), r, (select id from fx where name = 'd381')), 'EINV_REFERENCE_INVALID');
  v := pg_temp.doc('sandbox', unit, 3, pg_temp.h(2), 3, 'AWR-2026-900001:388', '388', r, d386);
  -- A company 388 has no 386 to reference.
  perform public.einv_enqueue_issue_job('AWR-2026-900002:388', r2, '388', 'final_settlement');
  v := pg_temp.doc('sandbox', unit, 4, pg_temp.h(3), 4, 'AWR-2026-900002:388', '388', r2);
  if (v->>'icv')::bigint <> 4 then raise exception 'company 388: %', v; end if;
end;
$$;

-- Tampering as the Worker role: documents and submissions never change; the head never jumps; jobs keep their rules.
do $$
declare unit bigint := (select id from fx where name = 'unit'); d386 bigint := (select id from fx where name = 'd386');
  r bigint := (select id from fx where name = 'r');
begin
  perform pg_temp.expect(format('update public.einvoice_documents set gross_amount = 1 where id = %s', d386), 'permission denied');
  perform pg_temp.expect(format('delete from public.einvoice_documents where id = %s', d386), 'permission denied');
  perform pg_temp.expect(format('update public.einvoice_units set last_icv = 9, last_hash = %L where id = %s', pg_temp.h(9), unit), 'EINV_CHAIN_BROKEN');
  perform pg_temp.expect(format('update public.einvoice_units set last_hash = %L where id = %s', pg_temp.h(9), unit), 'EINV_CHAIN_BROKEN');
  perform pg_temp.expect(format($q$update public.einvoice_units set environment = 'production' where id = %s$q$, unit), 'EINV_UNIT_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format($q$update public.einvoice_issue_jobs set status = 'pending', document_id = null, version = version + 1 where document_key = 'AWR-2026-900001:386'$q$), 'EINV_ALREADY_ISSUED');
  perform public.einv_enqueue_issue_job('AWR-2026-900001:381:line-2:line_canceled', r, '381', 'line_canceled');
  perform pg_temp.expect(format($q$update public.einvoice_issue_jobs set status = 'issued', document_id = %s, version = version + 1 where document_key = 'AWR-2026-900001:381:line-2:line_canceled'$q$, d386), 'EINV_JOB_MISMATCH');
  perform pg_temp.expect($q$update public.einvoice_issue_jobs set document_key = 'other-key' where document_key = 'AWR-2026-900001:381:line-2:line_canceled'$q$, 'EINV_JOB_FIELDS_IMMUTABLE');
  -- A direct insert that skips a step or targets an issued job is refused by the trigger, not only by the function.
  perform pg_temp.expect(format($q$insert into public.einvoice_documents (unit_id, icv, pih, invoice_hash, document_key, invoice_number,
      document_uuid, type_code, subtype, request_id, references_document_id, issue_date, issue_time, net_amount, vat_amount, gross_amount,
      signed_xml, xml_sha256, qr, certificate_serial)
    values (%s, 6, %L, %L, 'AWR-2026-900001:381:line-2:line_canceled', 'INV-6', gen_random_uuid(), '381', '0200000', %s, %s,
      date '2026-12-12', time '10:15:00', 100, 15, 115, pg_temp.xml(6), encode(sha256(convert_to(pg_temp.xml(6), 'UTF8')), 'hex'), 'AQID', '1')$q$,
    unit, pg_temp.h(4), pg_temp.h(6), r, d386), 'EINV_CHAIN_BROKEN');
  perform pg_temp.expect(format($q$insert into public.einvoice_documents (unit_id, icv, pih, invoice_hash, document_key, invoice_number,
      document_uuid, type_code, subtype, request_id, references_document_id, issue_date, issue_time, net_amount, vat_amount, gross_amount,
      signed_xml, xml_sha256, qr, certificate_serial)
    values (%s, 5, %L, %L, 'AWR-2026-900001:386', 'INV-5', gen_random_uuid(), '386', '0200000', %s, null,
      date '2026-12-12', time '10:15:00', 100, 15, 115, pg_temp.xml(5), encode(sha256(convert_to(pg_temp.xml(5), 'UTF8')), 'hex'), 'AQID', '1')$q$,
    unit, pg_temp.h(4), pg_temp.h(5), r), 'EINV_JOB_NOT_PENDING');
  -- Job transitions: pending -> blocked -> pending -> failed -> pending; failed -> issued is refused.
  update public.einvoice_issue_jobs set status = 'blocked', version = version + 1 where document_key = 'AWR-2026-900001:381:line-2:line_canceled';
  update public.einvoice_issue_jobs set status = 'pending', version = version + 1 where document_key = 'AWR-2026-900001:381:line-2:line_canceled';
  update public.einvoice_issue_jobs set status = 'failed', attempts = 1, last_error_code = 'EINV_X', version = version + 1
    where document_key = 'AWR-2026-900001:381:line-2:line_canceled';
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 5, %L, 5, 'AWR-2026-900001:381:line-2:line_canceled', '381', %s, %s)$q$, unit, pg_temp.h(4), r, d386), 'EINV_JOB_NOT_PENDING');
  perform pg_temp.expect($q$update public.einvoice_issue_jobs set status = 'blocked', version = version + 1 where document_key = 'AWR-2026-900001:381:line-2:line_canceled'$q$, 'EINV_JOB_TRANSITION_INVALID');
  perform pg_temp.expect($q$update public.einvoice_issue_jobs set attempts = 0, version = version + 1 where document_key = 'AWR-2026-900001:381:line-2:line_canceled'$q$, 'EINV_JOB_FIELDS_IMMUTABLE');
  update public.einvoice_issue_jobs set status = 'pending', version = version + 1 where document_key = 'AWR-2026-900001:381:line-2:line_canceled';
  perform pg_temp.doc('sandbox', unit, 5, pg_temp.h(4), 5, 'AWR-2026-900001:381:line-2:line_canceled', '381', r, d386);
  if (select attempts from public.einvoice_issue_jobs where document_key = 'AWR-2026-900001:381:line-2:line_canceled') <> 2 then raise exception 'attempts'; end if;
end;
$$;

-- Submissions are insert-only and their result must fit their kind.
do $$
declare d386 bigint := (select id from fx where name = 'd386');
begin
  insert into public.einvoice_submissions (document_id, attempt, kind, sent_at, http_status, result)
    values (d386, 1, 'reporting', now(), 503, 'TRANSPORT_ERROR');
  insert into public.einvoice_submissions (document_id, attempt, kind, sent_at, http_status, result, warning_codes)
    values (d386, 2, 'reporting', now(), 202, 'REPORTED_WITH_WARNINGS', array['BR-KSA-98']);
  perform pg_temp.expect(format($q$insert into public.einvoice_submissions (document_id, attempt, kind, sent_at, result) values (%s, 2, 'reporting', now(), 'REPORTED')$q$, d386), 'duplicate key');
  perform pg_temp.expect(format($q$insert into public.einvoice_submissions (document_id, attempt, kind, sent_at, result) values (%s, 3, 'reporting', now(), 'CLEARED')$q$, d386), 'einvoice_submissions');
  perform pg_temp.expect(format($q$insert into public.einvoice_submissions (document_id, attempt, kind, sent_at, result) values (%s, 3, 'clearance', now(), 'CLEARED')$q$, d386), 'einvoice_submissions_cleared_xml');
  perform pg_temp.expect(format($q$update public.einvoice_submissions set result = 'REPORTED' where document_id = %s$q$, d386), 'permission denied');
end;
$$;

-- Retiring a unit is final; a new unit starts a new chain at ICV 1.
do $$
declare unit bigint := (select id from fx where name = 'unit'); n bigint; r bigint := (select id from fx where name = 'r');
begin
  update public.einvoice_units set active = false, retired_at = now() where id = unit;
  perform pg_temp.expect(format('update public.einvoice_units set active = true, retired_at = null where id = %s', unit), 'EINV_UNIT_FIELDS_IMMUTABLE');
  perform public.einv_enqueue_issue_job('AWR-2026-900001:381:line-3:line_canceled', r, '381', 'line_canceled');
  perform pg_temp.expect(format($q$select pg_temp.doc('sandbox', %s, 6, %L, 6, 'AWR-2026-900001:381:line-3:line_canceled', '381', %s, %s)$q$, unit, pg_temp.h(5), r, (select id from fx where name = 'd386')), 'EINV_UNIT_NOT_ACTIVE');
  n := (public.einv_open_unit('sandbox', 'EGS sandbox 2')->>'unitId')::bigint;
  perform pg_temp.doc('sandbox', n, 1, 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==', 6,
    'AWR-2026-900001:381:line-3:line_canceled', '381', r, (select id from fx where name = 'd386'));
end;
$$;

-- Whole-chain invariant: per unit, ICV is 1..last_icv with no gap, each PIH is the previous hash, the head is the last hash.
do $$
declare bad integer;
begin
  select count(*) into bad from (
    select d.unit_id, d.icv, d.pih, lag(d.invoice_hash) over w as prev_hash, row_number() over w as rn
    from public.einvoice_documents d window w as (partition by d.unit_id order by d.icv)) x
  where x.icv <> x.rn or (x.rn = 1 and x.pih <> 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==')
     or (x.rn > 1 and x.pih <> x.prev_hash);
  if bad <> 0 then raise exception 'chain invariant broken in % rows', bad; end if;
  select count(*) into bad from public.einvoice_units u
  where u.last_icv <> (select count(*) from public.einvoice_documents d where d.unit_id = u.id)
     or (u.last_icv > 0 and u.last_hash <> (select d.invoice_hash from public.einvoice_documents d where d.unit_id = u.id and d.icv = u.last_icv));
  if bad <> 0 then raise exception 'head invariant broken for % units', bad; end if;
end;
$$;

reset role;

-- The superuser is held to the same rules by the triggers.
do $$
declare d386 bigint := (select id from fx where name = 'd386');
begin
  perform pg_temp.expect(format('update public.einvoice_documents set signed_xml = signed_xml || %L where id = %s', 'x', d386), 'append-only');
  perform pg_temp.expect(format('delete from public.einvoice_documents where id = %s', d386), 'append-only');
  perform pg_temp.expect('truncate public.einvoice_submissions', 'append-only');
  perform pg_temp.expect('truncate public.einvoice_documents cascade', 'append-only');
  perform pg_temp.expect('delete from public.einvoice_units', 'never deleted');
  perform pg_temp.expect('delete from public.einvoice_issue_jobs', 'never deleted');
end;
$$;

select 'einvoice_persistence: ok';
rollback;
