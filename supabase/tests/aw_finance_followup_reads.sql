-- supabase/tests/aw_finance_followup_reads.sql
-- Follow-up reads (Task 39a; rulings PR6-6, PR6-7, PR6-8, PR6-9, PR6-11): receivables keyset paging next to the
-- unchanged 2-arg read, statement credit purpose with unallocated/unclassified totals, company_approved against
-- paid, offset request numbers and canceled batch flags in fin_batch_json, known finance file keys, and the
-- service_role-only grants of every new or redefined function. Runs inside the rolled-back transaction of
-- run_aw_finance_checks.sh.
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
create function pg_temp.fp(p text) returns text language sql as $f$ select md5(p) || md5(p || '.') $f$;
create function pg_temp.fx(p text) returns bigint language sql as $f$ select id from fx where name = p $f$;
create function pg_temp.order_for(p_tm bigint, p_tag text) returns bigint language sql as $f$
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] ' || p_tag, '0500000030', 'a', 'Riyadh', 'scheduled', p_tm, 'split') returning id
$f$;
-- Individual request, collected by the contractor and remitted to the bank: its payable is ready.
create function pg_temp.paid_individual(p_tag text) returns bigint language plpgsql as $f$
declare res jsonb; rid bigint; txn bigint; tm bigint := pg_temp.fx('tm'); tmu bigint := pg_temp.fx('tmu'); acc bigint := pg_temp.fx('acc');
begin
  res := public.aw_submit_request(pg_temp.order_for(tm, p_tag), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('pipe'),
    'quantity', '1')), null, gen_random_uuid(), pg_temp.fp(p_tag || 's'), tmu);
  rid := (res->>'id')::bigint;
  perform public.fin_record_contractor_collection(rid, (res->>'version')::int, res->>'grossTotal', now(), gen_random_uuid(), pg_temp.fp(p_tag || 'c'), tmu);
  txn := (public.fin_record_bank_transaction('in', current_date, res->>'grossTotal', 'FU-RMT-' || rid, 'tm', 'contractor_remittance', null, tm, null,
    gen_random_uuid(), pg_temp.fp(p_tag || 'b'), acc)->>'id')::bigint;
  perform public.fin_match_contractor_remittance(txn, rid, gen_random_uuid(), pg_temp.fp(p_tag || 'm'), acc);
  return rid;
end;
$f$;

-- Fixtures: an accountant, the contractor (top-level team manager), one catalog item, one company account.
do $$
declare acc bigint; tmu bigint; tm bigint; pipe bigint; company bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'fu.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'fu.tm@local.test', 'x', 'technician', 'active') returning id into tmu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm', tmu, 'manager', '0500000000', 'E2E') returning id into tm;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('fu_pipe', 'بند', 'Item', 'متر', 'm', 100.00, 'decimal', 50, acc, acc) returning id into pipe;
  company := (public.fin_save_customer_account(null, null, jsonb_build_object(
    'kind', 'company', 'legalName', '[CHECK] FU Company', 'vatStatus', 'registered', 'vatNumber', '311111111111113',
    'crNumber', '1010999999', 'address', jsonb_build_object('city', 'Riyadh', 'line', 'King Fahd Rd'),
    'invoiceChannel', 'email', 'invoiceRecipient', 'ap@example.test', 'paymentTermsDays', 30), gen_random_uuid(), pg_temp.fp('acct'), acc)->>'id')::bigint;
  insert into fx values ('acc', acc), ('tmu', tmu), ('tm', tm), ('pipe', pipe), ('company', company);
end;
$$;

-- Access: every new or redefined function is security invoker, search_path '', and executable by service_role only.
-- service_role really runs them; authenticated is refused.
create function pg_temp.check_acl(p_sig text) returns void language plpgsql as $f$
begin
  if to_regprocedure(p_sig) is null then raise exception '% is not defined', p_sig; end if;
  if has_function_privilege('anon', p_sig, 'EXECUTE') or has_function_privilege('authenticated', p_sig, 'EXECUTE')
     or not has_function_privilege('service_role', p_sig, 'EXECUTE') then raise exception '% must be service_role only', p_sig; end if;
  if exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where p.oid = to_regprocedure(p_sig) and a.grantee = 0) then raise exception '% is executable by public', p_sig; end if;
  if not exists (select 1 from pg_proc where oid = to_regprocedure(p_sig) and not prosecdef and 'search_path=""' = any(proconfig)) then
    raise exception '% must be security invoker with an empty search_path', p_sig; end if;
end;
$f$;
do $$
declare sig text; res jsonb;
begin
  foreach sig in array array['public.fin_read_receivables_page(bigint,boolean,bigint,integer)', 'public.fin_read_receivables(bigint,boolean)',
      'public.fin_read_customer_statement(bigint,bigint)', 'public.aw_read_order_summary(bigint)', 'public.fin_batch_json(bigint)',
      'public.fin_read_known_file_keys(text[])'] loop
    perform pg_temp.check_acl(sig);
  end loop;
  -- Same parameter lists on the redefinitions (no overload was added next to them).
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
      and p.proname in ('fin_read_customer_statement', 'aw_read_order_summary', 'fin_batch_json', 'fin_read_receivables')) <> 4 then
    raise exception 'a redefined read gained an overload'; end if;
  if (select pg_get_function_identity_arguments('public.fin_read_customer_statement(bigint,bigint)'::regprocedure)) <> 'p_account_id bigint, p_branch_id bigint'
     or (select pg_get_function_identity_arguments('public.aw_read_order_summary(bigint)'::regprocedure)) <> 'p_service_order_id bigint'
     or (select pg_get_function_identity_arguments('public.fin_batch_json(bigint)'::regprocedure)) <> 'p_batch_id bigint'
     or (select pg_get_function_identity_arguments('public.fin_read_receivables(bigint,boolean)'::regprocedure)) <> 'p_contractor_technician_id bigint, p_open_only boolean' then
    raise exception 'a redefined read changed its parameter names'; end if;
  set local role service_role;
  res := public.fin_read_receivables_page(null, false, null, 1);
  res := public.fin_read_known_file_keys(array['finance/x']);
  res := public.aw_read_order_summary(-1);
  res := public.fin_read_customer_statement(-1, null);
  res := public.fin_batch_json(-1);
  reset role;
  foreach sig in array array['select public.fin_read_receivables_page(null, false, null, 1)', 'select public.fin_read_known_file_keys(array[''x''])',
      'select public.aw_read_order_summary(-1)', 'select public.fin_read_customer_statement(-1, null)', 'select public.fin_batch_json(-1)',
      'select public.fin_read_receivables(null, false)'] loop
    begin
      set local role authenticated;
      execute sig;
      raise exception 'authenticated ran: %', sig;
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
  raise notice 'aw_finance_followup_reads access: ok';
end;
$$;

-- Paid requests X and Y, a draft batch B1 over X (its item anchors the receivables below), 104 open receivables and
-- one settled receivable for the contractor. The receivable rows are inserted directly: this block checks the read,
-- and the commands that create receivables are covered by aw_finance_commands.sql.
do $$
declare acc bigint := pg_temp.fx('acc'); tm bigint := pg_temp.fx('tm'); x bigint; y bigint; b1 jsonb; item bigint;
begin
  x := pg_temp.paid_individual('fx'); y := pg_temp.paid_individual('fy');
  b1 := public.fin_create_payout_batch(tm, array[(select id from public.contractor_payables where request_id = x)], '[]', gen_random_uuid(), pg_temp.fp('b1'), acc);
  item := (select id from public.contractor_payout_batch_items where batch_id = (b1->>'id')::bigint);
  insert into public.contractor_receivables (contractor_technician_id, request_id, payout_batch_item_id, amount, reason_kind, status)
    select tm, x, item, 10.00, 'line_cancel', 'open' from generate_series(1, 104);
  insert into public.contractor_receivables (contractor_technician_id, request_id, payout_batch_item_id, amount, reason_kind, status)
    values (tm, x, item, 5.00, 'line_cancel', 'settled');
  insert into fx values ('x', x), ('y', y), ('b1', (b1->>'id')::bigint);
end;
$$;

-- PR6-6: keyset paging on id desc, limit clamped to 1..100 (default 50), nextCursor only when the page is full.
do $$
declare tm bigint := pg_temp.fx('tm'); res jsonb; res2 jsonb; ids bigint[]; all_ids bigint[]; settled bigint; old jsonb; paged jsonb := '[]'; cur bigint;
begin
  select array_agg(id order by id desc) into all_ids from public.contractor_receivables where contractor_technician_id = tm;
  settled := (select id from public.contractor_receivables where contractor_technician_id = tm and status = 'settled');
  -- Default limit 50.
  res := public.fin_read_receivables_page(tm, false, null, null);
  if jsonb_array_length(res->'items') <> 50 or (res->>'nextCursor')::bigint <> all_ids[50] then raise exception 'default page %', res->'nextCursor'; end if;
  select array_agg((v->>'id')::bigint order by o) into ids from jsonb_array_elements(res->'items') with ordinality t(v, o);
  if ids <> all_ids[1:50] then raise exception 'page order must be id desc'; end if;
  -- Upper clamp: 1000 -> 100; the next page holds the remaining 5 and ends the list.
  res := public.fin_read_receivables_page(tm, false, null, 1000);
  if jsonb_array_length(res->'items') <> 100 or (res->>'nextCursor')::bigint <> all_ids[100] then raise exception 'upper clamp'; end if;
  res2 := public.fin_read_receivables_page(tm, false, (res->>'nextCursor')::bigint, 1000);
  select array_agg((v->>'id')::bigint order by o) into ids from jsonb_array_elements(res2->'items') with ordinality t(v, o);
  if ids <> all_ids[101:105] or res2->'nextCursor' <> 'null'::jsonb then raise exception 'last page %', res2; end if;
  -- Lower clamp: 0 and negative -> 1.
  res := public.fin_read_receivables_page(tm, false, null, 0);
  if jsonb_array_length(res->'items') <> 1 or (res->>'nextCursor')::bigint <> all_ids[1] then raise exception 'lower clamp 0'; end if;
  res := public.fin_read_receivables_page(tm, false, null, -5);
  if jsonb_array_length(res->'items') <> 1 then raise exception 'lower clamp negative'; end if;
  -- A page that ends exactly at the last row is full, so it carries a cursor; the page after it is empty with a null cursor.
  res := public.fin_read_receivables_page(tm, false, all_ids[100], 5);
  if jsonb_array_length(res->'items') <> 5 or (res->>'nextCursor')::bigint <> all_ids[105] then raise exception 'exact last page'; end if;
  res := public.fin_read_receivables_page(tm, false, all_ids[105], 5);
  if res->'items' <> '[]'::jsonb or res->'nextCursor' <> 'null'::jsonb then raise exception 'empty page %', res; end if;
  -- open_only drops the settled row; a contractor filter of another contractor returns nothing.
  res := public.fin_read_receivables_page(tm, true, null, 100);
  res2 := public.fin_read_receivables_page(tm, true, (res->>'nextCursor')::bigint, 100);
  if jsonb_array_length(res->'items') + jsonb_array_length(res2->'items') <> 104 or res2->'nextCursor' <> 'null'::jsonb
     or exists (select 1 from jsonb_array_elements(res->'items' || res2->'items') v where (v->>'id')::bigint = settled or v->>'status' = 'settled') then
    raise exception 'open_only paging'; end if;
  res := public.fin_read_receivables_page(987654321, false, null, 10);
  if res <> '{"items": [], "nextCursor": null}'::jsonb then raise exception 'other contractor %', res; end if;
  -- Walking every page with limit 7 yields exactly the items of the 2-arg read, in reverse order and the same shape.
  cur := null;
  loop
    res := public.fin_read_receivables_page(tm, false, cur, 7);
    paged := paged || (res->'items');
    exit when res->'nextCursor' = 'null'::jsonb;
    cur := (res->>'nextCursor')::bigint;
  end loop;
  old := public.fin_read_receivables(tm, false)->'items';
  if paged <> (select jsonb_agg(v order by (v->>'id')::bigint desc) from jsonb_array_elements(old) v) then raise exception 'page items differ from the 2-arg read'; end if;
  if (select array_agg(k order by k) from jsonb_object_keys(paged->0) k) <> array['amount', 'createdAt', 'id', 'reasonKind', 'remaining', 'requestId', 'requestNumber', 'status'] then
    raise exception 'item keys %', paged->0; end if;
  raise notice 'aw_finance_followup_reads paging: ok';
end;
$$;

-- The 2-arg read is unchanged: unpaged, id asc, items only; the contractor statement still embeds it.
do $$
declare tm bigint := pg_temp.fx('tm'); acc bigint := pg_temp.fx('acc'); res jsonb; ids bigint[];
begin
  res := public.fin_read_receivables(tm, false);
  if (select array_agg(k) from jsonb_object_keys(res) k) <> array['items'] or jsonb_array_length(res->'items') <> 105 then raise exception '2-arg shape'; end if;
  select array_agg((v->>'id')::bigint order by o) into ids from jsonb_array_elements(res->'items') with ordinality t(v, o);
  if ids <> (select array_agg(id order by id) from public.contractor_receivables where contractor_technician_id = tm) then raise exception '2-arg order'; end if;
  if jsonb_array_length(public.fin_read_receivables(tm, true)->'items') <> 104 then raise exception '2-arg open_only'; end if;
  if public.fin_read_contractor_statement(tm, acc, 'accountant')->'receivables' <> res->'items' then raise exception 'contractor statement receivables'; end if;
  raise notice 'aw_finance_followup_reads 2-arg read: ok';
end;
$$;

-- PR6-8: offsets carry the receivable's request; a canceled batch keeps every item and offset, flagged, with its
-- stored totals (no recomputation).
do $$
declare acc bigint := pg_temp.fx('acc'); tm bigint := pg_temp.fx('tm'); x bigint := pg_temp.fx('x'); y bigint := pg_temp.fx('y');
  rv bigint; b2 jsonb; res jsonb; xnum text := (select request_number from public.aw_requests where id = pg_temp.fx('x'));
begin
  rv := (select max(id) from public.contractor_receivables where contractor_technician_id = tm and status = 'open');
  b2 := public.fin_create_payout_batch(tm, array[(select id from public.contractor_payables where request_id = y)],
    jsonb_build_array(jsonb_build_object('receivableId', rv, 'amount', '10.00')), gen_random_uuid(), pg_temp.fp('b2'), acc);
  if b2->>'itemsTotal' <> '100.00' or b2->>'offsetsTotal' <> '10.00' or b2->>'transferAmount' <> '90.00' then raise exception 'b2 totals %', b2; end if;
  if b2->'offsets' <> jsonb_build_array(jsonb_build_object('receivableId', rv, 'requestId', x, 'requestNumber', xnum, 'amount', '10.00', 'releasedByCancel', false)) then
    raise exception 'draft offsets %', b2->'offsets'; end if;
  if jsonb_array_length(b2->'items') <> 1 or b2->'items'->0->>'active' <> 'true' or b2->'items'->0->>'removedByCancel' <> 'false'
     or (b2->'items'->0->>'requestId')::bigint <> y then raise exception 'draft items %', b2->'items'; end if;
  res := public.fin_cancel_payout_batch((b2->>'id')::bigint, (b2->>'version')::int, 'إلغاء للفحص', gen_random_uuid(), pg_temp.fp('b2x'), acc);
  if res->>'status' <> 'canceled' or res->>'itemsTotal' <> '100.00' or res->>'offsetsTotal' <> '10.00' or res->>'transferAmount' <> '90.00' then
    raise exception 'canceled totals must stay the stored values %', res; end if;
  if jsonb_array_length(res->'items') <> 1 or res->'items'->0->>'active' <> 'false' or res->'items'->0->>'removedByCancel' <> 'true'
     or res->'items'->0->>'amount' <> '100.00' then raise exception 'canceled items %', res->'items'; end if;
  if res->'offsets' <> jsonb_build_array(jsonb_build_object('receivableId', rv, 'requestId', x, 'requestNumber', xnum, 'amount', '10.00', 'releasedByCancel', true)) then
    raise exception 'canceled offsets %', res->'offsets'; end if;
  if public.fin_receivable_remaining(rv) <> 10.00 then raise exception 'offset not released'; end if;
  -- The list read uses the same builder.
  if (select v from jsonb_array_elements(public.fin_read_payout_batches('canceled', null, 100)->'items') v where (v->>'id')::bigint = (b2->>'id')::bigint)
     is distinct from public.fin_batch_json((b2->>'id')::bigint) then raise exception 'list read differs from fin_batch_json'; end if;
  -- An untouched draft batch keeps its items active and unflagged.
  res := public.fin_batch_json(pg_temp.fx('b1'));
  if res->>'status' <> 'draft' or res->'items'->0->>'removedByCancel' <> 'false' or res->'offsets' <> '[]'::jsonb then raise exception 'b1 %', res; end if;
  raise notice 'aw_finance_followup_reads batches: ok';
end;
$$;

-- PR6-7 and PR6-9: a company request (price locked by the company approval) is company_approved, an individual
-- collected request is paid, unlocked requests are awaiting. Statement credits carry purpose; unallocated counts
-- only customer receipts and credit notes, unclassified holds the rest.
do $$
declare acc bigint := pg_temp.fx('acc'); tm bigint := pg_temp.fx('tm'); tmu bigint := pg_temp.fx('tmu'); company bigint := pg_temp.fx('company');
  so bigint; so_await bigint; rid bigint; res jsonb; inv bigint; cn bigint; t_rcpt bigint; t_unk bigint; t_rmt bigint; t_pay bigint; credit jsonb; expected text;
  today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  -- Order summary.
  res := public.aw_read_order_summary((select service_order_id from public.aw_requests where id = pg_temp.fx('y')));
  if res->'items'->0->>'paymentState' <> 'paid' or res->'items'->0->>'buyerKind' <> 'individual' then raise exception 'individual paid %', res; end if;
  so_await := pg_temp.order_for(tm, 'await');
  perform public.aw_submit_request(so_await, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('pipe'), 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('aw'), tmu);
  if public.aw_read_order_summary(so_await)->'items'->0->>'paymentState' <> 'awaiting' then raise exception 'individual awaiting'; end if;
  so := pg_temp.order_for(tm, 'co');
  res := public.aw_submit_request(so, 'company', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('pipe'), 'quantity', '2')),
    null, gen_random_uuid(), pg_temp.fp('co1'), tmu);
  rid := (res->>'id')::bigint;
  res := public.aw_assign_buyer(rid, (res->>'version')::int, company, null, gen_random_uuid(), pg_temp.fp('co2'), acc);
  if public.aw_read_order_summary(so)->'items'->0->>'paymentState' <> 'awaiting' then raise exception 'company before approval'; end if;
  res := public.aw_record_company_approval(rid, (res->>'version')::int, 'ممثل', res->>'grossTotal', 'PO-FU', null, gen_random_uuid(), pg_temp.fp('co3'), acc);
  res := public.aw_read_order_summary(so);
  if res->'items'->0->>'paymentState' <> 'company_approved' or res->'items'->0->>'buyerKind' <> 'company' then raise exception 'company approved %', res; end if;
  if (select price_locked_at is null from public.aw_requests where id = rid) then raise exception 'approval must lock the price'; end if;

  -- Statement: execute, approve, invoice 230.00 paid in full by a customer receipt, then a correction to one unit and its
  -- credit note 115.00, which becomes a credit balance (available 115.00).
  res := public.aw_report_execution(rid, (select version from public.aw_requests where id = rid), jsonb_build_array(jsonb_build_object(
    'lineId', (select id from public.aw_request_lines where request_id = rid), 'executedQuantity', '2')), gen_random_uuid(), pg_temp.fp('co4'), tmu);
  res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', today, today + 30, '', gen_random_uuid(), pg_temp.fp('co5'), acc);
  if public.aw_read_order_summary(so)->'items'->0->>'paymentState' <> 'company_approved' then raise exception 'company approved after review'; end if;
  inv := (public.aw_record_external_invoice(rid, 'invoice', 'EXT-FU-1', today, '230.00', null, null, null, '', gen_random_uuid(), pg_temp.fp('co6'), acc)->>'id')::bigint;
  t_pay := (public.fin_record_bank_transaction('in', current_date, '230.00', 'FU-PAY', 'FU', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t0'), acc)->>'id')::bigint;
  perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t_pay, 'amount', '230.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', inv, 'amount', '230.00')), gen_random_uuid(), pg_temp.fp('al'), acc);
  res := public.aw_record_quantity_correction(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rid), 'quantity', '1')),
    'نقص', gen_random_uuid(), pg_temp.fp('co7'), acc);
  cn := (public.aw_record_external_invoice(rid, 'credit_note', 'EXT-FU-CN', today, '115.00', inv, null, (res->>'correctionId')::bigint, '',
    gen_random_uuid(), pg_temp.fp('co8'), acc)->>'id')::bigint;
  t_rcpt := (public.fin_record_bank_transaction('in', current_date, '100.00', 'FU-RCPT', 'FU', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t1'), acc)->>'id')::bigint;
  t_unk := (public.fin_record_bank_transaction('in', current_date, '40.00', 'FU-UNK', 'FU', 'unknown', company, null, null,
    gen_random_uuid(), pg_temp.fp('t2'), acc)->>'id')::bigint;
  -- A remittance line that names the account is listed too, and is not a usable customer source.
  t_rmt := (public.fin_record_bank_transaction('in', current_date, '7.00', 'FU-RMT-X', 'FU', 'contractor_remittance', company, tm, null,
    gen_random_uuid(), pg_temp.fp('t3'), acc)->>'id')::bigint;

  res := public.fin_read_customer_statement(company, null);
  if jsonb_array_length(res->'credits') <> 5 then raise exception 'credits %', res->'credits'; end if;
  for credit in select v from jsonb_array_elements(res->'credits') v loop
    -- (plpgsql ends an IF condition at its first THEN, so the expected purpose is computed first.)
    expected := case
        when credit->>'kind' = 'credit_note' and (credit->>'id')::bigint = cn then 'credit_note'
        when credit->>'kind' = 'bank_transaction' and (credit->>'id')::bigint in (t_rcpt, t_pay) then 'customer_receipt'
        when credit->>'kind' = 'bank_transaction' and (credit->>'id')::bigint = t_unk then 'unknown'
        when credit->>'kind' = 'bank_transaction' and (credit->>'id')::bigint = t_rmt then 'contractor_remittance' end;
    if expected is null or credit->>'purpose' is distinct from expected then raise exception 'credit purpose %', credit; end if;
  end loop;
  if res->'totals'->>'unallocated' <> '215.00' or res->'totals'->>'unclassified' <> '47.00' then raise exception 'totals %', res->'totals'; end if;
  if res->'totals'->>'invoiced' <> '230.00' or res->'totals'->>'credited' <> '115.00' or res->'totals'->>'outstanding' <> '0.00' then
    raise exception 'other totals unchanged %', res->'totals'; end if;
  -- Using part of the receipt lowers unallocated only.
  perform public.fin_approve_credit_refund('bank_transaction', t_rcpt, '30.00', 'رد جزئي', gen_random_uuid(), pg_temp.fp('t4'), acc);
  res := public.fin_read_customer_statement(company, null);
  if res->'totals'->>'unallocated' <> '185.00' or res->'totals'->>'unclassified' <> '47.00' then raise exception 'totals after refund %', res->'totals'; end if;
  -- Branch filter: no allocated sources and no branch credit notes -> both totals zero, two-decimal strings.
  res := public.fin_read_customer_statement(company, -1);
  if res->'credits' <> '[]'::jsonb or res->'totals'->>'unallocated' <> '0.00' or res->'totals'->>'unclassified' <> '0.00' then raise exception 'branch %', res; end if;
  raise notice 'aw_finance_followup_reads summary and statement: ok';
end;
$$;

-- PR6-11: known file keys returns the subset of the given keys that have a finance_files row; input is bounded.
do $$
declare acc bigint := pg_temp.fx('acc'); k1 text; k2 text; k3 text; res jsonb; many text[];
begin
  k1 := 'finance/bank_proof/' || acc || '/' || gen_random_uuid() || '/' || repeat('1', 64) || '.pdf';
  k2 := 'finance/refund_proof/' || acc || '/' || gen_random_uuid() || '/' || repeat('2', 64) || '.png';
  k3 := 'finance/bank_proof/' || acc || '/' || gen_random_uuid() || '/' || repeat('3', 64) || '.pdf';
  perform public.fin_attach_file('bank_proof', k1, 'a.pdf', 'application/pdf', 10, repeat('1', 64), acc);
  perform public.fin_attach_file('refund_proof', k2, 'b.png', 'image/png', 10, repeat('2', 64), acc);
  res := public.fin_read_known_file_keys(array[k3, k2, null, k1, k1, 'uploads/other.pdf']);
  if res <> jsonb_build_object('keys', (select jsonb_agg(k order by k) from unnest(array[k1, k2]) k)) then raise exception 'known keys %', res; end if;
  if public.fin_read_known_file_keys(array[]::text[]) <> '{"keys": []}'::jsonb then raise exception 'empty input'; end if;
  if public.fin_read_known_file_keys(array[k3]) <> '{"keys": []}'::jsonb then raise exception 'unknown only'; end if;
  select array_agg('finance/x/' || g) into many from generate_series(1, 999) g;
  res := public.fin_read_known_file_keys(many || k1);
  if res <> jsonb_build_object('keys', jsonb_build_array(k1)) then raise exception '1000 keys %', res; end if;
  begin
    perform public.fin_read_known_file_keys(many || array[k1, k2]);
    raise exception '1001 keys accepted';
  exception when sqlstate 'P0001' then if sqlerrm <> 'FIN_PAYLOAD_INVALID' then raise; end if; end;
  begin
    perform public.fin_read_known_file_keys(null);
    raise exception 'null keys accepted';
  exception when sqlstate 'P0001' then if sqlerrm <> 'FIN_PAYLOAD_INVALID' then raise; end if; end;
  begin
    perform public.fin_read_known_file_keys(array[array['a', 'b'], array['c', 'd']]);
    raise exception 'two-dimensional keys accepted';
  exception when sqlstate 'P0001' then if sqlerrm <> 'FIN_PAYLOAD_INVALID' then raise; end if; end;
  -- Read only: no finance_files row was added by the read.
  if (select count(*) from public.finance_files where object_key in (k1, k2, k3)) <> 2 then raise exception 'known keys wrote'; end if;
  raise notice 'aw_finance_followup_reads known file keys: ok';
end;
$$;

do $$ begin raise notice 'aw_finance_followup_reads: ok'; end $$;
rollback;
