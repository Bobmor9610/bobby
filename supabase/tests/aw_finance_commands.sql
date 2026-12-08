-- supabase/tests/aw_finance_commands.sql (header + Task 5 block)
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
do $$
declare v_acc bigint; v_acc2 bigint; v_adm bigint; v_own bigint; v_tmu bigint; v_techu bigint; v_tm bigint; v_tech bigint; v_so bigint; v_pipe bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'chk.acc@local.test', 'x', 'accountant', 'active') returning id into v_acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc2', 'chk.acc2@local.test', 'x', 'accountant', 'active') returning id into v_acc2;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] adm', 'chk.adm@local.test', 'x', 'admin', 'active') returning id into v_adm;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] own', 'chk.own@local.test', 'x', 'admin', 'active') returning id into v_own;
  update public.system_authority_grants set revoked_at = now(), revocation_reason = 'local check isolation only' where revoked_at is null;
  insert into public.system_authority_grants (user_id, authority, grant_reason) values (v_own, 'system_owner', 'local accounting checks');
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'chk.tm@local.test', 'x', 'technician', 'active') returning id into v_tmu;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech', 'chk.tech@local.test', 'x', 'technician', 'active') returning id into v_techu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm', v_tmu, 'manager', '0500000000', 'E2E') returning id into v_tm;
  insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] tech', v_techu, 'member', v_tm, '0500000000', 'E2E') returning id into v_tech;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] customer', '0500000000', 'Riyadh street 1', 'Riyadh', 'scheduled', v_tech, 'split') returning id into v_so;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('chk_pipe', 'أنبوب نحاس', 'Copper pipe', 'متر', 'm', 100.00, 'decimal', 50, v_acc, v_acc) returning id into v_pipe;
  insert into fx values ('acc', v_acc), ('acc2', v_acc2), ('adm', v_adm), ('own', v_own), ('tmu', v_tmu), ('techu', v_techu),
    ('tm', v_tm), ('tech', v_tech), ('so', v_so), ('pipe', v_pipe);
end;
$$;

-- Task 5: helpers
do $$
declare n numeric; v jsonb; caught text; a record;
begin
  if public.aw_parse_money('115.00') <> 115.00 then raise exception 'parse 115.00'; end if;
  for caught in select unnest(array['115', '115.0', '115.001', '-1.00', '01.00', ' 1.00', '1e2']) loop
    begin perform public.aw_parse_money(caught); raise exception 'accepted %', caught;
    exception when others then if sqlerrm not like '%AW_MONEY_FORMAT_INVALID%' then raise; end if; end;
  end loop;
  select * into a from public.aw_line_amounts(10, 10.35, 0, 0.15);
  if (a.line_net, a.line_vat, a.line_gross) <> (103.50, 15.53, 119.03) then raise exception 'line amounts %', a; end if;
  select * into a from public.aw_line_amounts(1, 100.00, 10.00, 0.15);
  if (a.line_net, a.line_vat, a.line_gross) <> (90.00, 13.50, 103.50) then raise exception 'discounted line %', a; end if;
  if public.aw_share(103.50, 3, 10) <> 31.05 then raise exception 'share 31.05'; end if;
  if 103.50 - public.aw_share(103.50, 3, 10) <> 72.45 then raise exception 'remainder 72.45'; end if;
  if public.aw_contractor_for_technician((select id from fx where name = 'tech')) <> (select id from fx where name = 'tm') then
    raise exception 'contractor is the top manager'; end if;
  if not public.aw_actor_is_system_owner((select id from fx where name = 'own')) then raise exception 'owner'; end if;
  if public.aw_actor_is_system_owner((select id from fx where name = 'adm')) then raise exception 'plain admin is not owner'; end if;
  -- Idempotency: replay and reuse.
  v := public.aw_idempotency_begin((select id from fx where name = 'acc'), '11111111-1111-4111-8111-111111111111', 'chk_cmd', repeat('a', 64));
  if v is not null then raise exception 'fresh key must return null'; end if;
  perform public.aw_idempotency_finish((select id from fx where name = 'acc'), '11111111-1111-4111-8111-111111111111', 'chk_cmd', repeat('a', 64), '{"ok":1}');
  v := public.aw_idempotency_begin((select id from fx where name = 'acc'), '11111111-1111-4111-8111-111111111111', 'chk_cmd', repeat('a', 64));
  if v->>'replayed' <> 'true' or (v->>'ok')::int <> 1 then raise exception 'replay %', v; end if;
  begin
    perform public.aw_idempotency_begin((select id from fx where name = 'acc'), '11111111-1111-4111-8111-111111111111', 'chk_cmd', repeat('b', 64));
    raise exception 'expected reuse';
  exception when others then if sqlerrm not like '%AW_IDEMPOTENCY_KEY_REUSED%' then raise; end if; end;
  raise notice 'task5 helpers: ok';
end;
$$;

-- Task 5: events, snapshot, totals (plpgsql bodies are not validated at creation, so exercise them)
do $$
declare v_req bigint; v_acc bigint := (select id from fx where name = 'acc'); v_tech bigint := (select id from fx where name = 'tech');
  v_tm bigint := (select id from fx where name = 'tm'); v_so bigint := (select id from fx where name = 'so');
  v_pipe bigint := (select id from fx where name = 'pipe'); snap jsonb; ev_count int; au_count int; au_before int;
begin
  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id, submitted_by_user_id,
    buyer_kind, execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total)
    values ('AWR-2026-900001', v_so, v_tech, v_tm, v_acc, 'individual', '{}', 'pricing_pending', 1, 0.15, 0, 0, 0) returning id into v_req;
  insert into public.aw_request_lines (request_id, line_no, catalog_item_id, label_ar, unit_ar, pricing_kind, list_unit_price,
    ordered_quantity, vat_rate, line_net, line_vat, line_gross)
    values (v_req, 1, v_pipe, 'أنبوب', 'متر', 'list', 100.00, 2, 0.15, 200.00, 30.00, 230.00);
  perform public.aw_recompute_request_totals(v_req);
  snap := public.aw_request_snapshot(v_req);
  if snap->>'grossTotal' <> '230.00' or snap->>'netTotal' <> '200.00' or (snap->>'version')::int <> 2 then raise exception 'snapshot %', snap; end if;
  if jsonb_array_length(snap->'lines') <> 1 then raise exception 'snapshot lines'; end if;
  select count(*) into au_before from public.audit_logs;
  perform public.aw_append_event(v_req, 'check_event', 'pricing_pending', 'pricing_pending', v_acc, 'accountant', 'n', 'wr-1', '{}');
  perform public.aw_append_event(v_req, 'check_event2', 'pricing_pending', 'pricing_pending', v_acc, 'accountant', 'n', 'wr-2', '{}');
  select count(*) into ev_count from public.aw_request_events where request_id = v_req;
  select count(*) into au_count from public.audit_logs;
  if ev_count <> 2 or au_count - au_before <> 2 then raise exception 'event/audit pairing % %', ev_count, au_count - au_before; end if;
  perform public.fin_append_event('receipt', 1, v_req, 'check_fin', v_acc, 'accountant', '{}', 'wr-3');
  if (select count(*) from public.finance_events where request_id = v_req) <> 1 or (select count(*) from public.audit_logs) - au_before <> 3 then
    raise exception 'finance event/audit pairing'; end if;
  if public.aw_custody_balance(v_req) <> 0 then raise exception 'custody'; end if;
  if public.aw_invoice_due(-1) is not null or public.fin_source_available('bank_transaction', -1) is not null then raise exception 'null sources'; end if;
  raise notice 'task5 events: ok';
end;
$$;

-- Task 5 hardening
do $$
declare c text; k text; acc bigint := (select id from fx where name = 'acc');
begin
  begin perform public.aw_audit('e', 't', 1, 'l', 'act', -1, 'r', null, null, null); raise exception 'accepted';
  exception when others then if sqlerrm not like '%AW_ACTOR_NOT_FOUND%' then raise; end if; end;
  for c, k in select * from (values ('Bad-Cmd', repeat('a', 64)), ('ab', repeat('a', 64)), (null, repeat('a', 64)), ('chk_cmd', null), ('chk_cmd', 'zz')) v(c, k) loop
    begin perform public.aw_idempotency_begin(acc, '22222222-2222-4222-8222-222222222222', c, k); raise exception 'accepted %', c;
    exception when others then if sqlerrm not like '%AW_IDEMPOTENCY_INVALID%' then raise; end if; end;
  end loop;
  begin perform public.aw_idempotency_begin(null, '22222222-2222-4222-8222-222222222222', 'chk_cmd', repeat('a', 64)); raise exception 'accepted null actor';
  exception when others then if sqlerrm not like '%AW_IDEMPOTENCY_INVALID%' then raise; end if; end;
  begin perform public.aw_idempotency_begin(acc, null, 'chk_cmd', repeat('a', 64)); raise exception 'accepted null key';
  exception when others then if sqlerrm not like '%AW_IDEMPOTENCY_INVALID%' then raise; end if; end;
  begin perform public.aw_line_amounts(null, 1, 0, 0.15); raise exception 'accepted null qty';
  exception when others then if sqlerrm not like '%AW_MONEY_INVALID%' then raise; end if; end;
  begin perform public.aw_line_amounts(1, 1, null, 0.15); raise exception 'accepted null discount';
  exception when others then if sqlerrm not like '%AW_MONEY_INVALID%' then raise; end if; end;
  begin perform public.aw_line_amounts(1, 10, -1, 0.15); raise exception 'accepted negative discount';
  exception when others then if sqlerrm not like '%AW_MONEY_INVALID%' then raise; end if; end;
  begin perform public.aw_recompute_request_totals(-1); raise exception 'accepted missing request';
  exception when others then if sqlerrm not like '%AW_REQUEST_NOT_FOUND%' then raise; end if; end;
  raise notice 'task5 hardening: ok';
end;
$$;
-- Task 6: company profile, settings, customer accounts, branches, proof files
do $$
declare acc bigint := (select id from fx where name = 'acc'); own bigint := (select id from fx where name = 'own');
  adm bigint := (select id from fx where name = 'adm'); techu bigint := (select id from fx where name = 'techu');
  res jsonb; res2 jsonb; company bigint; branch bigint; k uuid; au int; ev int; cev int;
  oid_key text := 'finance/refund_proof/1/' || gen_random_uuid()::text || '/' || repeat('a', 64) || '.pdf';
begin
  if public.fin_read_supplier_profile() <> '{"configured": false}'::jsonb then raise exception 'profile must not be seeded'; end if;
  begin
    perform public.fin_save_supplier_profile('{"legalNameAr":"x"}', gen_random_uuid(), repeat('c', 64), adm);
    raise exception 'plain admin saved the company profile';
  exception when others then if sqlerrm not like '%FIN_OWNER_REQUIRED%' then raise; end if; end;
  begin
    perform public.fin_save_supplier_profile('{"legalNameAr":"x"}', gen_random_uuid(), repeat('c', 64), acc);
    raise exception 'accountant saved the company profile';
  exception when others then if sqlerrm not like '%FIN_OWNER_REQUIRED%' then raise; end if; end;
  select count(*) into au from public.audit_logs; select count(*) into ev from public.finance_events;
  k := gen_random_uuid();
  res := public.fin_save_supplier_profile(jsonb_build_object(
    'legalNameAr', 'شركة التركيب المحترف السريع', 'legalNameEn', 'Altarkib Almuharif Alsarie Company',
    'brandNameAr', 'تركيب برو', 'vatNumber', '313011062100003', 'crNumber', '7050108765',
    'addressLine', 'حي الغدير، اللؤلؤ', 'city', 'سيهات/القطيف', 'postalCode', '32451',
    'phone', '+966506112224', 'email', 'customer.service@trkeebpro.com'), k, repeat('d', 64), own);
  if (res->>'version')::int <> 1 then raise exception 'first profile version %', res; end if;
  if (select count(*) from public.audit_logs) - au <> 1 or (select count(*) from public.finance_events) - ev <> 1 then
    raise exception 'profile must write one event and one audit row'; end if;
  res2 := public.fin_save_supplier_profile('{}', k, repeat('d', 64), own);
  if res2->>'replayed' <> 'true' or (select count(*) from public.finance_supplier_profiles) <> 1 then raise exception 'profile replay'; end if;
  begin
    perform public.fin_save_supplier_profile('{"legalNameAr":"x","bogus":"y"}', gen_random_uuid(), repeat('c', 64), own);
    raise exception 'unknown key accepted';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  begin
    perform public.fin_save_supplier_profile('{"legalNameAr":"شركة","legalNameEn":"Co","vatNumber":"123","crNumber":"7050108765","addressLine":"abc","city":"Riyadh"}',
      gen_random_uuid(), repeat('c', 64), own);
    raise exception 'bad VAT accepted';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  res := public.fin_save_supplier_profile(jsonb_build_object('legalNameAr', 'شركة التركيب', 'legalNameEn', 'Co 2',
    'vatNumber', '313011062100003', 'crNumber', '7050108765', 'addressLine', 'abc', 'city', 'Riyadh'), gen_random_uuid(), repeat('d', 64), own);
  if (res->>'version')::int <> 2 or public.fin_read_supplier_profile()->>'legalNameEn' <> 'Co 2' then raise exception 'second version %', res; end if;

  -- settings
  begin
    perform public.fin_save_settings(1, '100.00', 30, gen_random_uuid(), repeat('c', 64), adm);
    raise exception 'plain admin saved settings';
  exception when others then if sqlerrm not like '%FIN_OWNER_REQUIRED%' then raise; end if; end;
  begin
    perform public.fin_save_settings(2, '100.00', 30, gen_random_uuid(), repeat('c', 64), own);
    raise exception 'stale settings version accepted';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin
    perform public.fin_save_settings(null, '100.00', 30, gen_random_uuid(), repeat('c', 64), own);
    raise exception 'null expected version accepted';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin
    perform public.fin_save_settings(1, '100.00', 0, gen_random_uuid(), repeat('c', 64), own);
    raise exception 'zero late minutes accepted';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  res := public.fin_save_settings(1, '2500.00', 45, gen_random_uuid(), repeat('c', 64), own);
  if (res->>'version')::int <> 2 or public.fin_read_settings()->>'payoutOwnerThreshold' <> '2500.00'
     or (public.fin_read_settings()->>'lateCollectionMinutes')::int <> 45 then raise exception 'settings %', res; end if;

  -- customer accounts
  begin
    perform public.fin_save_customer_account(null, null, '{"kind":"individual","legalName":"x"}', gen_random_uuid(), repeat('e', 64), adm);
    raise exception 'non accountant saved an account';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  select count(*) into au from public.audit_logs; select count(*) into cev from public.customer_account_events;
  k := gen_random_uuid();
  res := public.fin_save_customer_account(null, null, jsonb_build_object(
    'kind', 'company', 'legalName', '[CHECK] Company A', 'vatStatus', 'registered', 'vatNumber', '300000000000003',
    'crNumber', '1010101010', 'address', jsonb_build_object('city', 'Riyadh', 'line', 'King Fahd Rd'),
    'invoiceChannel', 'email', 'invoiceRecipient', 'ap@example.test', 'paymentTermsDays', 30), k, repeat('e', 64), acc);
  company := (res->>'id')::bigint;
  insert into fx values ('company', company);
  if (select count(*) from public.audit_logs) - au <> 1 or (select count(*) from public.customer_account_events) - cev <> 1 then
    raise exception 'account must write one event and one audit row'; end if;
  res2 := public.fin_save_customer_account(null, null, '{}', k, repeat('e', 64), acc);
  if res2->>'replayed' <> 'true' or (res2->>'id')::bigint <> company then raise exception 'account replay'; end if;
  begin
    perform public.fin_save_customer_account(null, null, jsonb_build_object(
      'kind', 'company', 'legalName', '[CHECK] Company A dup', 'vatStatus', 'registered', 'vatNumber', '300000000000003',
      'crNumber', '1010101010', 'address', jsonb_build_object('city', 'Riyadh')), gen_random_uuid(), repeat('f', 64), acc);
    raise exception 'duplicate entity accepted';
  exception when others then if sqlerrm not like '%FIN_CUSTOMER_ACCOUNT_EXISTS%' then raise; end if; end;
  -- VAT number without a CR is also one entity (nulls not distinct)
  perform public.fin_save_customer_account(null, null, jsonb_build_object('kind', 'individual', 'legalName', '[CHECK] Person',
    'vatStatus', 'registered', 'vatNumber', '300000000000013'), gen_random_uuid(), repeat('1', 64), acc);
  begin
    perform public.fin_save_customer_account(null, null, jsonb_build_object('kind', 'individual', 'legalName', '[CHECK] Person 2',
      'vatStatus', 'registered', 'vatNumber', '300000000000013'), gen_random_uuid(), repeat('2', 64), acc);
    raise exception 'duplicate VAT without CR accepted';
  exception when others then if sqlerrm not like '%FIN_CUSTOMER_ACCOUNT_EXISTS%' then raise; end if; end;
  begin
    perform public.fin_save_customer_account(null, null, '{"kind":"individual","legalName":"x","unknown":1}', gen_random_uuid(), repeat('3', 64), acc);
    raise exception 'unknown key accepted';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  begin
    perform public.fin_save_customer_account(null, null, '{"legalName":"No kind"}', gen_random_uuid(), repeat('4', 64), acc);
    raise exception 'missing kind accepted';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  begin
    perform public.fin_save_customer_account(company, 1, '{"kind":"individual"}', gen_random_uuid(), repeat('5', 64), acc);
    raise exception 'kind change accepted';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  begin
    perform public.fin_save_customer_account(company, 9, '{"phone":"1"}', gen_random_uuid(), repeat('6', 64), acc);
    raise exception 'stale account version accepted';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  res := public.fin_save_customer_account(company, 1, '{"phone":"0500000001","paymentTermsDays":45}', gen_random_uuid(), repeat('7', 64), acc);
  if (res->>'version')::int <> 2 or res->>'phone' <> '0500000001' or (res->>'paymentTermsDays')::int <> 45
     or res->>'legalName' <> '[CHECK] Company A' then raise exception 'account update %', res; end if;
  if (select count(*) from public.customer_account_events where customer_account_id = company and action = 'updated' and before_state is not null) <> 1 then
    raise exception 'update event'; end if;

  -- branches
  res := public.fin_save_customer_branch(company, null, 'Branch Riyadh', '{"city":"Riyadh"}', 'active', gen_random_uuid(), repeat('0', 64), acc);
  branch := (res->>'id')::bigint;
  insert into fx values ('branch', branch);
  if (res->>'version')::int <> 1 then raise exception 'branch version %', res; end if;
  begin
    perform public.fin_save_customer_branch(company, null, 'Branch Riyadh', '{}', 'active', gen_random_uuid(), repeat('8', 64), acc);
    raise exception 'duplicate branch accepted';
  exception when others then if sqlerrm not like '%FIN_BRANCH_DUPLICATE%' then raise; end if; end;
  select count(*) into au from public.audit_logs; select count(*) into cev from public.customer_account_events;
  res := public.fin_save_customer_branch(company, branch, 'Branch Riyadh 2', '{"city":"Jeddah"}', 'inactive', gen_random_uuid(), repeat('9', 64), acc);
  if (res->>'version')::int <> 2 or res->>'status' <> 'inactive' or res->>'name' <> 'Branch Riyadh 2' then raise exception 'branch update %', res; end if;
  if (select count(*) from public.audit_logs) - au <> 1 or (select count(*) from public.customer_account_events) - cev <> 1 then
    raise exception 'branch must write one event and one audit row'; end if;
  begin
    perform public.fin_save_customer_branch(company, -1, 'x', '{}', 'active', gen_random_uuid(), repeat('a', 64), acc);
    raise exception 'missing branch accepted';
  exception when others then if sqlerrm not like '%FIN_BRANCH_NOT_FOUND%' then raise; end if; end;

  -- proof files
  select count(*) into au from public.audit_logs; select count(*) into ev from public.finance_events;
  res := public.fin_attach_file('refund_proof', oid_key, 'proof.pdf', 'application/pdf', 1000, repeat('a', 64), techu);
  if res->>'replayed' <> 'false' then raise exception 'file attach %', res; end if;
  if (select count(*) from public.audit_logs) - au <> 1 or (select count(*) from public.finance_events) - ev <> 1 then
    raise exception 'file must write one event and one audit row'; end if;
  res2 := public.fin_attach_file('refund_proof', oid_key, 'proof.pdf', 'application/pdf', 1000, repeat('a', 64), techu);
  if res2->>'replayed' <> 'true' or res2->>'id' <> res->>'id' or (select count(*) from public.finance_events) - ev <> 1 then raise exception 'file replay'; end if;
  begin
    perform public.fin_attach_file('refund_proof', oid_key, 'proof.pdf', 'application/pdf', 1000, repeat('a', 64), acc);
    raise exception 'other uploader accepted for same key';
  exception when others then if sqlerrm not like '%FIN_FILE_EXISTS%' then raise; end if; end;
  begin
    perform public.fin_attach_file('bank_proof', 'finance/bank_proof/1/' || gen_random_uuid()::text || '/' || repeat('a', 64) || '.pdf',
      'p.pdf', 'application/pdf', 1000, repeat('a', 64), techu);
    raise exception 'technician attached a bank proof';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin
    perform public.fin_attach_file('bank_proof', 'bad key', 'p.pdf', 'application/pdf', 1000, repeat('a', 64), acc);
    raise exception 'bad object key accepted';
  exception when others then if sqlerrm not like '%FIN_FILE_INVALID%' then raise; end if; end;
  perform public.fin_attach_file('bank_proof', 'finance/bank_proof/1/' || gen_random_uuid()::text || '/' || repeat('a', 64) || '.pdf',
    'p.pdf', 'application/pdf', 1000, repeat('a', 64), acc);

  -- hardening facts: security invoker, empty search_path, service_role only
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
      and p.proname in ('fin_text', 'fin_save_supplier_profile', 'fin_read_supplier_profile', 'fin_save_settings', 'fin_read_settings',
        'fin_customer_account_json', 'fin_save_customer_account', 'fin_save_customer_branch', 'fin_attach_file')
      and (p.prosecdef or not coalesce(p.proconfig, '{}') @> array['search_path=""']
        or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
        or not has_function_privilege('service_role', p.oid, 'execute'))) then
    raise exception 'task6 function hardening';
  end if;
  raise notice 'task6 parties: ok';
end;
$$;
-- Task 6 fixes
do $$
declare acc bigint := (select id from fx where name = 'acc'); techu bigint := (select id from fx where name = 'techu');
  company bigint := (select id from fx where name = 'company'); person bigint; u text := gen_random_uuid()::text; h text := repeat('a', 64);
  cases text[][] := array[
    array['refund_proof', 'finance/bank_proof/1/' || u || '/' || h || '.pdf', 'p.pdf', 'application/pdf', h],
    array['refund_proof', 'finance/refund_proof/1/' || u || '/' || h || '.pdf', 'p.pdf', 'image/png', h],
    array['refund_proof', 'finance/refund_proof/1/' || u || '/' || h || '.pdf', 'p.pdf', 'application/pdf', repeat('b', 64)],
    array['refund_proof', 'finance/refund_proof/1/' || u || '/' || h || '.pdf', '   ', 'application/pdf', h]];
  i int;
begin
  for i in 1 .. 4 loop
    begin
      perform public.fin_attach_file(cases[i][1], cases[i][2], cases[i][3], cases[i][4], 1000, cases[i][5], techu);
      raise exception 'file case % accepted', i;
    exception when others then if sqlerrm not like '%FIN_FILE_INVALID%' then raise; end if; end;
  end loop;
  perform public.fin_attach_file('refund_proof', 'finance/refund_proof/1/' || u || '/' || h || '.jpg', 'p.jpg', 'image/jpeg', 1000, h, techu);
  begin
    perform public.fin_save_customer_account(company, 2, '{"legalName":"  "}', gen_random_uuid(), repeat('7', 64), acc);
    raise exception 'empty legalName accepted';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  begin
    perform public.fin_save_customer_account(company, 2, '{"address":null}', gen_random_uuid(), repeat('7', 64), acc);
    raise exception 'null address accepted';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  person := (public.fin_save_customer_account(null, null, '{"kind":"individual","legalName":"[CHECK] Solo"}', gen_random_uuid(), repeat('8', 64), acc)->>'id')::bigint;
  begin
    perform public.fin_save_customer_branch(person, null, 'B', '{}', 'active', gen_random_uuid(), repeat('9', 64), acc);
    raise exception 'branch on individual accepted';
  exception when others then if sqlerrm not like '%FIN_BRANCH_COMPANY_ONLY%' then raise; end if; end;
  raise notice 'task6 fixes: ok';
end;
$$;

-- Task 7: submit, pricing decision, customer confirmation
create function pg_temp.fx_order() returns bigint language sql as $f$
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
  values ('[CHECK] customer', '0500000001', 'Riyadh street 2', 'Riyadh', 'scheduled', (select id from fx where name = 'tech'), 'split')
  returning id;
$f$;
create function pg_temp.fp(p text) returns text language sql as $f$ select encode(sha256(convert_to(p, 'UTF8')), 'hex'); $f$;

do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  pipe bigint := (select id from fx where name = 'pipe'); res jsonb; again jsonb; rid bigint; lid bigint; k uuid := gen_random_uuid();
  ev_before int; au_before int; v_before int; inc jsonb;
begin
  -- R1-1: list item 100.00, 15%, no discount -> 115.00 collectable at once.
  select count(*) into ev_before from public.aw_request_events;
  select count(*) into au_before from public.audit_logs;
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), null, k, pg_temp.fp('r1-1'), techu);
  if res->>'status' <> 'awaiting_payment' or res->>'grossTotal' <> '115.00' or res->>'nextAction' <> 'collect_full' then
    raise exception 'R1-1 %', res; end if;
  if (select count(*) from public.aw_request_events) <> ev_before + 1 or (select count(*) from public.audit_logs) <> au_before + 1 then
    raise exception 'submit must write one event and one audit row'; end if;
  if res->>'requestNumber' <> 'AWR-' || to_char(now() at time zone 'Asia/Riyadh', 'YYYY') || '-' || lpad(split_part(res->>'requestNumber', '-', 3), 6, '0') then
    raise exception 'request number year %', res->>'requestNumber'; end if;
  again := public.aw_submit_request(null, 'individual', '[]', null, k, pg_temp.fp('r1-1'), techu);
  if again->>'replayed' <> 'true' or again->>'id' <> res->>'id' then raise exception 'replay %', again; end if;
  insert into fx values ('req_full', (res->>'id')::bigint);

  -- Price key from the technician is refused.
  begin
    perform public.aw_submit_request(pg_temp.fx_order(), 'individual',
      jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1', 'unitPrice', '50.00')), null, gen_random_uuid(), pg_temp.fp('x'), techu);
    raise exception 'price accepted from technician';
  exception when others then if sqlerrm not like '%AW_LINE_INVALID%' then raise; end if; end;

  -- A non-technician cannot submit.
  begin
    perform public.aw_submit_request(pg_temp.fx_order(), 'individual',
      jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), null, gen_random_uuid(), pg_temp.fp('y'), acc);
    raise exception 'accountant submitted';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;

  -- Discount 10.00 requested -> pricing_pending; approve -> 90.00 + 13.50 = 103.50.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1', 'discountRequested', '10.00', 'discountReason', 'عميل دائم')),
    null, gen_random_uuid(), pg_temp.fp('disc'), techu);
  if res->>'status' <> 'pricing_pending' or res->>'nextAction' <> 'await_decision' then raise exception 'discount pending %', res; end if;
  rid := (res->>'id')::bigint; lid := (res->'lines'->0->>'id')::bigint;
  -- Technician cannot decide pricing.
  begin
    perform public.aw_decide_pricing(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId', lid, 'discount', 'approve')),
      '', gen_random_uuid(), pg_temp.fp('dec0'), techu);
    raise exception 'technician decided';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  -- Stale version is a conflict.
  begin
    perform public.aw_decide_pricing(rid, (res->>'version')::int + 5, jsonb_build_array(jsonb_build_object('lineId', lid, 'discount', 'approve')),
      '', gen_random_uuid(), pg_temp.fp('dec1'), acc);
    raise exception 'stale version accepted';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  v_before := (res->>'version')::int;
  res := public.aw_decide_pricing(rid, v_before, jsonb_build_array(jsonb_build_object('lineId', lid, 'discount', 'approve')),
    'موافقة', gen_random_uuid(), pg_temp.fp('dec'), acc);
  if res->>'status' <> 'awaiting_payment' or res->>'grossTotal' <> '103.50' or res->>'nextAction' <> 'collect_after_decision' then
    raise exception 'discount approved %', res; end if;
  if (res->>'version')::int <> v_before + 1 then raise exception 'decide must bump the version exactly once: % -> %', v_before, res->>'version'; end if;
  if res->>'priceLockedAt' is not null then raise exception 'price must not lock at decision'; end if;
  insert into fx values ('req_disc', rid);

  -- Rejected discount keeps 115.00.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1', 'discountRequested', '10.00', 'discountReason', 'x')),
    null, gen_random_uuid(), pg_temp.fp('rej'), techu);
  res := public.aw_decide_pricing((res->>'id')::bigint, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'discount', 'reject')), '', gen_random_uuid(), pg_temp.fp('rej2'), acc);
  if res->>'grossTotal' <> '115.00' then raise exception 'rejected discount %', res; end if;

  -- Custom line: accountant prices, technician confirms customer acceptance.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('labelAr', 'فك مكيف قديم', 'unitAr', 'قطعة', 'quantity', '2')), null, gen_random_uuid(), pg_temp.fp('cus'), techu);
  rid := (res->>'id')::bigint;
  res := public.aw_decide_pricing(rid, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'customUnitPrice', '50.00')), '', gen_random_uuid(), pg_temp.fp('cus2'), acc);
  if res->>'status' <> 'awaiting_customer_confirmation' or res->>'grossTotal' <> '115.00' or res->>'nextAction' <> 'confirm_customer_price' then
    raise exception 'custom priced %', res; end if;
  v_before := (res->>'version')::int;
  res := public.aw_confirm_customer_price(rid, v_before, gen_random_uuid(), pg_temp.fp('cus3'), techu);
  if res->>'status' <> 'awaiting_payment' or (res->>'version')::int <> v_before + 1 then raise exception 'customer confirmed %', res; end if;
  if not exists (select 1 from public.aw_requests where id = rid and customer_confirmed_at is not null) then raise exception 'confirmed_at'; end if;

  -- Increase on an unpaid parent is refused.
  begin
    perform public.aw_submit_request((select service_order_id from public.aw_requests where id = (select id from fx where name = 'req_full')), 'individual',
      jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), (select id from fx where name = 'req_full'),
      gen_random_uuid(), pg_temp.fp('inc'), techu);
    raise exception 'increase on unpaid parent';
  exception when others then if sqlerrm not like '%AW_PARENT_NOT_PAID%' then raise; end if; end;

  -- Increase on a paid (price-locked) parent works and leaves the parent untouched.
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1
    where id = (select id from fx where name = 'req_full');
  select version into v_before from public.aw_requests where id = (select id from fx where name = 'req_full');
  inc := public.aw_submit_request((select service_order_id from public.aw_requests where id = (select id from fx where name = 'req_full')), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '2')), (select id from fx where name = 'req_full'),
    gen_random_uuid(), pg_temp.fp('inc2'), techu);
  if inc->>'status' <> 'awaiting_payment' or inc->>'grossTotal' <> '230.00' then raise exception 'increase %', inc; end if;
  if (select version from public.aw_requests where id = (select id from fx where name = 'req_full')) <> v_before then
    raise exception 'increase must not touch the parent'; end if;
  if (select parent_request_id from public.aw_requests where id = (inc->>'id')::bigint) <> (select id from fx where name = 'req_full') then
    raise exception 'increase parent link'; end if;

  -- Unresolved contractor (a manager cycle) is a PT409, not a NOT NULL violation.
  declare ta bigint; tb bigint; ua bigint; ub bigint; cyc boolean := true;
  begin
    insert into public.users (name, email, password_hash, role, status) values ('[CHECK] cyc a', 'chk.cyca@local.test', 'x', 'technician', 'active') returning id into ua;
    insert into public.users (name, email, password_hash, role, status) values ('[CHECK] cyc b', 'chk.cycb@local.test', 'x', 'technician', 'active') returning id into ub;
    insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] cyc a', ua, 'manager', '0500000000', 'E2E') returning id into ta;
    insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] cyc b', ub, 'member', ta, '0500000000', 'E2E') returning id into tb;
    begin update public.technicians set manager_technician_id = tb where id = ta; exception when others then cyc := false; end;
    if cyc then
      insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
        values ('[CHECK] cyc', '0500000002', 'Riyadh street 3', 'Riyadh', 'scheduled', tb, 'split') returning id into rid;
      begin
        perform public.aw_submit_request(rid, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
          null, gen_random_uuid(), pg_temp.fp('cyc'), ub);
        raise exception 'unresolved contractor accepted';
      exception when others then if sqlerrm not like '%AW_CONTRACTOR_UNRESOLVED%' then raise; end if; end;
    end if;
    raise notice 'contractor cycle test ran: %', cyc;
  end;
  raise notice 'task7 pricing: ok';
end;
$$;
-- Task 7 fix round 1
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  pipe bigint := (select id from fx where name = 'pipe'); root bigint := (select id from fx where name = 'req_full'); so bigint;
  inc jsonb; inc2 jsonb; res jsonb; rid bigint; lid bigint; caught boolean;
begin
  select service_order_id into so from public.aw_requests where id = root;
  -- 1. null expected version
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('labelAr', 'x', 'unitAr', 'u', 'quantity', '1')), null, gen_random_uuid(), pg_temp.fp('f1'), techu);
  rid := (res->>'id')::bigint; lid := (res->'lines'->0->>'id')::bigint;
  begin perform public.aw_decide_pricing(rid, null, '[]', '', gen_random_uuid(), pg_temp.fp('f1a'), acc); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_confirm_customer_price(rid, null, gen_random_uuid(), pg_temp.fp('f1b'), techu); raise exception 'null version confirm';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  -- 5. unknown decide key; 3. overflow price
  begin perform public.aw_decide_pricing(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId', lid, 'customUnitPrice', '5.00', 'x', 1)),
      '', gen_random_uuid(), pg_temp.fp('f5'), acc); raise exception 'extra key';
  exception when others then if sqlerrm not like '%AW_LINE_INVALID%' then raise; end if; end;
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('labelAr', 'x', 'unitAr', 'u', 'quantity', '9999.99')), null, gen_random_uuid(), pg_temp.fp('f3'), techu);
  begin perform public.aw_decide_pricing((res->>'id')::bigint, (res->>'version')::int,
      jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'customUnitPrice', '10000000.00')), '', gen_random_uuid(), pg_temp.fp('f3a'), acc);
    raise exception 'overflow accepted';
  exception when others then if sqlerrm not like '%AW_MONEY_FORMAT_INVALID%' then raise; end if; end;
  begin perform public.aw_submit_request(pg_temp.fx_order(), 'individual',
      jsonb_build_array(jsonb_build_object('labelAr', 'x', 'unitAr', 'u', 'quantity', '10000')), null, gen_random_uuid(), pg_temp.fp('f3b'), techu);
    raise exception 'qty accepted';
  exception when others then if sqlerrm not like '%AW_QUANTITY_INVALID%' then raise; end if; end;
  -- 4. bad catalogItemId
  begin perform public.aw_submit_request(pg_temp.fx_order(), 'individual',
      jsonb_build_array(jsonb_build_object('catalogItemId', 'abc', 'quantity', '1')), null, gen_random_uuid(), pg_temp.fp('f4'), techu);
    raise exception 'bad id accepted';
  exception when others then if sqlerrm not like '%AW_LINE_INVALID%' then raise; end if; end;
  -- 2. increase of an increase links to the root; cancellation requested on the root refuses.
  inc := public.aw_submit_request(so, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), root,
    gen_random_uuid(), pg_temp.fp('f2a'), techu);
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = (inc->>'id')::bigint;
  inc2 := public.aw_submit_request(so, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), (inc->>'id')::bigint,
    gen_random_uuid(), pg_temp.fp('f2b'), techu);
  if (select parent_request_id from public.aw_requests where id = (inc2->>'id')::bigint) <> root then raise exception 'increase must link to the root'; end if;
  update public.aw_requests set cancellation_requested_at = now(), cancellation_request_reason = 'x', version = version + 1 where id = root;
  begin perform public.aw_submit_request(so, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), root,
      gen_random_uuid(), pg_temp.fp('f2c'), techu);
    raise exception 'increase after cancellation request';
  exception when others then if sqlerrm not like '%AW_PARENT_NOT_PAID%' then raise; end if; end;
  raise notice 'task7 fixes: ok';
end;
$$;
-- Task 8: company buyer, company approval, cancellation request
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  pipe bigint := (select id from fx where name = 'pipe'); company bigint := (select id from fx where name = 'company');
  branch bigint := (select id from fx where name = 'branch');
  res jsonb; rid bigint; v int; ev int; au int; k uuid := gen_random_uuid(); r2 jsonb;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'company',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '10', 'discountRequested', '100.00', 'discountReason', 'عقد سنوي')),
    null, gen_random_uuid(), pg_temp.fp('co1'), techu);
  rid := (res->>'id')::bigint;
  res := public.aw_decide_pricing(rid, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'discount', 'approve')), '', gen_random_uuid(), pg_temp.fp('co2'), acc);
  if res->>'status' <> 'awaiting_company_approval' or res->>'grossTotal' <> '1035.00' then raise exception 'company priced %', res; end if;
  v := (res->>'version')::int;
  begin
    perform public.aw_record_company_approval(rid, v, 'م. خالد', '1035.00', 'PO-77', null, gen_random_uuid(), pg_temp.fp('co3'), acc);
    raise exception 'approval without buyer';
  exception when others then if sqlerrm not like '%AW_BUYER_REQUIRED%' then raise; end if; end;
  -- roles, null/stale version, bad ids
  begin perform public.aw_assign_buyer(rid, v, company, branch, gen_random_uuid(), pg_temp.fp('co4a'), techu); raise exception 'technician assigned buyer';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.aw_assign_buyer(rid, null, company, branch, gen_random_uuid(), pg_temp.fp('co4b'), acc); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_assign_buyer(rid, v + 5, company, branch, gen_random_uuid(), pg_temp.fp('co4c'), acc); raise exception 'stale version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_assign_buyer(rid, v, 987654321, null, gen_random_uuid(), pg_temp.fp('co4d'), acc); raise exception 'unknown account';
  exception when others then if sqlerrm not like '%FIN_ACCOUNT_NOT_FOUND%' then raise; end if; end;
  begin perform public.aw_assign_buyer(rid, v, company, 987654321, gen_random_uuid(), pg_temp.fp('co4e'), acc); raise exception 'unknown branch';
  exception when others then if sqlerrm not like '%FIN_BRANCH_NOT_FOUND%' then raise; end if; end;
  begin perform public.aw_assign_buyer(rid, v, null, null, gen_random_uuid(), pg_temp.fp('co4f'), acc); raise exception 'null account';
  exception when others then if sqlerrm not like '%FIN_ACCOUNT_NOT_FOUND%' then raise; end if; end;
  begin perform public.aw_assign_buyer(rid, v, company, branch, gen_random_uuid(), pg_temp.fp('co4g'), acc); raise exception 'inactive branch';
  exception when others then if sqlerrm not like '%FIN_BRANCH_NOT_FOUND%' then raise; end if; end;
  perform public.fin_save_customer_branch(company, branch, 'Branch Riyadh 2', '{"city":"Jeddah"}', 'active', gen_random_uuid(), pg_temp.fp('co4h'), acc);
  select count(*) into ev from public.aw_request_events where request_id = rid;
  select count(*) into au from public.audit_logs;
  res := public.aw_assign_buyer(rid, v, company, branch, k, pg_temp.fp('co4'), acc);
  if (res->>'version')::int <> v + 1 or (res->>'customerAccountId')::bigint <> company or (res->>'branchId')::bigint <> branch
     or res->>'status' <> 'awaiting_company_approval' or res->>'priceLockedAt' is not null then raise exception 'buyer assigned %', res; end if;
  if (select count(*) from public.aw_request_events where request_id = rid) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1 then
    raise exception 'assign_buyer must write one event and one audit row'; end if;
  r2 := public.aw_assign_buyer(rid, v, company, branch, k, pg_temp.fp('co4'), acc);
  if r2->>'replayed' <> 'true' or (r2->>'version')::int <> v + 1 then raise exception 'assign replay %', r2; end if;
  v := (res->>'version')::int;
  -- approval validations
  begin perform public.aw_record_company_approval(rid, v, 'م. خالد', '1000.00', 'PO-77', null, gen_random_uuid(), pg_temp.fp('co5'), acc);
    raise exception 'approval below due';
  exception when others then if sqlerrm not like '%AW_APPROVAL_BELOW_DUE%' then raise; end if; end;
  begin perform public.aw_record_company_approval(rid, null, 'م. خالد', '1035.00', 'PO-77', null, gen_random_uuid(), pg_temp.fp('co5a'), acc);
    raise exception 'null version approval';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_record_company_approval(rid, v, null, '1035.00', 'PO-77', null, gen_random_uuid(), pg_temp.fp('co5b'), acc);
    raise exception 'null representative';
  exception when others then if sqlerrm not like '%AW_PAYLOAD_INVALID%' then raise; end if; end;
  begin perform public.aw_record_company_approval(rid, v, 'م. خالد', '1035.00', repeat('x', 201), null, gen_random_uuid(), pg_temp.fp('co5c'), acc);
    raise exception 'long reference';
  exception when others then if sqlerrm not like '%AW_PAYLOAD_INVALID%' then raise; end if; end;
  begin perform public.aw_record_company_approval(rid, v, 'م. خالد', '1035.00', 'PO-77', 987654321, gen_random_uuid(), pg_temp.fp('co5d'), acc);
    raise exception 'unknown evidence file';
  exception when others then if sqlerrm not like '%FIN_FILE_INVALID%' then raise; end if; end;
  begin perform public.aw_record_company_approval(rid, v, 'م. خالد', '1035', 'PO-77', null, gen_random_uuid(), pg_temp.fp('co5e'), acc);
    raise exception 'bad money';
  exception when others then if sqlerrm not like '%AW_MONEY_FORMAT_INVALID%' then raise; end if; end;
  begin perform public.aw_record_company_approval(rid, v, 'م. خالد', '1035.00', 'PO-77', null, gen_random_uuid(), pg_temp.fp('co5f'), techu);
    raise exception 'technician approved';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  select count(*) into ev from public.aw_request_events where request_id = rid;
  select count(*) into au from public.audit_logs;
  res := public.aw_record_company_approval(rid, v, 'م. خالد', '1035.00', 'PO-77', null, gen_random_uuid(), pg_temp.fp('co6'), acc);
  if res->>'status' <> 'ready_to_execute' or res->>'priceLockedAt' is null or res->>'nextAction' <> 'report_execution'
     or (res->>'version')::int <> v + 1 then raise exception 'company approved %', res; end if;
  if (select count(*) from public.aw_request_events where request_id = rid) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1 then
    raise exception 'approval must write one event and one audit row'; end if;
  -- buyer is frozen once the price is locked
  begin perform public.aw_assign_buyer(rid, (res->>'version')::int, company, null, gen_random_uuid(), pg_temp.fp('co7'), acc);
    raise exception 'buyer changed after lock';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  begin perform public.aw_record_company_approval(rid, (res->>'version')::int, 'م. خالد', '1035.00', 'PO-78', null, gen_random_uuid(), pg_temp.fp('co8'), acc);
    raise exception 'second approval';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  insert into fx values ('req_company', rid);

  -- Technician cancels before payment: immediate, no money.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('cb1'), techu);
  rid := (res->>'id')::bigint; v := (res->>'version')::int;
  begin perform public.aw_request_cancellation(rid, v, 'العميل اعتذر', gen_random_uuid(), pg_temp.fp('cb2a'), acc); raise exception 'accountant canceled';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.aw_request_cancellation(rid, null, 'العميل اعتذر', gen_random_uuid(), pg_temp.fp('cb2b'), techu); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_request_cancellation(rid, v, 'x', gen_random_uuid(), pg_temp.fp('cb2c'), techu); raise exception 'short reason';
  exception when others then if sqlerrm not like '%AW_REASON_REQUIRED%' then raise; end if; end;
  begin perform public.aw_request_cancellation(rid, v, repeat('x', 1001), gen_random_uuid(), pg_temp.fp('cb2d'), techu); raise exception 'long reason';
  exception when others then if sqlerrm not like '%AW_PAYLOAD_INVALID%' then raise; end if; end;
  res := public.aw_request_cancellation(rid, v, 'العميل اعتذر', gen_random_uuid(), pg_temp.fp('cb2'), techu);
  if res->>'status' <> 'canceled_before_payment' or (res->>'version')::int <> v + 1 then raise exception 'cancel before payment %', res; end if;
  begin perform public.aw_request_cancellation(rid, (res->>'version')::int, 'مرة ثانية', gen_random_uuid(), pg_temp.fp('cb3'), techu); raise exception 'cancel twice';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;

  -- The top-level team manager may cancel for a direct member; an unrelated technician may not.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('cm1'), techu);
  res := public.aw_request_cancellation((res->>'id')::bigint, (res->>'version')::int, 'المدير ألغى', gen_random_uuid(), pg_temp.fp('cm2'),
    (select id from fx where name = 'tmu'));
  if res->>'status' <> 'canceled_before_payment' then raise exception 'manager cancel %', res; end if;

  -- In ready_to_execute the technician only records a request for the accountant.
  rid := (select id from fx where name = 'req_company');
  v := (select version from public.aw_requests where id = rid);
  res := public.aw_request_cancellation(rid, v, 'العميل غير رأيه', gen_random_uuid(), pg_temp.fp('cb4'), techu);
  if res->>'status' <> 'ready_to_execute' or (res->>'version')::int <> v + 1 or res->>'nextAction' <> 'none'
     or (select cancellation_requested_at from public.aw_requests where id = rid) is null then raise exception 'cancellation requested %', res; end if;
  begin perform public.aw_request_cancellation(rid, (res->>'version')::int, 'مرة ثانية', gen_random_uuid(), pg_temp.fp('cb5'), techu); raise exception 'request twice';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  raise notice 'task8 buyer: ok';
end;
$$;

-- Task 9: collection, bank transactions, direct transfer, remittance
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  tm bigint := (select id from fx where name = 'tm'); pipe bigint := (select id from fx where name = 'pipe');
  rid bigint; v int; res jsonb; txn bigint; r2 bigint; r3 bigint; caught text;
  riyadh_2350 timestamptz := ((now() at time zone 'Asia/Riyadh')::date - 1 + time '23:50') at time zone 'Asia/Riyadh';
begin
  -- req_full was moved to ready_to_execute by the Task 7 fixtures, so collect on a fresh R1-1 request.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('c0'), techu);
  rid := (res->>'id')::bigint; v := (res->>'version')::int;
  insert into fx values ('req_collected', rid);
  foreach caught in array array['100.00', '115.01'] loop
    begin
      perform public.fin_record_contractor_collection(rid, v, caught, now(), gen_random_uuid(), pg_temp.fp(caught), techu);
      raise exception 'accepted %', caught;
    exception when others then if sqlerrm not like '%AW_AMOUNT_MISMATCH%' then raise; end if; end;
  end loop;
  if exists (select 1 from public.finance_customer_receipts where request_id = rid) then raise exception 'mismatch wrote a receipt'; end if;
  -- C-1 accepted once; R1-6: received yesterday 23:50 Riyadh, recorded now -> flagged as a late recording.
  res := public.fin_record_contractor_collection(rid, v, '115.00', riyadh_2350, '22222222-2222-4222-8222-222222222222', pg_temp.fp('c115'), techu);
  if res->>'status' <> 'ready_to_execute' or res->>'lateRecording' <> 'true' then raise exception 'collect 115 / R1-6 %', res; end if;
  res := public.fin_record_contractor_collection(rid, v, '115.00', riyadh_2350, '22222222-2222-4222-8222-222222222222', pg_temp.fp('c115'), techu);
  if res->>'replayed' <> 'true' then raise exception 'collection replay %', res; end if;
  begin
    perform public.fin_record_contractor_collection(rid, v + 1, '115.00', now(), gen_random_uuid(), pg_temp.fp('c115b'), techu);
    raise exception 'second collection';
  exception when others then if sqlerrm not like '%AW_ALREADY_PAID%' then raise; end if; end;
  if (select count(*) from public.finance_customer_receipts where request_id = rid) <> 1 then raise exception 'one receipt'; end if;
  if public.aw_custody_balance(rid) <> 115.00 then raise exception 'custody 115'; end if;
  if not exists (select 1 from public.contractor_payables where request_id = rid
                 and status = 'awaiting_funds' and amount = 100.00 and rule = 'net_of_vat_v1') then
    raise exception 'payable awaiting funds 100.00 net of VAT'; end if;

  -- Pending decision blocks collection.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1', 'discountRequested', '10.00', 'discountReason', 'x')),
    null, gen_random_uuid(), pg_temp.fp('blk'), techu);
  begin
    perform public.fin_record_contractor_collection((res->>'id')::bigint, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('blk2'), techu);
    raise exception 'collected while pending';
  exception when others then if sqlerrm not like '%AW_COLLECTION_BLOCKED_PENDING_DECISION%' then raise; end if; end;

  -- After an approved discount, 103.50 is the accepted amount.
  res := public.fin_record_contractor_collection((select id from fx where name = 'req_disc'),
    (select version from public.aw_requests where id = (select id from fx where name = 'req_disc')), '103.50', now(), gen_random_uuid(), pg_temp.fp('d1035'), techu);
  if res->>'status' <> 'ready_to_execute' then raise exception 'discounted collection %', res; end if;

  -- R1-2: remittance next morning matches one request; no new receipt.
  res := public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '115.00', 'RMT-0001', 'tm', 'contractor_remittance',
    null, tm, null, gen_random_uuid(), pg_temp.fp('b1'), acc);
  txn := (res->>'id')::bigint;
  res := public.fin_match_contractor_remittance(txn, rid, gen_random_uuid(), pg_temp.fp('m1'), acc);
  if (select status from public.finance_customer_receipts where request_id = rid) <> 'verified' then raise exception 'receipt verified'; end if;
  if (select received_at from public.finance_customer_receipts where request_id = rid) <> riyadh_2350 then raise exception 'received_at kept'; end if;
  if public.aw_custody_balance(rid) <> 0 then raise exception 'custody cleared'; end if;
  if (select status from public.contractor_payables where request_id = rid) <> 'ready' then raise exception 'payable ready'; end if;
  begin
    perform public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '115.00', 'RMT-0001', 'tm', 'contractor_remittance',
      null, tm, null, gen_random_uuid(), pg_temp.fp('b1dup'), acc);
    raise exception 'duplicate bank line';
  exception when others then if sqlerrm not like '%FIN_BANK_TRANSACTION_EXISTS%' then raise; end if; end;

  -- Aggregated remittance for two requests marks neither.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('ag1'), techu); r2 := (res->>'id')::bigint;
  perform public.fin_record_contractor_collection(r2, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('ag2'), techu);
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('ag3'), techu); r3 := (res->>'id')::bigint;
  perform public.fin_record_contractor_collection(r3, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('ag4'), techu);
  res := public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '230.00', 'RMT-AGG', 'tm', 'contractor_remittance',
    null, tm, null, gen_random_uuid(), pg_temp.fp('ag5'), acc);
  begin
    perform public.fin_match_contractor_remittance((res->>'id')::bigint, r2, gen_random_uuid(), pg_temp.fp('ag6'), acc);
    raise exception 'aggregated matched';
  exception when others then if sqlerrm not like '%FIN_REMITTANCE_AMOUNT_MISMATCH%' then raise; end if; end;
  if exists (select 1 from public.contractor_remittances where request_id in (r2, r3)) then raise exception 'aggregated marked'; end if;
  insert into fx values ('req_custody', r2);

  -- Direct transfer for an individual: exact amount verified by the accountant.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('dt1'), techu);
  txn := (public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '115.00', 'DT-0001', 'customer', 'customer_receipt',
    null, null, null, gen_random_uuid(), pg_temp.fp('dt2'), acc)->>'id')::bigint;
  res := public.fin_verify_direct_transfer((res->>'id')::bigint, (res->>'version')::int, txn, now(), gen_random_uuid(), pg_temp.fp('dt3'), acc);
  if res->>'status' <> 'ready_to_execute' then raise exception 'direct transfer %', res; end if;
  if (select status from public.contractor_payables where request_id = (res->>'id')::bigint) <> 'ready' then raise exception 'direct payable ready'; end if;
  insert into fx values ('req_direct', (res->>'id')::bigint);
  raise notice 'task9 collection: ok';
end;
$$;

-- Task 9: hardening (roles, versions, counts, lock, raw-error guards, Task 8 cancellation gaps)
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  tmu bigint := (select id from fx where name = 'tmu'); tm bigint := (select id from fx where name = 'tm'); pipe bigint := (select id from fx where name = 'pipe');
  res jsonb; rid bigint; v int; ev int; au int; fev int; txn bigint; txn2 bigint; k_ref text; k uuid := gen_random_uuid(); today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  -- Manager records the collection for a member's request: one event, one audit row, one version bump, price locked.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('h1'), techu);
  rid := (res->>'id')::bigint; v := (res->>'version')::int;
  begin perform public.fin_record_contractor_collection(rid, v, '115.00', now(), gen_random_uuid(), pg_temp.fp('h2a'), acc); raise exception 'accountant collected';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.fin_record_contractor_collection(rid, null, '115.00', now(), gen_random_uuid(), pg_temp.fp('h2b'), techu); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.fin_record_contractor_collection(rid, v + 3, '115.00', now(), gen_random_uuid(), pg_temp.fp('h2c'), techu); raise exception 'stale version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.fin_record_contractor_collection(rid, v, '115', now(), gen_random_uuid(), pg_temp.fp('h2d'), techu); raise exception 'bad money';
  exception when others then if sqlerrm not like '%AW_MONEY_FORMAT_INVALID%' then raise; end if; end;
  begin perform public.fin_record_contractor_collection(rid, v, '115.00', now() + interval '1 day', gen_random_uuid(), pg_temp.fp('h2e'), techu); raise exception 'future';
  exception when others then if sqlerrm not like '%AW_RECEIVED_AT_INVALID%' then raise; end if; end;
  begin perform public.fin_record_contractor_collection(rid, v, '115.00', null, gen_random_uuid(), pg_temp.fp('h2f'), techu); raise exception 'null received_at';
  exception when others then if sqlerrm not like '%AW_RECEIVED_AT_INVALID%' then raise; end if; end;
  select count(*) into ev from public.aw_request_events; select count(*) into au from public.audit_logs; select count(*) into fev from public.finance_events;
  res := public.fin_record_contractor_collection(rid, v, '115.00', now(), gen_random_uuid(), pg_temp.fp('h2'), tmu);
  if res->>'status' <> 'ready_to_execute' or (res->>'version')::int <> v + 1 or res->>'priceLockedAt' is null or res->>'lateRecording' <> 'false' then
    raise exception 'manager collection %', res; end if;
  if (select count(*) from public.aw_request_events) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1
     or (select count(*) from public.finance_events) <> fev then raise exception 'collection: one event + one audit'; end if;
  if (select received_by_technician_id from public.finance_customer_receipts where request_id = rid) <> tm then raise exception 'manager technician id'; end if;
  insert into fx values ('req_h1', rid);

  -- Bank transaction: roles, no raw SQL errors, contractor validation, one event + one audit.
  begin perform public.fin_record_bank_transaction('in', today, '10.00', 'H-1', '', 'unknown', null, null, null, gen_random_uuid(), pg_temp.fp('b0'), techu);
    raise exception 'technician recorded bank';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.fin_record_bank_transaction('in', today, '10.00', 'H-1', '', 'bogus', null, null, null, gen_random_uuid(), pg_temp.fp('b1'), acc);
    raise exception 'bad purpose';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  begin perform public.fin_record_bank_transaction('in', today, '10.00', null, '', 'unknown', null, null, null, gen_random_uuid(), pg_temp.fp('b2'), acc);
    raise exception 'null reference';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  begin perform public.fin_record_bank_transaction('in', today, '10.00', 'H-1', '', 'unknown', 987654321, null, null, gen_random_uuid(), pg_temp.fp('b3'), acc);
    raise exception 'unknown account';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  begin perform public.fin_record_bank_transaction('in', today, '0.00', 'H-1', '', 'unknown', null, null, null, gen_random_uuid(), pg_temp.fp('b4'), acc);
    raise exception 'zero amount';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  begin perform public.fin_record_bank_transaction('in', today + 1, '10.00', 'H-1', '', 'unknown', null, null, null, gen_random_uuid(), pg_temp.fp('b5'), acc);
    raise exception 'future value date';
  exception when others then if sqlerrm not like '%FIN_VALUE_DATE_INVALID%' then raise; end if; end;
  begin perform public.fin_record_bank_transaction('in', today, '10.00', 'H-1', '', 'contractor_remittance', null, (select id from fx where name = 'tech'), null,
      gen_random_uuid(), pg_temp.fp('b6'), acc);
    raise exception 'member is not the contractor';
  exception when others then if sqlerrm not like '%FIN_CONTRACTOR_INVALID%' then raise; end if; end;
  begin perform public.fin_record_bank_transaction('in', today, '10.00', 'H-1', '', 'contractor_remittance', null, 987654321, null,
      gen_random_uuid(), pg_temp.fp('b7'), acc);
    raise exception 'unknown contractor';
  exception when others then if sqlerrm not like '%AW_CONTRACTOR_UNRESOLVED%' then raise; end if; end;
  select count(*) into ev from public.finance_events; select count(*) into au from public.audit_logs;
  res := public.fin_record_bank_transaction('in', today, '115.00', 'H-2', 'x', 'customer_receipt', null, null, null, k, pg_temp.fp('b8'), acc);
  if res->>'available' <> '115.00' or (select count(*) from public.finance_events) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1 then
    raise exception 'bank txn %', res; end if;
  txn := (res->>'id')::bigint;
  if (public.fin_record_bank_transaction('in', today, '115.00', 'H-2', 'x', 'customer_receipt', null, null, null, k, pg_temp.fp('b8'), acc)->>'replayed') <> 'true' then
    raise exception 'bank txn replay'; end if;

  -- Direct transfer: wrong amount, wrong role, then success once; the same line cannot verify another request.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '2')),
    null, gen_random_uuid(), pg_temp.fp('h3'), techu);
  rid := (res->>'id')::bigint; v := (res->>'version')::int;
  begin perform public.fin_verify_direct_transfer(rid, v, txn, now(), gen_random_uuid(), pg_temp.fp('h3a'), acc); raise exception 'amount differs';
  exception when others then if sqlerrm not like '%FIN_AMOUNT_MISMATCH%' then raise; end if; end;
  begin perform public.fin_verify_direct_transfer(rid, v, txn, now(), gen_random_uuid(), pg_temp.fp('h3b'), techu); raise exception 'technician verified';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.fin_verify_direct_transfer(rid, null, txn, now(), gen_random_uuid(), pg_temp.fp('h3c'), acc); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.fin_verify_direct_transfer(rid, v, 987654321, now(), gen_random_uuid(), pg_temp.fp('h3d'), acc); raise exception 'unknown line';
  exception when others then if sqlerrm not like '%FIN_BANK_TRANSACTION_INVALID%' then raise; end if; end;
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('h4'), techu);
  rid := (res->>'id')::bigint; v := (res->>'version')::int;
  select count(*) into ev from public.aw_request_events; select count(*) into au from public.audit_logs;
  res := public.fin_verify_direct_transfer(rid, v, txn, now(), gen_random_uuid(), pg_temp.fp('h4a'), acc);
  if (res->>'version')::int <> v + 1 or res->>'priceLockedAt' is null then raise exception 'direct transfer version/lock %', res; end if;
  if (select count(*) from public.aw_request_events) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1 then
    raise exception 'direct transfer: one event + one audit'; end if;
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('h5'), techu);
  begin perform public.fin_verify_direct_transfer((res->>'id')::bigint, (res->>'version')::int, txn, now(), gen_random_uuid(), pg_temp.fp('h5a'), acc);
    raise exception 'line reused';
  exception when others then if sqlerrm not like '%FIN_SOURCE_ALREADY_USED%' then raise; end if; end;
  begin perform public.fin_verify_direct_transfer(rid, v + 1, txn, now(), gen_random_uuid(), pg_temp.fp('h5b'), acc); raise exception 'paid twice';
  exception when others then if sqlerrm not like '%AW_ALREADY_PAID%' then raise; end if; end;

  -- Remittance: wrong contractor, reused line, request without a recorded receipt.
  txn2 := (public.fin_record_bank_transaction('in', today, '115.00', 'RMT-H', 'tm', 'contractor_remittance', null, tm, null, gen_random_uuid(), pg_temp.fp('r1'), acc)->>'id')::bigint;
  begin perform public.fin_match_contractor_remittance(txn2, (res->>'id')::bigint, gen_random_uuid(), pg_temp.fp('r2'), acc); raise exception 'no receipt';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  begin perform public.fin_match_contractor_remittance(txn2, (select id from fx where name = 'req_h1'), gen_random_uuid(), pg_temp.fp('r3'), techu); raise exception 'technician matched';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.fin_match_contractor_remittance(txn, (select id from fx where name = 'req_h1'), gen_random_uuid(), pg_temp.fp('r4'), acc); raise exception 'customer line as remittance';
  exception when others then if sqlerrm not like '%FIN_BANK_TRANSACTION_INVALID%' then raise; end if; end;
  select count(*) into ev from public.aw_request_events; select count(*) into au from public.audit_logs;
  res := public.fin_match_contractor_remittance(txn2, (select id from fx where name = 'req_h1'), gen_random_uuid(), pg_temp.fp('r5'), acc);
  if (select count(*) from public.aw_request_events) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1 then
    raise exception 'remittance: one event + one audit'; end if;
  begin perform public.fin_match_contractor_remittance(txn2, (select id from fx where name = 'req_h1'), gen_random_uuid(), pg_temp.fp('r6'), acc); raise exception 'line used twice';
  exception when others then if sqlerrm not like '%FIN_SOURCE_ALREADY_USED%' then raise; end if; end;
  -- Fix round 1 checks.
  -- 1. Normalized reference, duplicate ignores purpose but not direction.
  perform public.fin_record_bank_transaction('in', today, '77.00', 'DUP-1', '', 'unknown', null, null, null, gen_random_uuid(), pg_temp.fp('f1a'), acc);
  if (select bank_reference from public.finance_bank_transactions where amount = 77.00 and value_date = today) <> 'DUP1' then raise exception 'ref stored normalized'; end if;
  foreach k_ref in array array['DUP-1', 'DUP 1', 'dup/1', ' d u p-1 '] loop
    begin perform public.fin_record_bank_transaction('in', today, '77.00', k_ref, '', 'customer_receipt', null, null, null, gen_random_uuid(), pg_temp.fp('f1b' || k_ref), acc);
      raise exception 'duplicate accepted %', k_ref;
    exception when others then if sqlerrm not like '%FIN_BANK_TRANSACTION_EXISTS%' then raise; end if; end;
  end loop;
  perform public.fin_record_bank_transaction('out', today, '77.00', 'DUP-1', '', 'customer_refund', null, null, null, gen_random_uuid(), pg_temp.fp('f1c'), acc);
  begin perform public.fin_record_bank_transaction('in', today, '78.00', ' -/ ', '', 'unknown', null, null, null, gen_random_uuid(), pg_temp.fp('f1d'), acc);
    raise exception 'empty normalized reference';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  -- 2. Direct transfer received_at must fall on the value date (Asia/Riyadh).
  txn := (public.fin_record_bank_transaction('in', today, '115.00', 'F2-1', '', 'customer_receipt', null, null, null, gen_random_uuid(), pg_temp.fp('f2a'), acc)->>'id')::bigint;
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('f2b'), techu);
  begin perform public.fin_verify_direct_transfer((res->>'id')::bigint, (res->>'version')::int, txn, now() - interval '3 days', gen_random_uuid(), pg_temp.fp('f2c'), acc);
    raise exception 'received_at off value date';
  exception when others then if sqlerrm not like '%AW_RECEIVED_AT_INVALID%' then raise; end if; end;
  res := public.fin_verify_direct_transfer((res->>'id')::bigint, (res->>'version')::int, txn, now(), gen_random_uuid(), pg_temp.fp('f2d'), acc);
  -- 5. payable inserted directly as ready with ready_at.
  if not exists (select 1 from public.contractor_payables where request_id = (res->>'id')::bigint and status = 'ready' and ready_at is not null and version = 1) then
    raise exception 'direct payable ready at insert'; end if;
  -- 4. Collection floor of 30 days.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('f4a'), techu);
  begin perform public.fin_record_contractor_collection((res->>'id')::bigint, (res->>'version')::int, '115.00', now() - interval '31 days', gen_random_uuid(), pg_temp.fp('f4b'), techu);
    raise exception 'too old';
  exception when others then if sqlerrm not like '%AW_RECEIVED_AT_INVALID%' then raise; end if; end;
  perform public.fin_record_contractor_collection((res->>'id')::bigint, (res->>'version')::int, '115.00', now() - interval '29 days', gen_random_uuid(), pg_temp.fp('f4c'), techu);
  -- 3. Remittance value date may not precede the collection date.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('f3a'), techu);
  perform public.fin_record_contractor_collection((res->>'id')::bigint, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('f3b'), techu);
  txn2 := (public.fin_record_bank_transaction('in', today - 3, '115.00', 'F3-1', '', 'contractor_remittance', null, tm, null, gen_random_uuid(), pg_temp.fp('f3c'), acc)->>'id')::bigint;
  begin perform public.fin_match_contractor_remittance(txn2, (res->>'id')::bigint, gen_random_uuid(), pg_temp.fp('f3d'), acc);
    raise exception 'remittance before collection';
  exception when others then if sqlerrm not like '%FIN_REMITTANCE_DATE_MISMATCH%' then raise; end if; end;
  raise notice 'task9 hardening: ok';
end;
$$;

-- Task 8 gaps: cancellation of a request that already has a receipt, and from awaiting_payment with a locked price.
do $$
declare techu bigint := (select id from fx where name = 'techu'); pipe bigint := (select id from fx where name = 'pipe');
  tech bigint := (select id from fx where name = 'tech'); res jsonb; rid bigint; v int;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('x1'), techu);
  rid := (res->>'id')::bigint; v := (res->>'version')::int;
  -- A receipt on a request that is still awaiting_payment cannot arise through the commands; seed it as a fixture.
  insert into public.finance_customer_receipts (request_id, method, amount, received_at, late_recording, received_by_technician_id, recorded_by_user_id, status)
    values (rid, 'contractor_collected', 115.00, now(), false, tech, techu, 'recorded');
  begin perform public.aw_request_cancellation(rid, v, 'العميل اعتذر', gen_random_uuid(), pg_temp.fp('x2'), techu); raise exception 'canceled with receipt';
  exception when others then if sqlerrm not like '%AW_RECEIPT_EXISTS%' then raise; end if; end;
  if (select status from public.aw_requests where id = rid) <> 'awaiting_payment' then raise exception 'receipt cancel changed state'; end if;

  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('x3'), techu);
  rid := (res->>'id')::bigint;
  update public.aw_requests set price_locked_at = now(), version = version + 1 where id = rid;
  v := (select version from public.aw_requests where id = rid);
  res := public.aw_request_cancellation(rid, v, 'العميل اعتذر', gen_random_uuid(), pg_temp.fp('x4'), techu);
  if res->>'status' <> 'canceled_before_payment' or (res->>'version')::int <> v + 1 or res->>'priceLockedAt' is null then
    raise exception 'locked awaiting_payment cancel %', res; end if;
  raise notice 'task9 cancellation gaps: ok';
end;
$$;

-- Task 10: settlement helper, full cancellation, refunds
create function pg_temp.fx_paid(p_tag text, p_method text) returns bigint language plpgsql as $f$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  pipe bigint := (select id from fx where name = 'pipe'); res jsonb; txn bigint;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp(p_tag || 's'), techu);
  if p_method = 'custody' then
    res := public.fin_record_contractor_collection((res->>'id')::bigint, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp(p_tag || 'c'), techu);
  else
    txn := (public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '115.00', 'FX' || p_tag, 'customer', 'customer_receipt',
      null, null, null, gen_random_uuid(), pg_temp.fp(p_tag || 't'), acc)->>'id')::bigint;
    res := public.fin_verify_direct_transfer((res->>'id')::bigint, (res->>'version')::int, txn, now(), gen_random_uuid(), pg_temp.fp(p_tag || 'v'), acc);
  end if;
  return (res->>'id')::bigint;
end;
$f$;
create function pg_temp.fx_proof(p_tag text, p_user bigint) returns bigint language sql as $f$
  select (public.fin_attach_file('refund_proof', 'finance/refund_proof/' || p_user || '/' || p_tag || '/' || repeat('a', 64) || '.pdf',
    'proof.pdf', 'application/pdf', 1000, repeat('a', 64), p_user)->>'id')::bigint;
$f$;

do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  adm bigint := (select id from fx where name = 'adm'); r2 bigint := (select id from fx where name = 'req_custody');
  rd bigint := (select id from fx where name = 'req_direct'); res jsonb; ref public.finance_refunds%rowtype; file_id bigint; txn bigint;
begin
  -- Admin may not decide pricing (read-only except full cancellation).
  begin
    perform public.aw_decide_pricing(r2, 1, '[]', '', gen_random_uuid(), pg_temp.fp('adm'), adm);
    raise exception 'admin decided pricing';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;

  -- Full cancel while the cash is still with the contractor: the contractor refunds the customer.
  res := public.aw_cancel_request(r2, (select version from public.aw_requests where id = r2), 'العميل ألغى قبل البدء', gen_random_uuid(), pg_temp.fp('fc1'), acc);
  if res->>'status' <> 'cancellation_pending_refund' then raise exception 'full cancel %', res; end if;
  select * into ref from public.finance_refunds where request_id = r2;
  if ref.payer <> 'contractor' or ref.amount <> 115.00 or ref.net_amount <> 100.00 or ref.vat_amount <> 15.00 or ref.scope <> 'full' or ref.status <> 'approved' then
    raise exception 'refund %', ref; end if;
  if (select status from public.contractor_payables where request_id = r2) <> 'canceled' then raise exception 'payable canceled'; end if;
  if public.aw_next_action(r2) <> 'record_refund_proof' then raise exception 'technician must record proof'; end if;
  file_id := pg_temp.fx_proof(gen_random_uuid()::text, techu);
  res := public.fin_record_refund_proof(ref.id, ref.version, file_id, gen_random_uuid(), pg_temp.fp('fc2'), techu);
  if (select status from public.aw_requests where id = r2) <> 'cancellation_pending_refund' then raise exception 'R3-5 stays pending until verified'; end if;
  res := public.fin_verify_contractor_refund(ref.id, ref.version + 1, gen_random_uuid(), pg_temp.fp('fc3'), acc);
  if (select status from public.aw_requests where id = r2) <> 'canceled_refunded' or public.aw_custody_balance(r2) <> 0 then
    raise exception 'refunded and custody closed'; end if;
  if (select count(*) from public.finance_customer_receipts where request_id = r2) <> 1 then raise exception 'original receipt kept'; end if;

  -- Full cancel after the money reached the company: admin may cancel; the company refunds by transfer.
  res := public.aw_cancel_request(rd, (select version from public.aw_requests where id = rd), 'إلغاء كامل', gen_random_uuid(), pg_temp.fp('fc4'), adm);
  select * into ref from public.finance_refunds where request_id = rd;
  if ref.payer <> 'company' then raise exception 'company payer'; end if;
  txn := (public.fin_record_bank_transaction('out', (now() at time zone 'Asia/Riyadh')::date, '115.00', 'RF-0001', 'customer', 'customer_refund',
    null, null, null, gen_random_uuid(), pg_temp.fp('fc5'), acc)->>'id')::bigint;
  res := public.fin_execute_company_refund(ref.id, ref.version, txn, gen_random_uuid(), pg_temp.fp('fc6'), acc);
  if (select status from public.aw_requests where id = rd) <> 'canceled_refunded' then raise exception 'company refund closes cancellation'; end if;
  begin
    perform public.aw_cancel_request(rd, (select version from public.aw_requests where id = rd), 'again', gen_random_uuid(), pg_temp.fp('fc7'), acc);
    raise exception 'refund twice';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' and sqlerrm not like '%AW_EXECUTED_CANNOT_CANCEL%' then raise; end if; end;
  raise notice 'task10 settlement: ok';
end;
$$;

-- Task 10 hardening: roles, versions, counts, rulings (receipt never canceled silently), payable and receivable reductions.
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  adm bigint := (select id from fx where name = 'adm'); tmu bigint := (select id from fx where name = 'tmu'); tm bigint := (select id from fx where name = 'tm');
  tech bigint := (select id from fx where name = 'tech'); pipe bigint := (select id from fx where name = 'pipe');
  res jsonb; rid bigint; v int; ref public.finance_refunds%rowtype; file_id bigint; txn bigint; ev int; au int; fev int; k uuid := gen_random_uuid();
  today date := (now() at time zone 'Asia/Riyadh')::date; batch bigint; pay public.contractor_payables%rowtype; ouser bigint;
begin
  -- Cancel before payment: roles, versions, reason, counts, no refund.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('h1'), techu);
  rid := (res->>'id')::bigint; v := (res->>'version')::int;
  begin perform public.aw_cancel_request(rid, v, 'سبب', gen_random_uuid(), pg_temp.fp('h1a'), techu); raise exception 'technician canceled';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.aw_cancel_request(rid, null, 'سبب', gen_random_uuid(), pg_temp.fp('h1b'), acc); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_cancel_request(rid, v + 2, 'سبب', gen_random_uuid(), pg_temp.fp('h1c'), acc); raise exception 'stale version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_cancel_request(rid, v, ' a ', gen_random_uuid(), pg_temp.fp('h1d'), acc); raise exception 'short reason';
  exception when others then if sqlerrm not like '%AW_REASON_REQUIRED%' then raise; end if; end;
  begin perform public.aw_cancel_request(rid, v, repeat('x', 1001), gen_random_uuid(), pg_temp.fp('h1e'), acc); raise exception 'long reason';
  exception when others then if sqlerrm not like '%AW_PAYLOAD_INVALID%' then raise; end if; end;
  begin perform public.aw_cancel_request(rid, v, null, gen_random_uuid(), pg_temp.fp('h1f'), acc); raise exception 'null reason';
  exception when others then if sqlerrm not like '%AW_REASON_REQUIRED%' then raise; end if; end;
  -- A receipt on a request that is still awaiting_payment (fixture) forces the refund path: never canceled_before_payment.
  insert into public.finance_customer_receipts (request_id, method, amount, received_at, late_recording, received_by_technician_id, recorded_by_user_id, status)
    values (rid, 'contractor_collected', 115.00, now(), false, tech, techu, 'recorded');
  begin perform public.aw_cancel_request(rid, v, 'سبب', gen_random_uuid(), pg_temp.fp('h1g'), acc); raise exception 'canceled with receipt';
  exception when others then if sqlerrm not like '%AW_RECEIPT_EXISTS%' then raise; end if; end;
  if (select status from public.aw_requests where id = rid) <> 'awaiting_payment' then raise exception 'receipt cancel changed state'; end if;
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('h2'), techu);
  rid := (res->>'id')::bigint; v := (res->>'version')::int;
  select count(*) into ev from public.aw_request_events; select count(*) into au from public.audit_logs; select count(*) into fev from public.finance_events;
  res := public.aw_cancel_request(rid, v, 'سبب', k, pg_temp.fp('h2a'), adm);
  if res->>'status' <> 'canceled_before_payment' or (res->>'version')::int <> v + 1 or res->'refund' <> 'null'::jsonb then raise exception 'cancel before payment %', res; end if;
  if (select count(*) from public.aw_request_events) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1
     or (select count(*) from public.finance_events) <> fev then raise exception 'cancel: one event + one audit'; end if;
  if (select count(*) from public.finance_refunds where request_id = rid) <> 0 then raise exception 'no refund before payment'; end if;
  if (public.aw_cancel_request(rid, v, 'سبب', k, pg_temp.fp('h2a'), adm)->>'replayed') <> 'true' then raise exception 'cancel replay'; end if;
  begin perform public.aw_cancel_request(rid, v + 1, 'سبب', gen_random_uuid(), pg_temp.fp('h2b'), adm); raise exception 'canceled twice';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;

  -- Contractor refund: roles, versions, wrong payer, counts, custody (refunded_to_customer), never negative.
  rid := pg_temp.fx_paid('t10c', 'custody');
  begin perform public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'سبب', gen_random_uuid(), pg_temp.fp('h3a'), techu);
    raise exception 'technician canceled paid';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  select count(*) into ev from public.aw_request_events; select count(*) into au from public.audit_logs; select count(*) into fev from public.finance_events;
  res := public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'سبب', gen_random_uuid(), pg_temp.fp('h3b'), acc);
  if (select count(*) from public.aw_request_events) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1
     or (select count(*) from public.finance_events) <> fev then raise exception 'refund cancel: one event + one audit'; end if;
  if (select final_gross_total from public.aw_requests where id = rid) <> 0 or (select cancel_reason from public.aw_requests where id = rid) <> 'سبب' then
    raise exception 'final totals zero'; end if;
  select * into ref from public.finance_refunds where request_id = rid;
  begin perform public.fin_execute_company_refund(ref.id, ref.version, 1, gen_random_uuid(), pg_temp.fp('h3c'), acc); raise exception 'company path on contractor refund';
  exception when others then if sqlerrm not like '%FIN_BANK_TRANSACTION_INVALID%' then raise; end if; end;
  begin perform public.fin_verify_contractor_refund(ref.id, ref.version, gen_random_uuid(), pg_temp.fp('h3d'), acc); raise exception 'verify without proof';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  begin perform public.fin_record_refund_proof(ref.id, ref.version, 1, gen_random_uuid(), pg_temp.fp('h3e'), acc); raise exception 'accountant proof';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  file_id := pg_temp.fx_proof(gen_random_uuid()::text, tmu);
  begin perform public.fin_record_refund_proof(ref.id, null, file_id, gen_random_uuid(), pg_temp.fp('h3f'), techu); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.fin_record_refund_proof(ref.id, ref.version, pg_temp.fx_proof(gen_random_uuid()::text, acc), gen_random_uuid(), pg_temp.fp('h3g'), techu);
    raise exception 'file uploaded by someone else';
  exception when others then if sqlerrm not like '%FIN_FILE_INVALID%' then raise; end if; end;
  begin perform public.fin_record_refund_proof(987654321, 1, file_id, gen_random_uuid(), pg_temp.fp('h3h'), techu); raise exception 'unknown refund';
  exception when others then if sqlerrm not like '%FIN_REFUND_NOT_FOUND%' then raise; end if; end;
  select count(*) into ev from public.aw_request_events; select count(*) into au from public.audit_logs; select count(*) into fev from public.finance_events;
  res := public.fin_record_refund_proof(ref.id, ref.version, file_id, gen_random_uuid(), pg_temp.fp('h3i'), tmu);
  if res->>'status' <> 'executed_pending_verification' or (res->>'version')::int <> ref.version + 1 then raise exception 'proof by manager %', res; end if;
  if (select count(*) from public.aw_request_events) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1
     or (select count(*) from public.finance_events) <> fev then raise exception 'proof: one event + one audit'; end if;
  begin perform public.fin_record_refund_proof(ref.id, ref.version + 1, file_id, gen_random_uuid(), pg_temp.fp('h3j'), techu); raise exception 'proof twice';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  begin perform public.fin_verify_contractor_refund(ref.id, ref.version + 1, gen_random_uuid(), pg_temp.fp('h3k'), techu); raise exception 'technician verified';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.fin_verify_contractor_refund(ref.id, null, gen_random_uuid(), pg_temp.fp('h3l'), acc); raise exception 'null version verify';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  select count(*) into ev from public.aw_request_events; select count(*) into au from public.audit_logs; select count(*) into fev from public.finance_events;
  res := public.fin_verify_contractor_refund(ref.id, ref.version + 1, gen_random_uuid(), pg_temp.fp('h3m'), acc);
  if res->>'status' <> 'executed' then raise exception 'verify %', res; end if;
  if (select count(*) from public.aw_request_events) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1
     or (select count(*) from public.finance_events) <> fev then raise exception 'verify: one event + one audit'; end if;
  if (select kind || ':' || amount from public.contractor_custody_entries where request_id = rid and kind = 'refunded_to_customer') <> 'refunded_to_customer:115.00' then
    raise exception 'custody refunded_to_customer'; end if;
  if (select status from public.aw_requests where id = rid) <> 'canceled_refunded' then raise exception 'closed after verify'; end if;
  -- Company refund: bank row checks, amount mismatch, reuse, roles, counts.
  rid := pg_temp.fx_paid('t10d', 'direct');
  res := public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'سبب', gen_random_uuid(), pg_temp.fp('h4a'), acc);
  select * into ref from public.finance_refunds where request_id = rid;
  begin perform public.fin_record_refund_proof(ref.id, ref.version, file_id, gen_random_uuid(), pg_temp.fp('h4b'), techu); raise exception 'proof on company refund';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  begin perform public.fin_verify_contractor_refund(ref.id, ref.version, gen_random_uuid(), pg_temp.fp('h4c'), acc); raise exception 'verify on company refund';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  txn := (public.fin_record_bank_transaction('in', today, '115.00', 'RF-IN', '', 'customer_receipt', null, null, null, gen_random_uuid(), pg_temp.fp('h4d'), acc)->>'id')::bigint;
  begin perform public.fin_execute_company_refund(ref.id, ref.version, txn, gen_random_uuid(), pg_temp.fp('h4e'), acc); raise exception 'incoming transfer';
  exception when others then if sqlerrm not like '%FIN_BANK_TRANSACTION_INVALID%' then raise; end if; end;
  txn := (public.fin_record_bank_transaction('out', today, '110.00', 'RF-LOW', '', 'customer_refund', null, null, null, gen_random_uuid(), pg_temp.fp('h4f'), acc)->>'id')::bigint;
  begin perform public.fin_execute_company_refund(ref.id, ref.version, txn, gen_random_uuid(), pg_temp.fp('h4g'), acc); raise exception 'amount differs';
  exception when others then if sqlerrm not like '%FIN_AMOUNT_MISMATCH%' then raise; end if; end;
  txn := (public.fin_record_bank_transaction('out', today - 1, '115.00', 'RF-OLD', '', 'customer_refund', null, null, null, gen_random_uuid(), pg_temp.fp('h4h0'), acc)->>'id')::bigint;
  begin perform public.fin_execute_company_refund(ref.id, ref.version, txn, gen_random_uuid(), pg_temp.fp('h4h1'), acc); raise exception 'transfer before approval';
  exception when others then if sqlerrm not like '%FIN_REFUND_DATE_MISMATCH%' then raise; end if; end;
  txn := (public.fin_record_bank_transaction('out', today, '115.00', 'RF-OK', '', 'customer_refund', null, null, null, gen_random_uuid(), pg_temp.fp('h4h'), acc)->>'id')::bigint;
  begin perform public.fin_execute_company_refund(ref.id, ref.version, txn, gen_random_uuid(), pg_temp.fp('h4i'), techu); raise exception 'technician executed';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.fin_execute_company_refund(ref.id, null, txn, gen_random_uuid(), pg_temp.fp('h4j'), acc); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.fin_execute_company_refund(ref.id, ref.version, null, gen_random_uuid(), pg_temp.fp('h4k'), acc); raise exception 'null bank';
  exception when others then if sqlerrm not like '%FIN_BANK_TRANSACTION_INVALID%' then raise; end if; end;
  select count(*) into ev from public.aw_request_events; select count(*) into au from public.audit_logs; select count(*) into fev from public.finance_events;
  res := public.fin_execute_company_refund(ref.id, ref.version, txn, gen_random_uuid(), pg_temp.fp('h4l'), acc);
  if res->>'status' <> 'executed' or (res->>'bankTransactionId')::bigint <> txn then raise exception 'execute %', res; end if;
  if (select count(*) from public.aw_request_events) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1
     or (select count(*) from public.finance_events) <> fev then raise exception 'execute: one event + one audit'; end if;
  -- The same outgoing transfer cannot refund another request.
  rid := pg_temp.fx_paid('t10e', 'direct');
  res := public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'سبب', gen_random_uuid(), pg_temp.fp('h5a'), acc);
  select * into ref from public.finance_refunds where request_id = rid;
  begin perform public.fin_execute_company_refund(ref.id, ref.version, txn, gen_random_uuid(), pg_temp.fp('h5b'), acc); raise exception 'transfer reused';
  exception when others then if sqlerrm not like '%FIN_SOURCE_ALREADY_USED%' then raise; end if; end;

  -- Settlement helper: a payable in a draft batch refuses the cancellation; a paid payable opens a receivable on the net share.
  rid := pg_temp.fx_paid('t10f', 'direct');
  select * into pay from public.contractor_payables where request_id = rid;
  insert into public.contractor_payout_batches (contractor_technician_id, items_total, transfer_amount, status, created_by_user_id)
    values (tm, pay.amount, pay.amount, 'draft', acc) returning id into batch;
  insert into public.contractor_payout_batch_items (batch_id, payable_id, amount) values (batch, pay.id, pay.amount);
  update public.contractor_payables set status = 'in_batch', version = version + 1 where id = pay.id;
  begin perform public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'سبب', gen_random_uuid(), pg_temp.fp('h6a'), acc);
    raise exception 'canceled while in draft batch';
  exception when others then if sqlerrm not like '%FIN_PAYABLE_IN_DRAFT_BATCH%' then raise; end if; end;
  if (select status from public.aw_requests where id = rid) <> 'ready_to_execute' or (select count(*) from public.finance_refunds where request_id = rid) <> 0 then
    raise exception 'draft batch refusal left state'; end if;
  txn := (public.fin_record_bank_transaction('out', today, '100.00', 'PO-1', 'tm', 'contractor_payout', null, tm, null, gen_random_uuid(), pg_temp.fp('h6b'), acc)->>'id')::bigint;
  select id into ouser from public.users where email = 'chk.own@local.test';
  update public.contractor_payout_batches set status = 'transferred', bank_transaction_id = txn, confirmed_by_user_id = ouser, transferred_at = now(),
    version = version + 1 where id = batch;
  update public.contractor_payables set status = 'paid', version = version + 1 where id = pay.id;
  res := public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'سبب', gen_random_uuid(), pg_temp.fp('h6c'), acc);
  if res->>'status' <> 'cancellation_pending_refund' or (select payer from public.finance_refunds where request_id = rid) <> 'company' then
    raise exception 'cancel after payout %', res; end if;
  if (select amount || ':' || status || ':' || reason_kind from public.contractor_receivables where request_id = rid) <> '100.00:open:full_cancel' then
    raise exception 'receivable on net share'; end if;
  if (select amount from public.contractor_payables where id = pay.id) <> 100.00 or (select status from public.contractor_payables where id = pay.id) <> 'paid' then
    raise exception 'paid payable untouched'; end if;

  -- Helper guards: invalid reductions raise stable codes, no refund when nothing was paid.
  begin perform public.fin_apply_reduction(rid, 10, 20, 'full_cancel', 'full', '{}', 'سبب', acc); raise exception 'net above gross';
  exception when others then if sqlerrm not like '%FIN_REDUCTION_INVALID%' then raise; end if; end;
  begin perform public.fin_apply_reduction(rid, 10, 5, 'bogus', 'full', '{}', 'سبب', acc); raise exception 'bad reason kind';
  exception when others then if sqlerrm not like '%FIN_REDUCTION_INVALID%' then raise; end if; end;
  begin perform public.fin_apply_reduction((select id from fx where name = 'req_direct'), 115, 100, 'full_cancel', 'full', '{}', 'سبب', acc); raise exception 'refund above paid';
  exception when others then if sqlerrm not like '%FIN_REFUND_EXCEEDS_PAID%' then raise; end if; end;
  begin perform public.fin_apply_reduction(rid, 115, 100, 'full_cancel', 'full', '{}', 'سبب', acc); raise exception 'receivable above paid share';
  exception when others then if sqlerrm not like '%FIN_REDUCTION_INVALID%' then raise; end if; end;
  -- Fix round 1: open increases block the root cancel; a canceled parent takes no increase.
  rid := pg_temp.fx_paid('t10g', 'custody');
  res := public.aw_submit_request((select service_order_id from public.aw_requests where id = rid), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), rid, gen_random_uuid(), pg_temp.fp('i1'), techu);
  v := (res->>'id')::bigint;
  begin perform public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'سبب', gen_random_uuid(), pg_temp.fp('i2'), acc);
    raise exception 'root canceled with open increase';
  exception when others then if sqlerrm not like '%AW_OPEN_INCREASE_EXISTS%' then raise; end if; end;
  perform public.aw_cancel_request(v, (select version from public.aw_requests where id = v), 'سبب', gen_random_uuid(), pg_temp.fp('i3'), acc);
  if (select status from public.aw_requests where id = v) <> 'canceled_before_payment' then raise exception 'increase canceled'; end if;
  res := public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'سبب', gen_random_uuid(), pg_temp.fp('i4'), acc);
  if res->>'status' <> 'cancellation_pending_refund' then raise exception 'root cancel after increase canceled %', res; end if;
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('i5'), techu);
  rid := (res->>'id')::bigint;
  update public.aw_requests set price_locked_at = now(), version = version + 1 where id = rid;
  perform public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'سبب', gen_random_uuid(), pg_temp.fp('i6'), acc);
  begin perform public.aw_submit_request((select service_order_id from public.aw_requests where id = rid), 'individual',
      jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), rid, gen_random_uuid(), pg_temp.fp('i7'), techu);
    raise exception 'increase on canceled_before_payment parent';
  exception when others then if sqlerrm not like '%AW_PARENT_NOT_PAID%' then raise; end if; end;
  raise notice 'task10 hardening: ok';
end;
$$;

-- Task 11: execution report and accountant review (line and partial-quantity cancellation)
create function pg_temp.fx_ready(p_item bigint, p_qty text, p_tag text, p_kind text default 'individual') returns bigint language plpgsql as $f$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc'); res jsonb; v int;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', p_item, 'quantity', p_qty)),
    null, gen_random_uuid(), pg_temp.fp(p_tag || 'a'), techu);
  res := public.fin_record_contractor_collection((res->>'id')::bigint, (res->>'version')::int, res->>'grossTotal', now(),
    gen_random_uuid(), pg_temp.fp(p_tag || 'b'), techu);
  return (res->>'id')::bigint;
end;
$f$;

do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  tm bigint := (select id from fx where name = 'tm'); tmu bigint := (select id from fx where name = 'tmu'); item10 bigint; res jsonb; r2 jsonb;
  rid bigint; lid bigint; txn bigint; f public.finance_refunds%rowtype; rc bigint; company bigint := (select id from fx where name = 'company');
  branch bigint := (select id from fx where name = 'branch'); v int; ev int; au int; k uuid := gen_random_uuid(); today date := (now() at time zone 'Asia/Riyadh')::date;
  int_item bigint; rid2 bigint; lid2 bigint; l2 bigint;
begin
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
    created_by_user_id, updated_by_user_id) values ('chk_pipe10', 'تمديد نحاس', 'Copper run', 'متر', 'm', 10.00, 'decimal', 50, acc, acc)
    returning id into item10;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
    created_by_user_id, updated_by_user_id) values ('chk_unit10', 'قطعة', 'Piece', 'قطعة', 'pc', 10.00, 'integer', 50, acc, acc)
    returning id into int_item;
  insert into fx values ('pipe10', item10);
  -- R3-1: 10 m, discount 10.00 approved, paid 103.50, executed 7 -> refund 31.05 (27.00 + 4.05), retained 72.45.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', item10, 'quantity', '10', 'discountRequested', '10.00', 'discountReason', 'عرض')),
    null, gen_random_uuid(), pg_temp.fp('e1'), techu);
  rid := (res->>'id')::bigint; lid := (res->'lines'->0->>'id')::bigint;
  res := public.aw_decide_pricing(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId', lid, 'discount', 'approve')), '',
    gen_random_uuid(), pg_temp.fp('e2'), acc);
  res := public.fin_record_contractor_collection(rid, (res->>'version')::int, '103.50', now(), gen_random_uuid(), pg_temp.fp('e3'), techu);
  txn := (public.fin_record_bank_transaction('in', (now() at time zone 'Asia/Riyadh')::date, '103.50', 'RMT-E1', 'tm', 'contractor_remittance',
    null, tm, null, gen_random_uuid(), pg_temp.fp('e4'), acc)->>'id')::bigint;
  perform public.fin_match_contractor_remittance(txn, rid, gen_random_uuid(), pg_temp.fp('e5'), acc);
  v := (select version from public.aw_requests where id = rid);
  -- validation of the report payload and roles
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7', 'shortfallReason', 'x')),
    gen_random_uuid(), pg_temp.fp('e6a'), acc); raise exception 'accountant reported';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, null, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7', 'shortfallReason', 'x')),
    gen_random_uuid(), pg_temp.fp('e6b'), techu); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v + 3, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7', 'shortfallReason', 'x')),
    gen_random_uuid(), pg_temp.fp('e6c'), techu); raise exception 'stale version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, null, gen_random_uuid(), pg_temp.fp('e6d'), techu); raise exception 'null lines';
  exception when others then if sqlerrm not like '%AW_LINES_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, '[]'::jsonb, gen_random_uuid(), pg_temp.fp('e6e'), techu); raise exception 'missing line';
  exception when others then if sqlerrm not like '%AW_LINES_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, '["x"]'::jsonb, gen_random_uuid(), pg_temp.fp('e6f'), techu); raise exception 'scalar line';
  exception when others then if sqlerrm not like '%AW_LINE_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', 'abc', 'executedQuantity', '7')),
    gen_random_uuid(), pg_temp.fp('e6g'), techu); raise exception 'bad id';
  exception when others then if sqlerrm not like '%AW_LINE_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', 987654321, 'executedQuantity', '7')),
    gen_random_uuid(), pg_temp.fp('e6h'), techu); raise exception 'unknown line';
  exception when others then if sqlerrm not like '%AW_LINE_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', lid::text, 'executedQuantity', '7', 'price', '1.00')),
    gen_random_uuid(), pg_temp.fp('e6i'), techu); raise exception 'extra key';
  exception when others then if sqlerrm not like '%AW_LINE_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '10.01')),
    gen_random_uuid(), pg_temp.fp('e6j'), techu); raise exception 'over ordered';
  exception when others then if sqlerrm not like '%AW_QUANTITY_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '-1')),
    gen_random_uuid(), pg_temp.fp('e6k'), techu); raise exception 'negative';
  exception when others then if sqlerrm not like '%AW_QUANTITY_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7.001')),
    gen_random_uuid(), pg_temp.fp('e6l'), techu); raise exception 'three decimals';
  exception when others then if sqlerrm not like '%AW_QUANTITY_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', lid)),
    gen_random_uuid(), pg_temp.fp('e6m'), techu); raise exception 'missing quantity';
  exception when others then if sqlerrm not like '%AW_QUANTITY_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7')),
    gen_random_uuid(), pg_temp.fp('e6n'), techu); raise exception 'no reason';
  exception when others then if sqlerrm not like '%AW_SHORTFALL_REASON_REQUIRED%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7', 'shortfallReason', repeat('x', 501))),
    gen_random_uuid(), pg_temp.fp('e6o'), techu); raise exception 'long reason';
  exception when others then if sqlerrm not like '%AW_PAYLOAD_INVALID%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7', 'shortfallReason', 5)),
    gen_random_uuid(), pg_temp.fp('e6p'), techu); raise exception 'non-string reason';
  exception when others then if sqlerrm not like '%AW_LINE_INVALID%' then raise; end if; end;
  if (select executed_quantity from public.aw_request_lines where id = lid) is not null then raise exception 'failed report must not write'; end if;
  select count(*) into ev from public.aw_request_events where request_id = rid;
  select count(*) into au from public.audit_logs;
  res := public.aw_report_execution(rid, v,
    jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7', 'shortfallReason', 'المسار أقصر')), k, pg_temp.fp('e6'), techu);
  if res->>'status' <> 'execution_reported' or (res->>'version')::int <> v + 1 or res->>'nextAction' <> 'await_review' then raise exception 'reported %', res; end if;
  if (select count(*) from public.aw_request_events where request_id = rid) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1 then
    raise exception 'report must write one event and one audit row'; end if;
  if (select (executed_quantity, canceled_quantity) from public.aw_request_lines where id = lid) <> (7.00::numeric, 3.00::numeric) then raise exception 'line quantities'; end if;
  r2 := public.aw_report_execution(rid, v, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7', 'shortfallReason', 'المسار أقصر')), k, pg_temp.fp('e6'), techu);
  if r2->>'replayed' <> 'true' or (r2->>'version')::int <> v + 1 then raise exception 'report replay %', r2; end if;
  if (select count(*) from public.aw_execution_reports where request_id = rid) <> 1 then raise exception 'one report row'; end if;
  begin
    perform public.aw_cancel_request(rid, (res->>'version')::int, 'late', gen_random_uuid(), pg_temp.fp('e7'), acc);
    raise exception 'cancel after execution';
  exception when others then if sqlerrm not like '%AW_EXECUTED_CANNOT_CANCEL%' then raise; end if; end;
  begin perform public.aw_report_execution(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7', 'shortfallReason', 'x')),
    gen_random_uuid(), pg_temp.fp('e7b'), techu); raise exception 'report twice';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  -- review validations
  v := (res->>'version')::int;
  begin perform public.aw_review_execution(rid, v, 'approve', today, null, '', gen_random_uuid(), pg_temp.fp('e8a'), techu); raise exception 'technician reviewed';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.aw_review_execution(rid, null, 'approve', today, null, '', gen_random_uuid(), pg_temp.fp('e8b'), acc); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_review_execution(rid, v, 'bogus', today, null, '', gen_random_uuid(), pg_temp.fp('e8c'), acc); raise exception 'bad action';
  exception when others then if sqlerrm not like '%AW_ACTION_INVALID%' then raise; end if; end;
  begin perform public.aw_review_execution(rid, v, 'approve', today + 1, null, '', gen_random_uuid(), pg_temp.fp('e8d'), acc); raise exception 'future supply';
  exception when others then if sqlerrm not like '%AW_SUPPLY_DATE_INVALID%' then raise; end if; end;
  begin perform public.aw_review_execution(rid, v, 'approve', null, null, '', gen_random_uuid(), pg_temp.fp('e8e'), acc); raise exception 'null supply';
  exception when others then if sqlerrm not like '%AW_SUPPLY_DATE_INVALID%' then raise; end if; end;
  begin perform public.aw_review_execution(rid, v, 'return', null, null, 'x', gen_random_uuid(), pg_temp.fp('e8f'), acc); raise exception 'return without reason';
  exception when others then if sqlerrm not like '%AW_REASON_REQUIRED%' then raise; end if; end;
  begin perform public.aw_review_execution(rid, v, 'approve', today, null, repeat('x', 1001), gen_random_uuid(), pg_temp.fp('e8g'), acc); raise exception 'long note';
  exception when others then if sqlerrm not like '%AW_PAYLOAD_INVALID%' then raise; end if; end;
  -- return to the technician, who reports again (history keeps both reports)
  res := public.aw_review_execution(rid, v, 'return', null, null, 'الكمية غير واضحة', gen_random_uuid(), pg_temp.fp('e8h'), acc);
  if res->>'status' <> 'ready_to_execute' or (res->>'version')::int <> v + 1
     or (select executed_quantity from public.aw_request_lines where id = lid) is not null
     or (select canceled_quantity from public.aw_request_lines where id = lid) <> 0 then raise exception 'return %', res; end if;
  res := public.aw_report_execution(rid, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '7', 'shortfallReason', 'المسار أقصر')), gen_random_uuid(), pg_temp.fp('e8i'), tmu);
  if (select count(*) from public.aw_execution_reports where request_id = rid) <> 2 or (select max(report_no) from public.aw_execution_reports where request_id = rid) <> 2 then
    raise exception 'two reports'; end if;
  v := (res->>'version')::int;
  select count(*) into ev from public.aw_request_events where request_id = rid;
  select count(*) into au from public.audit_logs;
  res := public.aw_review_execution(rid, v, 'approve', today, null, 'مراجعة', gen_random_uuid(), pg_temp.fp('e8'), acc);
  if res->>'status' <> 'execution_approved' or res->>'finalGrossTotal' <> '72.45' or (res->>'version')::int <> v + 1 then raise exception 'R3-1 review %', res; end if;
  if (select count(*) from public.aw_request_events where request_id = rid) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1 then
    raise exception 'review must write one event and one audit row'; end if;
  if (select (final_net_total, final_vat_total, final_gross_total, supply_date) from public.aw_requests where id = rid) <> (63.00::numeric, 9.45::numeric, 72.45::numeric, today) then
    raise exception 'final totals'; end if;
  select * into f from public.finance_refunds where request_id = rid;
  if (f.amount, f.net_amount, f.vat_amount, f.payer, f.scope, f.status) <> (31.05, 27.00, 4.05, 'company'::text, 'partial'::text, 'approved'::text) then raise exception 'R3-1 refund %', f; end if;
  if (select amount from public.contractor_payables where request_id = rid) <> 63.00 then raise exception 'payable net 63.00'; end if;
  if 103.50 - f.amount <> (select final_gross_total from public.aw_requests where id = rid) then raise exception 'retained + refunded = paid'; end if;
  begin perform public.aw_review_execution(rid, (res->>'version')::int, 'approve', today, null, '', gen_random_uuid(), pg_temp.fp('e8j'), acc); raise exception 'review twice';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  insert into fx values ('req_r31', rid);

  -- The line price columns stay frozen; only quantities were writable.
  begin update public.aw_request_lines set line_net = 1.00, line_gross = 1.15, line_vat = 0.15 where id = lid; raise exception 'line price changed';
  exception when others then if sqlerrm not like '%AW_PRICE_LOCKED%' then raise; end if; end;

  -- No shortfall: executed = ordered approves with no refund; a reason sent for a full line is dropped.
  rid2 := pg_temp.fx_ready(item10, '4', 'f1');
  res := public.aw_report_execution(rid2, (select version from public.aw_requests where id = rid2),
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rid2), 'executedQuantity', '4.00', 'shortfallReason', 'ignored')),
    gen_random_uuid(), pg_temp.fp('f2'), techu);
  res := public.aw_review_execution(rid2, (res->>'version')::int, 'approve', today, today + 5, '', gen_random_uuid(), pg_temp.fp('f3'), acc);
  if res->>'finalGrossTotal' <> '46.00' or res->'refund' <> 'null'::jsonb or exists (select 1 from public.finance_refunds where request_id = rid2)
     or (select shortfall_reason from public.aw_request_lines where request_id = rid2) <> ''
     or (select invoice_due_date from public.aw_requests where id = rid2) is not null then raise exception 'full execution %', res; end if;

  -- Whole line not executed (executed 0) on an individual request: full refund, final 0.00.
  rid2 := pg_temp.fx_ready(item10, '4', 'f4');
  res := public.aw_report_execution(rid2, (select version from public.aw_requests where id = rid2),
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rid2), 'executedQuantity', '0', 'shortfallReason', 'العميل رفض')),
    gen_random_uuid(), pg_temp.fp('f5'), techu);
  res := public.aw_review_execution(rid2, (res->>'version')::int, 'approve', today, null, '', gen_random_uuid(), pg_temp.fp('f6'), acc);
  if res->>'finalGrossTotal' <> '0.00' or (select amount from public.finance_refunds where request_id = rid2) <> 46.00
     or (select status from public.contractor_payables where request_id = rid2) <> 'canceled' then raise exception 'line not executed %', res; end if;

  -- Integer-kind items cannot be partially executed; fractional quantities are refused.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', int_item, 'quantity', '3')),
    null, gen_random_uuid(), pg_temp.fp('f7'), techu);
  res := public.fin_record_contractor_collection((res->>'id')::bigint, (res->>'version')::int, res->>'grossTotal', now(), gen_random_uuid(), pg_temp.fp('f8'), techu);
  begin perform public.aw_report_execution((res->>'id')::bigint, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'executedQuantity', '2.5', 'shortfallReason', 'x')),
    gen_random_uuid(), pg_temp.fp('f9'), techu); raise exception 'fractional integer item';
  exception when others then if sqlerrm not like '%AW_QUANTITY_INVALID%' then raise; end if; end;

  -- Report is refused while a cancellation request is pending.
  rid2 := pg_temp.fx_ready(item10, '2', 'g1');
  res := public.aw_request_cancellation(rid2, (select version from public.aw_requests where id = rid2), 'العميل غير رأيه', gen_random_uuid(), pg_temp.fp('g2'), techu);
  begin perform public.aw_report_execution(rid2, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rid2), 'executedQuantity', '2')),
    gen_random_uuid(), pg_temp.fp('g3'), techu); raise exception 'report with cancellation requested';
  exception when others then if sqlerrm not like '%AW_CANCELLATION_REQUESTED%' then raise; end if; end;

  -- Two-line rounding: halala split between lines stays exact (retained + refunded = paid).
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', item10, 'quantity', '3.33'), jsonb_build_object('catalogItemId', int_item, 'quantity', '7')),
    null, gen_random_uuid(), pg_temp.fp('h1'), techu);
  rid2 := (res->>'id')::bigint;
  res := public.fin_record_contractor_collection(rid2, (res->>'version')::int, res->>'grossTotal', now(), gen_random_uuid(), pg_temp.fp('h2'), techu);
  res := public.aw_report_execution(rid2, (res->>'version')::int, (
    select jsonb_agg(jsonb_build_object('lineId', l.id, 'executedQuantity', case l.line_no when 1 then '1.11' else '5' end, 'shortfallReason', 'نقص') order by l.line_no)
      from public.aw_request_lines l where l.request_id = rid2), gen_random_uuid(), pg_temp.fp('h3'), techu);
  res := public.aw_review_execution(rid2, (res->>'version')::int, 'approve', today, null, '', gen_random_uuid(), pg_temp.fp('h4'), acc);
  select * into f from public.finance_refunds where request_id = rid2;
  if f.amount + (select final_gross_total from public.aw_requests where id = rid2) <> (select gross_total from public.aw_requests where id = rid2)
     or f.net_amount + (select final_net_total from public.aw_requests where id = rid2) <> (select net_total from public.aw_requests where id = rid2)
     or (select final_gross_total from public.aw_requests where id = rid2) <> (select sum((l.line_net - public.aw_share(l.line_net, l.canceled_quantity, l.ordered_quantity))
        + round((l.line_net - public.aw_share(l.line_net, l.canceled_quantity, l.ordered_quantity)) * l.vat_rate, 2)) from public.aw_request_lines l where l.request_id = rid2)
     or (select amount from public.contractor_payables where request_id = rid2) <> (select final_net_total from public.aw_requests where id = rid2) then
    raise exception 'two-line rounding % %', f, res; end if;

  -- R2-2: company approved 10 m with a discount, executed 7 -> invoice basis 7 m with its discount share.
  res := public.aw_submit_request(pg_temp.fx_order(), 'company',
    jsonb_build_array(jsonb_build_object('catalogItemId', (select id from fx where name = 'pipe'), 'quantity', '10', 'discountRequested', '100.00', 'discountReason', 'عقد')),
    null, gen_random_uuid(), pg_temp.fp('e9a'), techu);
  rc := (res->>'id')::bigint;
  res := public.aw_decide_pricing(rc, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'discount', 'approve')), '',
    gen_random_uuid(), pg_temp.fp('e9b'), acc);
  res := public.aw_assign_buyer(rc, (res->>'version')::int, company, branch, gen_random_uuid(), pg_temp.fp('e9c'), acc);
  res := public.aw_record_company_approval(rc, (res->>'version')::int, 'م. خالد', '1035.00', 'PO-R22', null, gen_random_uuid(), pg_temp.fp('e9d'), acc);
  lid2 := (select id from public.aw_request_lines where request_id = rc);
  res := public.aw_report_execution(rc, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', lid2, 'executedQuantity', '7', 'shortfallReason', 'ألغيت 3 أمتار قبل الإصدار')), gen_random_uuid(), pg_temp.fp('e9'), techu);
  begin
    perform public.aw_review_execution(rc, (res->>'version')::int, 'approve', today, null, '', gen_random_uuid(), pg_temp.fp('e10'), acc);
    raise exception 'company review without due date';
  exception when others then if sqlerrm not like '%AW_DUE_DATE_REQUIRED%' then raise; end if; end;
  begin
    perform public.aw_review_execution(rc, (res->>'version')::int, 'approve', today, today - 1, '', gen_random_uuid(), pg_temp.fp('e10b'), acc);
    raise exception 'due before supply';
  exception when others then if sqlerrm not like '%AW_DUE_DATE_REQUIRED%' then raise; end if; end;
  res := public.aw_review_execution(rc, (res->>'version')::int, 'approve', today, today + 30, '', gen_random_uuid(), pg_temp.fp('e11'), acc);
  if res->>'finalGrossTotal' <> '724.50' then raise exception 'R2-2 final gross %', res; end if;
  if not exists (select 1 from public.contractor_payables where request_id = rc and status = 'awaiting_funds' and amount = 630.00 and basis_gross = 724.50
      and basis_vat = 94.50 and original_amount = 630.00) then
    raise exception 'company payable awaiting funds 630.00'; end if;
  if exists (select 1 from public.finance_refunds where request_id = rc) then raise exception 'company has no refund before invoicing'; end if;
  if (select (final_net_total, final_vat_total, invoice_due_date) from public.aw_requests where id = rc) <> (630.00::numeric, 94.50::numeric, today + 30) then raise exception 'company finals'; end if;
  raise notice 'task11 execution: ok';
end;
$$;

-- Task 11 fix round 1
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  item10 bigint := (select id from fx where name = 'pipe10'); today date := (now() at time zone 'Asia/Riyadh')::date;
  rid bigint; res jsonb; lid bigint; f public.finance_refunds%rowtype;
begin
  -- 1. short note falls back to the default reason; full cancellation of all lines refunds with scope 'full'.
  rid := pg_temp.fx_ready(item10, '4', 'x1');
  lid := (select id from public.aw_request_lines where request_id = rid);
  res := public.aw_report_execution(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '3', 'shortfallReason', 'نقص')), gen_random_uuid(), pg_temp.fp('x2'), techu);
  res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', today, null, 'ok', gen_random_uuid(), pg_temp.fp('x3'), acc);
  select * into f from public.finance_refunds where request_id = rid;
  if f.reason <> 'execution shortfall' or f.scope <> 'partial' then raise exception 'short note reason %', f; end if;
  rid := pg_temp.fx_ready(item10, '4', 'x4');
  lid := (select id from public.aw_request_lines where request_id = rid);
  res := public.aw_report_execution(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '0', 'shortfallReason', 'رفض')), gen_random_uuid(), pg_temp.fp('x5'), techu);
  res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', today, null, 'مراجعة كاملة', gen_random_uuid(), pg_temp.fp('x6'), acc);
  select * into f from public.finance_refunds where request_id = rid;
  if f.scope <> 'full' or f.reason <> 'مراجعة كاملة' or f.amount <> 46.00 then raise exception 'full scope refund %', f; end if;
  -- (status stays execution_approved: no edge execution_reported > cancellation_pending_refund; reported as NEEDS_CONTEXT)
  if res->>'status' <> 'execution_approved' then raise exception 'status %', res; end if;

  -- 3. fractional ordered quantity accepts 2-decimal executed quantities.
  rid := pg_temp.fx_ready(item10, '3.50', 'x7');
  lid := (select id from public.aw_request_lines where request_id = rid);
  res := public.aw_report_execution(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', lid, 'executedQuantity', '2.25', 'shortfallReason', 'نقص')), gen_random_uuid(), pg_temp.fp('x8'), techu);
  if (select canceled_quantity from public.aw_request_lines where id = lid) <> 1.25 then raise exception 'fractional executed'; end if;

  -- 4. supply date cannot precede the price lock.
  begin
    perform public.aw_review_execution(rid, (res->>'version')::int, 'approve', today - 1, null, '', gen_random_uuid(), pg_temp.fp('x9'), acc);
    raise exception 'supply before lock';
  exception when others then if sqlerrm not like '%AW_SUPPLY_DATE_INVALID%' then raise; end if; end;
  raise notice 'task11 fix1: ok';
end;
$$;

-- Task 12: external invoice references, allocations, credit balance, quantity corrections, financial close
create function pg_temp.company_ready(p_item bigint, p_qty text, p_exec text default null) returns bigint language plpgsql as $f$
declare res jsonb; rid bigint;
  techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'company', jsonb_build_array(jsonb_build_object('catalogItemId', p_item, 'quantity', p_qty)),
    null, gen_random_uuid(), pg_temp.fp('cr' || random()), techu);
  rid := (res->>'id')::bigint;
  res := public.aw_assign_buyer(rid, (res->>'version')::int, (select id from fx where name = 'company'), null, gen_random_uuid(), pg_temp.fp('cr' || random()), acc);
  res := public.aw_record_company_approval(rid, (res->>'version')::int, 'ممثل', res->>'grossTotal', 'PO-' || rid, null, gen_random_uuid(), pg_temp.fp('cr' || random()), acc);
  res := public.aw_report_execution(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object(
    'lineId', (select id from public.aw_request_lines where request_id = rid), 'executedQuantity', coalesce(p_exec, p_qty), 'shortfallReason', 'لم ينفذ')),
    gen_random_uuid(), pg_temp.fp('cr' || random()), techu);
  res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', (now() at time zone 'Asia/Riyadh')::date,
    (now() at time zone 'Asia/Riyadh')::date + 30, '', gen_random_uuid(), pg_temp.fp('cr' || random()), acc);
  return rid;
end;
$f$;
create function pg_temp.invoice(p_request bigint, p_number text) returns bigint language sql as $f$
  select (public.aw_record_external_invoice(p_request, 'invoice', p_number, (now() at time zone 'Asia/Riyadh')::date,
    (select to_char(final_gross_total, 'FM9999999990.00') from public.aw_requests where id = p_request), null, null, null, '',
    gen_random_uuid(), pg_temp.fp(p_number), (select id from fx where name = 'acc'))->>'id')::bigint;
$f$;

do $$
declare acc bigint := (select id from fx where name = 'acc'); company bigint := (select id from fx where name = 'company');
  techu bigint := (select id from fx where name = 'techu');
  pipe bigint := (select id from fx where name = 'pipe'); item434 bigint; a bigint; b bigint; c bigint; i1 bigint; i2 bigint; i3 bigint; i4 bigint;
  t1 bigint; t2 bigint; t3 bigint; k uuid := gen_random_uuid(); res jsonb; today date := (now() at time zone 'Asia/Riyadh')::date;
  rc bigint; inv_rc bigint; corr bigint; cn_rc bigint; r31 bigint := (select id from fx where name = 'req_r31'); refund_r31 public.finance_refunds%rowtype;
  inv31 bigint; tout bigint; ev int; au int; fev int; rid bigint; v int; rf jsonb;
begin
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
    created_by_user_id, updated_by_user_id) values ('chk_434', 'بند 434.78', 'Item 434.78', 'قطعة', 'pc', 434.78, 'integer', 5, acc, acc) returning id into item434;
  a := pg_temp.company_ready(pipe, '1'); b := pg_temp.company_ready(pipe, '2'); c := pg_temp.company_ready(item434, '1');
  select count(*) into ev from public.aw_request_events where request_id = a;
  select count(*) into au from public.audit_logs;
  k := gen_random_uuid();
  res := public.aw_record_external_invoice(a, 'invoice', 'EXT-INV-115', today, '115.00', null, null, null, 'billing@example.test', k, pg_temp.fp('EXT-INV-115'), acc);
  i1 := (res->>'id')::bigint;
  if (select count(*) from public.aw_request_events where request_id = a) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1 then
    raise exception 'invoice reference must write one event and one audit row'; end if;
  if (public.aw_record_external_invoice(a, 'invoice', 'EXT-INV-115', today, '115.00', null, null, null, 'billing@example.test', k, pg_temp.fp('EXT-INV-115'), acc))->>'replayed' <> 'true'
     or (select count(*) from public.aw_external_invoices where request_id = a) <> 1 then raise exception 'invoice replay'; end if;
  i2 := pg_temp.invoice(b, 'EXT-INV-230'); i3 := pg_temp.invoice(c, 'EXT-INV-500');
  if public.aw_invoice_due(i3) <> 500.00 then raise exception '434.78 + 65.22 = 500.00'; end if;
  -- validation
  begin perform public.aw_record_external_invoice(a, 'invoice', 'EXT-INV-X', today, '114.99', null, null, null, '', gen_random_uuid(), pg_temp.fp('x'), acc);
    raise exception 'wrong invoice amount accepted';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_EXISTS%' then raise; end if; end;
  begin perform public.aw_record_external_invoice(a, 'invoice', 'EXT-INV-X', today, '115.00', null, null, null, '', gen_random_uuid(), pg_temp.fp('x2'), acc);
    raise exception 'second invoice accepted';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_EXISTS%' then raise; end if; end;
  rid := pg_temp.company_ready(pipe, '1');
  begin perform public.aw_record_external_invoice(rid, 'invoice', 'EXT-INV-BAD', today, '114.99', null, null, null, '', gen_random_uuid(), pg_temp.fp('x3'), acc);
    raise exception 'mismatched amount accepted';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH%' then raise; end if; end;
  begin perform public.aw_record_external_invoice(rid, 'invoice', 'EXT-INV-115', today, '115.00', null, null, null, '', gen_random_uuid(), pg_temp.fp('x4'), acc);
    raise exception 'duplicate number accepted';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_NUMBER_EXISTS%' then raise; end if; end;
  begin perform public.aw_record_external_invoice(rid, 'invoice', 'EXT-INV-F', today + 3, '115.00', null, null, null, '', gen_random_uuid(), pg_temp.fp('x5'), acc);
    raise exception 'future issue date accepted';
  exception when others then if sqlerrm not like '%AW_ISSUE_DATE_INVALID%' then raise; end if; end;
  begin perform public.aw_record_external_invoice(rid, 'invoice', 'EXT-INV-T', today, '115.00', null, null, null, '', gen_random_uuid(), pg_temp.fp('x6'), techu);
    raise exception 'technician recorded invoice';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.aw_record_external_invoice(rid, 'credit_note', 'EXT-CN-NO', today, '10.00', null, null, null, '', gen_random_uuid(), pg_temp.fp('x7'), acc);
    raise exception 'credit note without invoice';
  exception when others then if sqlerrm not like '%AW_PAYLOAD_INVALID%' or sqlstate <> 'P0001' then raise; end if; end;

  -- R2-7 then R2-6: 315 covers invoice 115 only; 200 stays as credit; later 200 credit + new 300 settle invoice 500.
  t1 := (public.fin_record_bank_transaction('in', current_date - 2, '315.00', 'CO-T1', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t1'), acc)->>'id')::bigint;
  select count(*) into fev from public.finance_events; select count(*) into au from public.audit_logs;
  res := public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '115.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', i1, 'amount', '115.00')), gen_random_uuid(), pg_temp.fp('al1'), acc);
  if (select count(*) from public.finance_events) <> fev + 1 or (select count(*) from public.audit_logs) <> au + 1 then
    raise exception 'allocation must write one event and one audit row'; end if;
  if public.aw_invoice_due(i1) <> 0 or public.fin_source_available('bank_transaction', t1) <> 200.00 then raise exception 'R2-7'; end if;
  if (select status from public.contractor_payables where request_id = a) <> 'ready' then raise exception 'R2-7 payable ready'; end if;
  if (select status from public.contractor_payables where request_id = b) <> 'awaiting_funds' then raise exception 'R2-7 others stay open'; end if;
  begin
    perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '200.00')),
      jsonb_build_array(jsonb_build_object('externalInvoiceId', i3, 'amount', '200.00')), gen_random_uuid(), pg_temp.fp('alp'), acc);
    raise exception 'partial invoice allocation';
  exception when others then if sqlerrm not like '%FIN_ALLOCATION_PARTIAL_INVOICE%' then raise; end if; end;
  begin
    perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '230.00')),
      jsonb_build_array(jsonb_build_object('externalInvoiceId', i2, 'amount', '230.00')), gen_random_uuid(), pg_temp.fp('alq'), acc);
    raise exception 'over-allocated source';
  exception when others then if sqlerrm not like '%FIN_ALLOCATION_EXCEEDS_SOURCE%' then raise; end if; end;
  begin
    perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '100.00')),
      jsonb_build_array(jsonb_build_object('externalInvoiceId', i1, 'amount', '100.00')), gen_random_uuid(), pg_temp.fp('alr'), acc);
    raise exception 'paid invoice allocated again';
  exception when others then if sqlerrm not like '%FIN_ALLOCATION_EXCEEDS_DUE%' then raise; end if; end;
  begin
    perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '200.00')),
      jsonb_build_array(jsonb_build_object('externalInvoiceId', i2, 'amount', '230.00')), gen_random_uuid(), pg_temp.fp('als'), acc);
    raise exception 'unbalanced';
  exception when others then if sqlerrm not like '%FIN_ALLOCATION_UNBALANCED%' then raise; end if; end;
  begin
    perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '100.00'),
        jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '100.00')),
      jsonb_build_array(jsonb_build_object('externalInvoiceId', i2, 'amount', '200.00')), gen_random_uuid(), pg_temp.fp('alt'), acc);
    raise exception 'duplicate source';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  begin
    perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '200.00')),
      jsonb_build_array(jsonb_build_object('externalInvoiceId', i3, 'amount', '200.00')), gen_random_uuid(), pg_temp.fp('alu'), techu);
    raise exception 'technician allocated';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  t2 := (public.fin_record_bank_transaction('in', current_date - 1, '300.00', 'CO-T2', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t2'), acc)->>'id')::bigint;
  res := public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t1, 'amount', '200.00'),
      jsonb_build_object('kind', 'bank_transaction', 'id', t2, 'amount', '300.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', i3, 'amount', '500.00')), gen_random_uuid(), pg_temp.fp('al2'), acc);
  if public.aw_invoice_due(i3) <> 0 or public.fin_source_available('bank_transaction', t1) <> 0 or public.fin_source_available('bank_transaction', t2) <> 0 then
    raise exception 'R2-6'; end if;
  if not exists (select 1 from public.finance_bank_transactions where id = t1 and amount = 315.00 and value_date = current_date - 2)
     or not exists (select 1 from public.finance_bank_transactions where id = t2 and amount = 300.00 and value_date = current_date - 1) then
    raise exception 'R2-6 bank lines keep their amounts and dates'; end if;
  if (select status from public.contractor_payables where request_id = c) <> 'ready' then raise exception 'R2-6 payable ready'; end if;

  -- R2-5: one transfer 345 for invoices 115 and 230 -> one bank line, two allocations; the replay keeps balances.
  i4 := pg_temp.invoice(pg_temp.company_ready(pipe, '1'), 'EXT-INV-115-B');
  t3 := (public.fin_record_bank_transaction('in', current_date, '345.00', 'CO-T3', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t3'), acc)->>'id')::bigint;
  k := gen_random_uuid();
  res := public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t3, 'amount', '345.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', i4, 'amount', '115.00'), jsonb_build_object('externalInvoiceId', i2, 'amount', '230.00')),
    k, pg_temp.fp('al3'), acc);
  res := public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t3, 'amount', '345.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', i4, 'amount', '115.00'), jsonb_build_object('externalInvoiceId', i2, 'amount', '230.00')),
    k, pg_temp.fp('al3'), acc);
  if res->>'replayed' <> 'true' or (select count(*) from public.finance_allocations where allocation_group = (res->>'allocationGroup')::uuid) <> 2
     or public.fin_source_available('bank_transaction', t3) <> 0 then raise exception 'R2-5'; end if;

  -- R3-4: a consumed credit cannot be refunded; an unused balance can, once, up to what is available.
  begin
    perform public.fin_approve_credit_refund('bank_transaction', t1, '1.00', 'طلب العميل', gen_random_uuid(), pg_temp.fp('r34'), acc);
    raise exception 'R3-4 refunded consumed credit';
  exception when others then if sqlerrm not like '%FIN_REFUND_EXCEEDS_AVAILABLE%' then raise; end if; end;
  t1 := (public.fin_record_bank_transaction('in', current_date, '90.00', 'CO-T4', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t4'), acc)->>'id')::bigint;
  begin
    perform public.fin_approve_credit_refund('bank_transaction', t1, '90.00', 'x', gen_random_uuid(), pg_temp.fp('r34b'), acc);
    raise exception 'short reason';
  exception when others then if sqlerrm not like '%AW_REASON_REQUIRED%' then raise; end if; end;
  rf := public.fin_approve_credit_refund('bank_transaction', t1, '60.00', 'طلب العميل', gen_random_uuid(), pg_temp.fp('r34c'), acc);
  if rf->>'scope' <> 'credit_balance' or rf->>'status' <> 'approved' or public.fin_source_available('bank_transaction', t1) <> 30.00 then raise exception 'credit refund %', rf; end if;
  begin
    perform public.fin_approve_credit_refund('bank_transaction', t1, '30.01', 'طلب العميل', gen_random_uuid(), pg_temp.fp('r34d'), acc);
    raise exception 'refund above available';
  exception when others then if sqlerrm not like '%FIN_REFUND_EXCEEDS_AVAILABLE%' then raise; end if; end;

  -- Company correction after invoicing: 10 units executed, one corrected (R3-1 shape on the company invoice; R3-2 over-correction refused).
  rc := pg_temp.company_ready(pipe, '10');
  begin
    perform public.aw_record_quantity_correction(rc, (select version from public.aw_requests where id = rc),
      jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rc), 'quantity', '1')),
      'نقص متر', gen_random_uuid(), pg_temp.fp('qc0'), acc);
    raise exception 'correction before invoice';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_REQUIRED%' then raise; end if; end;
  inv_rc := pg_temp.invoice(rc, 'EXT-INV-RC');
  if public.aw_invoice_due(inv_rc) <> 1150.00 then raise exception 'rc invoice due'; end if;
  select count(*) into ev from public.aw_request_events where request_id = rc; select count(*) into au from public.audit_logs;
  v := (select version from public.aw_requests where id = rc);
  res := public.aw_record_quantity_correction(rc, v,
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rc), 'quantity', '1')),
    'نقص متر بعد الإصدار', gen_random_uuid(), pg_temp.fp('qc1'), acc);
  corr := (res->>'correctionId')::bigint;
  if res->>'grossAmount' <> '115.00' or (res->>'version')::int <> v + 1 or res->>'finalGrossTotal' <> '1035.00' then raise exception 'correction amount %', res; end if;
  if (select count(*) from public.aw_request_events where request_id = rc) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1 then
    raise exception 'correction must write one event and one audit row'; end if;
  if (select amount from public.contractor_payables where request_id = rc) <> 900.00 then raise exception 'payable follows the net correction'; end if;
  begin
    perform public.aw_record_quantity_correction(rc, (select version from public.aw_requests where id = rc),
      jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rc), 'quantity', '10')),
      'again', gen_random_uuid(), pg_temp.fp('qc2'), acc);
    raise exception 'R3-2 over-correction';
  exception when others then if sqlerrm not like '%AW_QUANTITY_ALREADY_CORRECTED%' then raise; end if; end;
  begin
    perform public.aw_record_quantity_correction(rc, (select version from public.aw_requests where id = rc),
      jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rc), 'quantity', '1')),
      'تقني', gen_random_uuid(), pg_temp.fp('qc3'), techu);
    raise exception 'technician corrected';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin
    perform public.aw_record_external_invoice(rc, 'credit_note', 'EXT-CN-BAD', today, '114.99', inv_rc, null, corr, '', gen_random_uuid(), pg_temp.fp('cn0'), acc);
    raise exception 'credit note with another amount';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH%' then raise; end if; end;
  begin
    perform public.aw_close_request(rc, (select version from public.aw_requests where id = rc), gen_random_uuid(), pg_temp.fp('cl-rc0'), acc);
    raise exception 'closed with the correction credit note missing';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_TOTAL_MISMATCH%' then raise; end if; end;
  cn_rc := (public.aw_record_external_invoice(rc, 'credit_note', 'EXT-CN-RC', today, '115.00', inv_rc, null, corr, '',
    gen_random_uuid(), pg_temp.fp('cn1'), acc)->>'id')::bigint;
  if public.aw_invoice_due(inv_rc) <> 1035.00 then raise exception 'credit note reduced the open invoice'; end if;
  begin
    perform public.aw_record_external_invoice(rc, 'credit_note', 'EXT-CN-RC2', today, '115.00', inv_rc, null, corr, '', gen_random_uuid(), pg_temp.fp('cn1b'), acc);
    raise exception 'second credit note for one correction';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_CREDIT_NOTE_EXISTS%' then raise; end if; end;
  begin
    perform public.aw_close_request(rc, (select version from public.aw_requests where id = rc), gen_random_uuid(), pg_temp.fp('cl-rc1'), acc);
    raise exception 'closed with an unpaid invoice';
  exception when others then if sqlerrm not like '%AW_INVOICE_UNPAID%' then raise; end if; end;
  t2 := (public.fin_record_bank_transaction('in', current_date, '1035.00', 'CO-T5', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t5'), acc)->>'id')::bigint;
  perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t2, 'amount', '1035.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', inv_rc, 'amount', '1035.00')), gen_random_uuid(), pg_temp.fp('al-rc'), acc);
  res := public.aw_close_request(rc, (select version from public.aw_requests where id = rc), gen_random_uuid(), pg_temp.fp('cl-rc2'), acc);
  if res->>'status' <> 'closed' then raise exception 'company close %', res; end if;
  if (select status from public.contractor_payables where request_id = rc) <> 'ready' then raise exception 'payout is not a close condition'; end if;

  -- A credit note raised after the invoice was paid becomes a credit balance that can be refunded.
  rid := pg_temp.company_ready(pipe, '2');
  inv_rc := pg_temp.invoice(rid, 'EXT-INV-PAID');
  t2 := (public.fin_record_bank_transaction('in', current_date, '230.00', 'CO-T6', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('t6'), acc)->>'id')::bigint;
  perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t2, 'amount', '230.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', inv_rc, 'amount', '230.00')), gen_random_uuid(), pg_temp.fp('al-p'), acc);
  res := public.aw_record_quantity_correction(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rid), 'quantity', '1')),
    'نقص', gen_random_uuid(), pg_temp.fp('qp1'), acc);
  cn_rc := (public.aw_record_external_invoice(rid, 'credit_note', 'EXT-CN-PAID', today, '115.00', inv_rc, null, (res->>'correctionId')::bigint, '',
    gen_random_uuid(), pg_temp.fp('qp2'), acc)->>'id')::bigint;
  if public.fin_source_available('credit_note', cn_rc) <> 115.00 or public.aw_invoice_due(inv_rc) <> 0 then raise exception 'credit balance'; end if;
  rf := public.fin_approve_credit_refund('credit_note', cn_rc, '100.00', 'استرداد الرصيد', gen_random_uuid(), pg_temp.fp('qp3'), acc);
  if rf->>'scope' <> 'credit_balance' or public.fin_source_available('credit_note', cn_rc) <> 15.00 then raise exception 'credit note refund %', rf; end if;
  begin
    perform public.fin_approve_credit_refund('credit_note', cn_rc, '20.00', 'استرداد', gen_random_uuid(), pg_temp.fp('qp4'), acc);
    raise exception 'credit note over-refunded';
  exception when others then if sqlerrm not like '%FIN_REFUND_EXCEEDS_AVAILABLE%' then raise; end if; end;
  res := public.aw_close_request(rid, (select version from public.aw_requests where id = rid), gen_random_uuid(), pg_temp.fp('qp5'), acc);
  if res->>'status' <> 'closed' then raise exception 'close with credit balance %', res; end if;

  -- Close: individual R3-1 request needs invoice 103.50, credit note 31.05 and the executed refund.
  begin
    perform public.aw_close_request(r31, (select version from public.aw_requests where id = r31), gen_random_uuid(), pg_temp.fp('cl0'), acc);
    raise exception 'closed without reference';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_REQUIRED%' then raise; end if; end;
  begin
    perform public.aw_close_request(r31, (select version from public.aw_requests where id = r31), gen_random_uuid(), pg_temp.fp('cl0t'), techu);
    raise exception 'technician closed';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  inv31 := (public.aw_record_external_invoice(r31, 'invoice', 'EXT-INV-R31', today, '103.50', null, null, null, '',
    gen_random_uuid(), pg_temp.fp('i31'), acc)->>'id')::bigint;
  begin
    perform public.aw_close_request(r31, (select version from public.aw_requests where id = r31), gen_random_uuid(), pg_temp.fp('cl1'), acc);
    raise exception 'closed with mismatched references';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_TOTAL_MISMATCH%' then raise; end if; end;
  select * into refund_r31 from public.finance_refunds where request_id = r31;
  perform public.aw_record_external_invoice(r31, 'credit_note', 'EXT-CN-R31', today, '31.05', inv31, refund_r31.id, null, '',
    gen_random_uuid(), pg_temp.fp('cn31'), acc);
  begin
    perform public.aw_close_request(r31, (select version from public.aw_requests where id = r31), gen_random_uuid(), pg_temp.fp('cl2'), acc);
    raise exception 'closed with pending refund';
  exception when others then if sqlerrm not like '%AW_REFUND_PENDING%' then raise; end if; end;
  tout := (public.fin_record_bank_transaction('out', current_date, '31.05', 'RF-R31', 'customer', 'customer_refund', null, null, null,
    gen_random_uuid(), pg_temp.fp('o31'), acc)->>'id')::bigint;
  perform public.fin_execute_company_refund(refund_r31.id, refund_r31.version, tout, gen_random_uuid(), pg_temp.fp('x31'), acc);
  res := public.aw_close_request(r31, (select version from public.aw_requests where id = r31), gen_random_uuid(), pg_temp.fp('cl3'), acc);
  if res->>'status' <> 'closed' then raise exception 'close %', res; end if;
  begin
    perform public.aw_close_request(r31, (res->>'version')::int, gen_random_uuid(), pg_temp.fp('cl4'), acc);
    raise exception 'closed twice';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  raise notice 'task12 billing: ok';
end;
$$;

-- Task 12: zero-supply requests close without an external invoice (every line canceled)
do $$
declare acc bigint := (select id from fx where name = 'acc'); techu bigint := (select id from fx where name = 'techu');
  pipe bigint := (select id from fx where name = 'pipe'); rid bigint; res jsonb; f public.finance_refunds%rowtype; tout bigint; today date := (now() at time zone 'Asia/Riyadh')::date;
  inv bigint;
begin
  -- Company: no receipt, no payable, no invoice.
  rid := pg_temp.company_ready(pipe, '2', '0');
  if (select final_gross_total from public.aw_requests where id = rid) <> 0 then raise exception 'zero supply final'; end if;
  if exists (select 1 from public.contractor_payables where request_id = rid) then raise exception 'zero supply has no payable'; end if;
  begin
    perform public.aw_record_external_invoice(rid, 'invoice', 'EXT-INV-ZERO', today, '0.00', null, null, null, '', gen_random_uuid(), pg_temp.fp('z0'), acc);
    raise exception 'zero invoice accepted';
  exception when others then if sqlerrm not like '%AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH%' then raise; end if; end;
  res := public.aw_close_request(rid, (select version from public.aw_requests where id = rid), gen_random_uuid(), pg_temp.fp('z1'), acc);
  if res->>'status' <> 'closed' then raise exception 'company zero-supply close %', res; end if;
  if (select count(*) from public.aw_external_invoices where request_id = rid) <> 0 then raise exception 'no external invoice was needed'; end if;

  -- Individual: paid by direct transfer, nothing executed, full refund must be executed first.
  rid := pg_temp.fx_paid('zs1', 'direct');
  res := public.aw_report_execution(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rid), 'executedQuantity', '0', 'shortfallReason', 'رفض العميل')),
    gen_random_uuid(), pg_temp.fp('z2'), techu);
  res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', today, null, 'لم ينفذ', gen_random_uuid(), pg_temp.fp('z3'), acc);
  if res->>'finalGrossTotal' <> '0.00' then raise exception 'zero final %', res; end if;
  select * into f from public.finance_refunds where request_id = rid;
  begin
    perform public.aw_close_request(rid, (select version from public.aw_requests where id = rid), gen_random_uuid(), pg_temp.fp('z4'), acc);
    raise exception 'closed with pending refund';
  exception when others then if sqlerrm not like '%AW_REFUND_PENDING%' then raise; end if; end;
  tout := (public.fin_record_bank_transaction('out', current_date, '115.00', 'RF-ZS1', 'customer', 'customer_refund', null, null, null,
    gen_random_uuid(), pg_temp.fp('z5'), acc)->>'id')::bigint;
  perform public.fin_execute_company_refund(f.id, f.version, tout, gen_random_uuid(), pg_temp.fp('z6'), acc);
  res := public.aw_close_request(rid, (select version from public.aw_requests where id = rid), gen_random_uuid(), pg_temp.fp('z7'), acc);
  if res->>'status' <> 'closed' or (select count(*) from public.aw_external_invoices where request_id = rid) <> 0 then raise exception 'individual zero-supply close %', res; end if;
  raise notice 'task12 zero supply: ok';
end;
$$;

-- Task 12 fix round 1: correction basis follows the external credit note; allocation targets company invoices; close needs a verified receipt
do $$
declare acc bigint := (select id from fx where name = 'acc'); company bigint := (select id from fx where name = 'company');
  techu bigint := (select id from fx where name = 'techu'); today date := (now() at time zone 'Asia/Riyadh')::date;
  it1 bigint; it2 bigint; rid bigint; inv bigint; res jsonb; lid bigint; t bigint; fnet0 numeric; fgross0 numeric; corr bigint; v int;
begin
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
    created_by_user_id, updated_by_user_id) values ('chk_1001', 'بند', 'Item', 'م', 'm', 10.01, 'decimal', 50, acc, acc) returning id into it1;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
    created_by_user_id, updated_by_user_id) values ('chk_1002', 'بند', 'Item', 'م', 'm', 10.02, 'decimal', 50, acc, acc) returning id into it2;
  -- 10.01 x 10, correct 1: net 10.01, vat 1.50, gross 11.51.
  rid := pg_temp.company_ready(it1, '10'); inv := pg_temp.invoice(rid, 'EXT-INV-1001'); lid := (select id from public.aw_request_lines where request_id = rid);
  res := public.aw_record_quantity_correction(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', lid, 'quantity', '1')), 'نقص', gen_random_uuid(), pg_temp.fp('fx1'), acc);
  if res->>'grossAmount' <> '11.51' or res->>'netAmount' <> '10.01' or res->>'vatAmount' <> '1.50' then raise exception 'correction 10.01 %', res; end if;
  -- 10.02 x 2, correct 1: 11.52.
  rid := pg_temp.company_ready(it2, '2'); inv := pg_temp.invoice(rid, 'EXT-INV-1002'); lid := (select id from public.aw_request_lines where request_id = rid);
  res := public.aw_record_quantity_correction(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', lid, 'quantity', '1')), 'نقص', gen_random_uuid(), pg_temp.fp('fx2'), acc);
  if res->>'grossAmount' <> '11.52' then raise exception 'correction 10.02 %', res; end if;
  -- Partly canceled at review (8 of 10), then corrected 3: cumulative net = share(5) - share(2); credit note and close succeed.
  rid := pg_temp.company_ready(it1, '10', '8'); inv := pg_temp.invoice(rid, 'EXT-INV-1003'); lid := (select id from public.aw_request_lines where request_id = rid);
  select final_net_total, final_gross_total into fnet0, fgross0 from public.aw_requests where id = rid;
  res := public.aw_record_quantity_correction(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', lid, 'quantity', '3')), 'نقص', gen_random_uuid(), pg_temp.fp('fx3'), acc);
  if (res->>'netAmount')::numeric <> public.aw_share(100.10, 5, 10) - public.aw_share(100.10, 2, 10) or res->>'netAmount' <> '30.03'
     or res->>'grossAmount' <> '34.53' then raise exception 'cumulative correction %', res; end if;
  if (select final_net_total from public.aw_requests where id = rid) <> fnet0 - 30.03
     or (select final_gross_total from public.aw_requests where id = rid) <> fgross0 - 34.53
     or (select final_gross_total - final_net_total - final_vat_total from public.aw_requests where id = rid) <> 0 then raise exception 'final totals after correction'; end if;
  perform public.aw_record_external_invoice(rid, 'credit_note', 'EXT-CN-1003', today, '34.53', inv, null, (res->>'correctionId')::bigint, '',
    gen_random_uuid(), pg_temp.fp('fx3b'), acc);
  t := (public.fin_record_bank_transaction('in', current_date, public.aw_invoice_due(inv)::text, 'CO-FX3', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('fx3c'), acc)->>'id')::bigint;
  perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t, 'amount', to_char(public.aw_invoice_due(inv), 'FM9999999990.00'))),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', inv, 'amount', to_char(public.aw_invoice_due(inv), 'FM9999999990.00'))), gen_random_uuid(), pg_temp.fp('fx3d'), acc);
  res := public.aw_close_request(rid, (select version from public.aw_requests where id = rid), gen_random_uuid(), pg_temp.fp('fx3e'), acc);
  if res->>'status' <> 'closed' then raise exception 'close after cumulative correction %', res; end if;

  -- Allocation targets company invoices only.
  rid := pg_temp.fx_paid('rj1', 'direct');
  inv := (public.aw_record_external_invoice(rid, 'invoice', 'EXT-INV-IND', today, '115.00', null, null, null, '', gen_random_uuid(), pg_temp.fp('fx4'), acc)->>'id')::bigint;
  t := (public.fin_record_bank_transaction('in', current_date, '115.00', 'CO-FX4', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('fx4b'), acc)->>'id')::bigint;
  begin
    perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t, 'amount', '115.00')),
      jsonb_build_array(jsonb_build_object('externalInvoiceId', inv, 'amount', '115.00')), gen_random_uuid(), pg_temp.fp('fx4c'), acc);
    raise exception 'allocated to an individual invoice';
  exception when others then if sqlerrm not like '%FIN_INVOICE_NOT_FOUND%' then raise; end if; end;

  -- Individual request whose receipt is only recorded cannot close.
  rid := pg_temp.fx_paid('rj2', 'custody');
  res := public.aw_report_execution(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rid), 'executedQuantity', '1')),
    gen_random_uuid(), pg_temp.fp('fx5'), techu);
  res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', today, null, '', gen_random_uuid(), pg_temp.fp('fx5b'), acc);
  perform public.aw_record_external_invoice(rid, 'invoice', 'EXT-INV-REC', today, '115.00', null, null, null, '', gen_random_uuid(), pg_temp.fp('fx5c'), acc);
  begin
    perform public.aw_close_request(rid, (select version from public.aw_requests where id = rid), gen_random_uuid(), pg_temp.fp('fx5d'), acc);
    raise exception 'closed with a recorded receipt';
  exception when others then if sqlerrm not like '%AW_RECEIPT_NOT_VERIFIED%' then raise; end if; end;
  raise notice 'task12 fix1: ok';
end;
$$;

-- Task 13: payout batches, rule-7 confirmation, receivable offsets
create function pg_temp.paid_individual(p_qty text) returns bigint language plpgsql as $f$
declare res jsonb; rid bigint; txn bigint;
  techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object(
    'catalogItemId', (select id from fx where name = 'pipe'), 'quantity', p_qty)), null, gen_random_uuid(), pg_temp.fp('pi' || random()), techu);
  rid := (res->>'id')::bigint;
  perform public.fin_record_contractor_collection(rid, (res->>'version')::int, res->>'grossTotal', now(), gen_random_uuid(), pg_temp.fp('pi' || random()), techu);
  txn := (public.fin_record_bank_transaction('in', current_date, res->>'grossTotal', 'RMT-' || rid, 'tm', 'contractor_remittance', null,
    (select id from fx where name = 'tm'), null, gen_random_uuid(), pg_temp.fp('pi' || random()), acc)->>'id')::bigint;
  perform public.fin_match_contractor_remittance(txn, rid, gen_random_uuid(), pg_temp.fp('pi' || random()), acc);
  return rid;
end;
$f$;
create function pg_temp.payout_out(p_amount text, p_ref text) returns bigint language sql as $f$
  select (public.fin_record_bank_transaction('out', current_date, p_amount, p_ref, 'tm', 'contractor_payout', null,
    (select id from fx where name = 'tm'), null, gen_random_uuid(), pg_temp.fp(p_ref), (select id from fx where name = 'acc'))->>'id')::bigint;
$f$;

do $$
declare acc bigint := (select id from fx where name = 'acc'); acc2 bigint := (select id from fx where name = 'acc2');
  own bigint := (select id from fx where name = 'own'); tm bigint := (select id from fx where name = 'tm'); techu bigint := (select id from fx where name = 'techu');
  x bigint; y bigint; z bigint; w bigint; px bigint; py bigint; pz bigint; pw bigint; b jsonb; b2 jsonb; recv public.contractor_receivables%rowtype; res jsonb;
  t_bad bigint; t1 bigint; k uuid := gen_random_uuid(); ev int; au int; ev_before int; au_before int; replayed jsonb;
begin
  x := pg_temp.paid_individual('2'); y := pg_temp.paid_individual('1');
  px := (select id from public.contractor_payables where request_id = x); py := (select id from public.contractor_payables where request_id = y);
  select count(*) into ev_before from public.finance_events; select count(*) into au_before from public.audit_logs;
  b := public.fin_create_payout_batch(tm, array[px, py], '[]', k, pg_temp.fp('pb1'), acc);
  if b->>'transferAmount' <> '300.00' or b->>'itemsTotal' <> '300.00' then raise exception 'batch total %', b; end if;
  select count(*) into ev from public.finance_events; select count(*) into au from public.audit_logs;
  if ev <> ev_before + 1 or au <> au_before + 1 then raise exception 'one event and one audit row per create'; end if;
  replayed := public.fin_create_payout_batch(tm, array[px, py], '[]', k, pg_temp.fp('pb1'), acc);
  if replayed->>'replayed' <> 'true' or (replayed->>'id') <> (b->>'id') or (select count(*) from public.contractor_payout_batches where id >= (b->>'id')::bigint) <> 1 then
    raise exception 'create replay'; end if;
  if (select count(*) from public.contractor_payables where id in (px, py) and status = 'in_batch') <> 2 then raise exception 'in_batch'; end if;
  -- A payable already in a batch cannot enter another.
  begin
    perform public.fin_create_payout_batch(tm, array[px], '[]', gen_random_uuid(), pg_temp.fp('pb1x'), acc);
    raise exception 'payable reused';
  exception when others then if sqlerrm not like '%FIN_PAYABLE_NOT_READY%' then raise; end if; end;
  -- Draft batch blocks a reduction until it is canceled.
  begin
    perform public.aw_cancel_request(y, (select version from public.aw_requests where id = y), 'test', gen_random_uuid(), pg_temp.fp('pb2'), acc);
    raise exception 'reduced a payable in a draft batch';
  exception when others then if sqlerrm not like '%FIN_PAYABLE_IN_DRAFT_BATCH%' then raise; end if; end;
  t_bad := pg_temp.payout_out('299.99', 'PO-BAD');
  t1 := pg_temp.payout_out('300.00', 'PO-1');
  begin
    perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, t_bad, gen_random_uuid(), pg_temp.fp('pb3'), acc2);
    raise exception 'mismatched transfer';
  exception when others then if sqlerrm not like '%FIN_BATCH_TOTAL_MISMATCH%' then raise; end if; end;
  -- Null-safe version: a null expected version never passes.
  begin
    perform public.fin_confirm_payout_transfer((b->>'id')::bigint, null, t1, gen_random_uuid(), pg_temp.fp('pb3n'), acc2);
    raise exception 'null version accepted';
  exception when others then if sqlerrm not like '%FIN_PAYLOAD_INVALID%' then raise; end if; end;
  -- Rule 7, two accountants: the creator cannot confirm.
  begin
    perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, t1, gen_random_uuid(), pg_temp.fp('pb4'), acc);
    raise exception 'creator confirmed with a second accountant available';
  exception when others then if sqlerrm not like '%FIN_SECOND_CONFIRMATION_REQUIRED%' then raise; end if; end;
  select count(*) into ev_before from public.finance_events; select count(*) into au_before from public.audit_logs;
  res := public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, t1, gen_random_uuid(), pg_temp.fp('pb5'), acc2);
  select count(*) into ev from public.finance_events; select count(*) into au from public.audit_logs;
  if ev <> ev_before + 1 or au <> au_before + 1 then raise exception 'one event and one audit row per confirm'; end if;
  if res->>'status' <> 'transferred' or (select count(*) from public.contractor_payables where id in (px, py) and status = 'paid') <> 2 then raise exception 'payables paid'; end if;
  -- The bank line cannot be reused by another batch.
  w := pg_temp.paid_individual('3'); pw := (select id from public.contractor_payables where request_id = w);
  b2 := public.fin_create_payout_batch(tm, array[pw], '[]', gen_random_uuid(), pg_temp.fp('pb6'), acc);
  begin
    perform public.fin_confirm_payout_transfer((b2->>'id')::bigint, (b2->>'version')::int, t1, gen_random_uuid(), pg_temp.fp('pb7'), acc2);
    raise exception 'bank line reused';
  exception when others then if sqlerrm not like '%FIN_SOURCE_ALREADY_USED%' then raise; end if; end;
  -- Cancel a draft batch: payable returns to ready and can be batched again.
  res := public.fin_cancel_payout_batch((b2->>'id')::bigint, (b2->>'version')::int, 'wrong contractor', gen_random_uuid(), pg_temp.fp('pb8'), acc);
  if res->>'status' <> 'canceled' or (select status from public.contractor_payables where id = pw) <> 'ready' then raise exception 'cancel batch %', res; end if;
  begin
    perform public.fin_cancel_payout_batch((b->>'id')::bigint, (res->>'version')::int, 'too late', gen_random_uuid(), pg_temp.fp('pb9'), acc);
    raise exception 'canceled a transferred batch';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' and sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  b2 := public.fin_create_payout_batch(tm, array[pw], '[]', gen_random_uuid(), pg_temp.fp('pb10'), acc);
  res := public.fin_cancel_payout_batch((b2->>'id')::bigint, (b2->>'version')::int, 'again', gen_random_uuid(), pg_temp.fp('pb11'), acc);
  -- A canceled batch cannot be confirmed.
  begin
    perform public.fin_confirm_payout_transfer((b2->>'id')::bigint, (res->>'version')::int, pg_temp.payout_out('300.00', 'PO-CXL'), gen_random_uuid(), pg_temp.fp('pb12'), acc2);
    raise exception 'confirmed a canceled batch';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  -- Unknown receivable in an offset list.
  begin
    perform public.fin_create_payout_batch(tm, array[pw], '[{"receivableId":"999999999","amount":"1.00"}]', gen_random_uuid(), pg_temp.fp('pb13'), acc);
    raise exception 'unknown receivable accepted';
  exception when others then if sqlerrm not like '%FIN_RECEIVABLE_NOT_FOUND%' then raise; end if; end;

  -- R3-6: one line of X canceled after the combined payout -> receivable for X's net share only; Y stays paid.
  res := public.aw_report_execution(x, (select version from public.aw_requests where id = x), jsonb_build_array(jsonb_build_object(
    'lineId', (select id from public.aw_request_lines where request_id = x), 'executedQuantity', '1', 'shortfallReason', 'متر واحد يكفي')),
    gen_random_uuid(), pg_temp.fp('r36a'), techu);
  res := public.aw_review_execution(x, (res->>'version')::int, 'approve', current_date, null, '', gen_random_uuid(), pg_temp.fp('r36b'), acc);
  select * into recv from public.contractor_receivables where request_id = x;
  if recv.amount <> 100.00 or recv.status <> 'open' then raise exception 'R3-6 receivable %', recv; end if;
  if exists (select 1 from public.contractor_receivables where request_id = y) then raise exception 'R3-6 other request untouched'; end if;
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('bank_proof', 'finance/bank_proof/1/00000000-0000-4000-8000-000000000001/' || repeat('a', 64) || '.pdf', 'p.pdf', 'application/pdf', 10, repeat('a', 64), acc);
  begin
    perform public.fin_record_installation_offset(recv.id, '40.00', 'INST-PAY-2026-12-01', (select max(id) from public.finance_files), gen_random_uuid(), pg_temp.fp('r36c0'), acc);
    raise exception 'wrong evidence purpose accepted';
  exception when others then if sqlerrm not like '%FIN_FILE_INVALID%' then raise; end if; end;
  res := public.fin_record_installation_offset(recv.id, '40.00', 'INST-PAY-2026-12-01', null, gen_random_uuid(), pg_temp.fp('r36c'), acc);
  if (select status from public.contractor_receivables where id = recv.id) <> 'partially_offset' or res->>'remaining' <> '60.00' then raise exception 'manual offset %', res; end if;
  begin
    perform public.fin_record_installation_offset(recv.id, '60.01', 'INST-PAY-2026-12-02', null, gen_random_uuid(), pg_temp.fp('r36d'), acc);
    raise exception 'offset above remaining';
  exception when others then if sqlerrm not like '%FIN_OFFSET_EXCEEDS_RECEIVABLE%' then raise; end if; end;
  -- A draft batch reserves balance but does not change the receivable status; cancel restores the balance.
  b2 := public.fin_create_payout_batch(tm, array[pw], jsonb_build_array(jsonb_build_object('receivableId', recv.id, 'amount', '60.00')),
    gen_random_uuid(), pg_temp.fp('r36e'), acc);
  if b2->>'transferAmount' <> '240.00' or public.fin_receivable_remaining(recv.id) <> 0 or (select status from public.contractor_receivables where id = recv.id) <> 'partially_offset' then
    raise exception 'draft offset reserve %', b2; end if;
  res := public.fin_cancel_payout_batch((b2->>'id')::bigint, (b2->>'version')::int, 'release reserve', gen_random_uuid(), pg_temp.fp('r36f'), acc);
  if public.fin_receivable_remaining(recv.id) <> 60.00 then raise exception 'reserve not released'; end if;

  -- R3-7: full cancel after payout -> customer refunded in full, contractor owes the paid net, offset from a later AW batch.
  z := pg_temp.paid_individual('1'); pz := (select id from public.contractor_payables where request_id = z);
  b := public.fin_create_payout_batch(tm, array[pz], '[]', gen_random_uuid(), pg_temp.fp('r37a'), acc);
  perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, pg_temp.payout_out('100.00', 'PO-Z'), gen_random_uuid(), pg_temp.fp('r37b'), acc2);
  res := public.aw_cancel_request(z, (select version from public.aw_requests where id = z), 'إلغاء بعد الصرف', gen_random_uuid(), pg_temp.fp('r37c'), acc);
  if (select amount from public.finance_refunds where request_id = z) <> 115.00 then raise exception 'R3-7 full refund'; end if;
  select * into recv from public.contractor_receivables where request_id = z;
  if recv.amount <> 100.00 then raise exception 'R3-7 receivable %', recv; end if;
  w := pg_temp.paid_individual('2'); pw := (select id from public.contractor_payables where request_id = w);
  b := public.fin_create_payout_batch(tm, array[pw], jsonb_build_array(jsonb_build_object('receivableId', recv.id, 'amount', '100.00')),
    gen_random_uuid(), pg_temp.fp('r37d'), acc);
  if b->>'transferAmount' <> '100.00' then raise exception 'R3-7 offset batch %', b; end if;
  t1 := pg_temp.payout_out('100.00', 'PO-W');
  -- Rule 7, single active accountant: above the threshold (default 0.00) only the system owner confirms.
  -- Leave exactly one active accountant (local data may hold others; the block is rolled back).
  update public.users set status = 'inactive' where id <> acc
    and (role = 'accountant' or id in (select user_id from public.user_workspace_roles where role = 'accountant'));
  perform public.fin_save_settings((public.fin_read_settings()->>'version')::int, '50.00', 45, gen_random_uuid(), pg_temp.fp('r37s'), own);
  begin
    perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, t1, gen_random_uuid(), pg_temp.fp('r37e'), acc);
    raise exception 'single accountant above threshold';
  exception when others then if sqlerrm not like '%FIN_OWNER_CONFIRMATION_REQUIRED%' then raise; end if; end;
  -- A plain admin without the system-owner grant cannot confirm.
  begin
    perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, t1, gen_random_uuid(), pg_temp.fp('r37g'), (select id from fx where name = 'adm'));
    raise exception 'plain admin confirmed';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  res := public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, t1, gen_random_uuid(), pg_temp.fp('r37f'), own);
  if res->>'status' <> 'transferred' or (res->>'confirmedByUserId')::bigint <> own then raise exception 'owner confirm %', res; end if;
  if (select status from public.contractor_receivables where id = recv.id) <> 'settled' then raise exception 'R3-7 settled'; end if;
  -- At or below the threshold a lone accountant confirms alone.
  perform public.fin_save_settings((public.fin_read_settings()->>'version')::int, '100.00', 45, gen_random_uuid(), pg_temp.fp('r37t'), own);
  x := pg_temp.paid_individual('1'); px := (select id from public.contractor_payables where request_id = x);
  b := public.fin_create_payout_batch(tm, array[px], '[]', gen_random_uuid(), pg_temp.fp('r37u'), acc);
  res := public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, pg_temp.payout_out('100.00', 'PO-SMALL'), gen_random_uuid(), pg_temp.fp('r37v'), acc);
  if res->>'status' <> 'transferred' then raise exception 'single accountant at threshold %', res; end if;
  -- Self-confirmation is refused on the owner path too: an owner holding the accountant role cannot confirm its own batch.
  insert into public.user_workspace_roles (user_id, role) values (own, 'accountant');
  y := pg_temp.paid_individual('1'); py := (select id from public.contractor_payables where request_id = y);
  b := public.fin_create_payout_batch(tm, array[py], '[]', gen_random_uuid(), pg_temp.fp('r37w'), own);
  t1 := pg_temp.payout_out('100.00', 'PO-OWN');
  begin
    perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, t1, gen_random_uuid(), pg_temp.fp('r37x'), own);
    raise exception 'owner confirmed its own batch';
  exception when others then if sqlerrm not like '%FIN_SECOND_CONFIRMATION_REQUIRED%' then raise; end if; end;
  res := public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, t1, gen_random_uuid(), pg_temp.fp('r37y'), acc);
  if res->>'status' <> 'transferred' then raise exception 'second person confirm %', res; end if;
  update public.users set status = 'active' where id = acc2;
  raise notice 'task13 payouts: ok';
end;
$$;

-- Task 14: reads, queues, statements, reconciliation, invariants
do $$
declare acc bigint := (select id from fx where name = 'acc'); techu bigint := (select id from fx where name = 'techu');
  tmu bigint := (select id from fx where name = 'tmu'); adm bigint := (select id from fx where name = 'adm');
  tm bigint := (select id from fx where name = 'tm'); res jsonb; inv jsonb; counts jsonb; candidates jsonb; txn bigint;
begin
  res := public.aw_read_requests(acc, 'accountant', 'awaiting_external_invoice', null, 50);
  if jsonb_array_length(res->'items') < 1 then raise exception 'awaiting external invoice queue empty'; end if;
  counts := public.aw_read_queue_counts();
  if (counts->>'awaiting_external_invoice')::int < 1 then raise exception 'counts %', counts; end if;
  res := public.aw_read_requests(techu, 'technician', 'mine', null, 50);
  if exists (select 1 from jsonb_array_elements(res->'items') x where (x->>'id')::bigint not in (select id from public.aw_requests
      where technician_id in (select public.additional_work_actor_technician_ids(techu)))) then raise exception 'technician scope leak'; end if;
  begin
    perform public.aw_read_requests(techu, 'technician', 'pricing', null, 50);
    raise exception 'technician read an accountant queue';
  exception when others then if sqlerrm not like '%AW_QUERY_INVALID%' then raise; end if; end;
  res := public.aw_read_request((select id from fx where name = 'req_r31'), techu, 'technician');
  if res ? 'payable' then raise exception 'technician sees payable'; end if;
  res := public.aw_read_request((select id from fx where name = 'req_r31'), acc, 'accountant');
  if not res ? 'payable' or jsonb_array_length(res->'externalInvoices') <> 2 then raise exception 'accountant detail %', res; end if;
  -- Ambiguous remittance candidates: Task 9 left one unremitted 115.00 custody (the aggregated case); add a second.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object(
    'catalogItemId', (select id from fx where name = 'pipe'), 'quantity', '1')), null, gen_random_uuid(), pg_temp.fp('amb1'), techu);
  perform public.fin_record_contractor_collection((res->>'id')::bigint, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('amb2'), techu);
  txn := (public.fin_record_bank_transaction('in', current_date, '115.00', 'RMT-AMB', 'tm', 'contractor_remittance', null, tm, null,
    gen_random_uuid(), pg_temp.fp('amb'), acc)->>'id')::bigint;
  candidates := public.fin_read_remittance_candidates(txn);
  if (candidates->>'ambiguous')::boolean is not true then raise exception 'ambiguous candidates %', candidates; end if;
  res := public.fin_read_invariants();
  if (res->>'ok')::boolean is not true then raise exception 'invariants %', res; end if;
  res := public.fin_read_customer_statement((select id from fx where name = 'company'), null);
  if res->'totals'->>'outstanding' is null then raise exception 'statement %', res; end if;
  raise notice 'task14 reads: ok';
end;
$$;

-- Task 14: scoping, pagination, money format, timelines, reconciliation
do $$
declare acc bigint := (select id from fx where name = 'acc'); techu bigint := (select id from fx where name = 'techu');
  tmu bigint := (select id from fx where name = 'tmu'); adm bigint := (select id from fx where name = 'adm'); tm bigint := (select id from fx where name = 'tm');
  u2 bigint; t2 bigint; so2 bigint; opsu bigint; nm text; res jsonb; page1 jsonb; page2 jsonb; other_req bigint; x jsonb; k text; rid bigint; n int;
begin
  -- A second team: its request must be invisible to the first team and visible to the accountant.
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] t2u', 'chk.t2u@local.test', 'x', 'technician', 'active') returning id into u2;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] t2', u2, 'manager', '0500000001', 'E2E') returning id into t2;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] customer2', '0500000001', 'Riyadh street 2', 'Riyadh', 'scheduled', t2, 'split') returning id into so2;
  res := public.aw_submit_request(so2, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', (select id from fx where name = 'pipe'), 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('t14other'), u2);
  other_req := (res->>'id')::bigint;
  foreach k in array array['techu', 'tmu'] loop
    res := public.aw_read_requests((select id from fx where name = k), 'technician', 'mine', null, 100);
    if exists (select 1 from jsonb_array_elements(res->'items') e where (e->>'id')::bigint = other_req) then raise exception 'cross-team leak to %', k; end if;
    if jsonb_array_length(res->'items') < 1 then raise exception 'team view empty for %', k; end if;
  end loop;
  -- Team scope: a top-level manager sees own and direct members' orders; a member sees only their own;
  -- a sub-manager (manager with a manager) gets no team scope and is not seen by the top-level manager's scope either.
  declare ub bigint; tb bigint; smu bigint; sm bigint; smmu bigint; smm bigint; r_tm bigint; r_sib bigint; r_smm bigint; r_tech bigint; ids bigint[]; o bigint;
  begin
    insert into public.users (name, email, password_hash, role, status) values ('[CHECK] sib', 'chk.sib@local.test', 'x', 'technician', 'active') returning id into ub;
    insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] sib', ub, 'member', tm, '0500000002', 'E2E') returning id into tb;
    insert into public.users (name, email, password_hash, role, status) values ('[CHECK] sm', 'chk.sm@local.test', 'x', 'technician', 'active') returning id into smu;
    insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] sm', smu, 'manager', tm, '0500000003', 'E2E') returning id into sm;
    insert into public.users (name, email, password_hash, role, status) values ('[CHECK] smm', 'chk.smm@local.test', 'x', 'technician', 'active') returning id into smmu;
    insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] smm', smmu, 'member', sm, '0500000004', 'E2E') returning id into smm;
    r_tech := (select id from public.aw_requests where technician_id = (select id from fx where name = 'tech') order by id limit 1);
    for o, k in select * from (values (tm, 'tm'), (tb, 'sib'), (smm, 'smm')) v(tid, nm) loop
      insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
        values ('[CHECK] scope ' || k, '0500000009', 'Riyadh street 9', 'Riyadh', 'scheduled', o, 'split') returning id into rid;
      res := public.aw_submit_request(rid, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', (select id from fx where name = 'pipe'), 'quantity', '1')),
        null, gen_random_uuid(), pg_temp.fp('t14scope' || k), (select user_id from public.technicians where id = o));
      if k = 'tm' then r_tm := (res->>'id')::bigint; elsif k = 'sib' then r_sib := (res->>'id')::bigint; else r_smm := (res->>'id')::bigint; end if;
    end loop;
    -- top-level manager: own + direct members (tech, sibling), not the sub-manager's member
    ids := array(select (e->>'id')::bigint from jsonb_array_elements(public.aw_read_requests(tmu, 'technician', 'mine', null, 100)->'items') e);
    if not (r_tm = any(ids) and r_sib = any(ids) and r_tech = any(ids)) or r_smm = any(ids) then raise exception 'top-level manager scope %', ids; end if;
    -- member: only their own
    ids := array(select (e->>'id')::bigint from jsonb_array_elements(public.aw_read_requests(techu, 'technician', 'mine', null, 100)->'items') e);
    if r_tech <> all(ids) and true then raise exception 'member lost own request'; end if;
    if r_tm = any(ids) or r_sib = any(ids) or r_smm = any(ids) then raise exception 'member sees others %', ids; end if;
    foreach o in array array[r_tm, r_sib] loop
      begin perform public.aw_read_request(o, techu, 'technician'); raise exception 'member read request %', o;
      exception when others then if sqlerrm not like '%AW_REQUEST_NOT_FOUND%' then raise; end if; end;
    end loop;
    -- sub-manager: no team visibility
    ids := array(select (e->>'id')::bigint from jsonb_array_elements(public.aw_read_requests(smu, 'technician', 'mine', null, 100)->'items') e);
    if coalesce(array_length(ids, 1), 0) <> 0 then raise exception 'sub-manager sees %', ids; end if;
    begin perform public.aw_read_request(r_smm, smu, 'technician'); raise exception 'sub-manager read member request';
    exception when others then if sqlerrm not like '%AW_REQUEST_NOT_FOUND%' then raise; end if; end;
    begin perform public.aw_read_request(r_smm, tmu, 'technician'); raise exception 'top-level manager read sub-manager member request';
    exception when others then if sqlerrm not like '%AW_REQUEST_NOT_FOUND%' then raise; end if; end;
    ids := array(select (e->>'id')::bigint from jsonb_array_elements(public.aw_read_requests(smmu, 'technician', 'mine', null, 100)->'items') e);
    if ids <> array[r_smm] then raise exception 'sub-manager member scope %', ids; end if;
  end;
  res := public.aw_read_requests(u2, 'technician', 'mine', null, 100);
  if jsonb_array_length(res->'items') <> 1 or (res->'items'->0->>'id')::bigint <> other_req then raise exception 'second team own view %', res; end if;
  begin perform public.aw_read_request(other_req, techu, 'technician'); raise exception 'technician read another team request';
  exception when others then if sqlerrm not like '%AW_REQUEST_NOT_FOUND%' then raise; end if; end;
  begin perform public.aw_read_quote_context((select service_order_id from public.aw_requests where id = other_req), techu); raise exception 'quote context leak';
  exception when others then if sqlerrm not like '%AW_ORDER_NOT_FOUND%' then raise; end if; end;
  res := public.aw_read_quote_context(so2, u2);
  if res->>'openRootRequestId' is null or jsonb_array_length(res->'items') < 1 or res->'items'->0->>'unitPrice' !~ '^[0-9]+\.[0-9]{2}$' then raise exception 'quote context %', res; end if;
  -- An order with no technician assigned is not readable by any technician (null-safe scope).
  begin
    update public.service_orders set technician_id = null where id = so2;
    begin perform public.aw_read_quote_context(so2, techu); raise exception 'unassigned order readable by another team';
    exception when others then if sqlerrm not like '%AW_ORDER_NOT_FOUND%' then raise; end if; end;
    begin perform public.aw_read_quote_context(so2, u2); raise exception 'unassigned order readable by former owner';
    exception when others then if sqlerrm not like '%AW_ORDER_NOT_FOUND%' then raise; end if; end;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  begin perform public.fin_read_remittance_candidates(-1); raise exception 'unknown transaction';
  exception when others then if sqlerrm not like '%FIN_BANK_TRANSACTION_NOT_FOUND%' then raise; end if; end;
  begin perform public.fin_read_remittance_candidates((select id from public.finance_bank_transactions where purpose <> 'contractor_remittance' limit 1)); raise exception 'wrong purpose';
  exception when others then if sqlerrm not like '%FIN_BANK_TRANSACTION_NOT_FOUND%' then raise; end if; end;
  -- Branch filter: credits and totals follow the branch (a branch with no invoices has no invoices, no credit notes, no allocated sources).
  res := public.fin_read_customer_statement((select id from fx where name = 'company'), -1);
  if jsonb_array_length(res->'invoices') <> 0 or jsonb_array_length(res->'credits') <> 0 or res->'totals'->>'unallocated' <> '0.00' then raise exception 'branch filter credits %', res; end if;
  -- A technician cannot be an accountant reader, an unknown role is refused, admin is read-only but allowed.
  begin perform public.aw_read_requests(techu, 'accountant', 'all', null, 10); raise exception 'technician as accountant';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.aw_read_requests(acc, 'operations_manager', 'all', null, 10); raise exception 'operations manager list';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.aw_read_request(other_req, acc, 'operations_manager'); raise exception 'operations manager detail';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.aw_read_requests(acc, 'accountant', 'mine', null, 10); raise exception 'accountant mine';
  exception when others then if sqlerrm not like '%AW_QUERY_INVALID%' then raise; end if; end;
  begin perform public.aw_read_requests(acc, 'accountant', null, null, 10); raise exception 'null queue';
  exception when others then if sqlerrm not like '%AW_QUERY_INVALID%' then raise; end if; end;
  res := public.aw_read_requests(adm, 'admin', 'all', null, 100);
  if jsonb_array_length(res->'items') < 2 then raise exception 'admin read %', res; end if;
  res := public.aw_read_request(other_req, adm, 'admin');
  if not res ? 'payable' then raise exception 'admin detail keeps payable'; end if;
  res := public.aw_read_order_summary(so2);
  if jsonb_array_length(res->'items') <> 1 or res->'items'->0->>'paymentState' <> 'awaiting' or res->'items'->0 ? 'bankReference' then raise exception 'order summary %', res; end if;

  -- Keyset pagination: at most 100, descending ids, the cursor continues without overlap.
  page1 := public.aw_read_requests(acc, 'accountant', 'all', null, 2);
  if jsonb_array_length(page1->'items') <> 2 or (page1->>'nextCursor')::bigint <> (page1->'items'->1->>'id')::bigint
     or (page1->'items'->0->>'id')::bigint <= (page1->'items'->1->>'id')::bigint then raise exception 'page1 %', page1; end if;
  page2 := public.aw_read_requests(acc, 'accountant', 'all', (page1->>'nextCursor')::bigint, 2);
  if exists (select 1 from jsonb_array_elements(page2->'items') e where (e->>'id')::bigint >= (page1->>'nextCursor')::bigint) then raise exception 'page2 overlap'; end if;
  if jsonb_array_length(public.aw_read_requests(acc, 'accountant', 'all', null, 100000)->'items') > 100 then raise exception 'limit cap'; end if;
  if jsonb_array_length(public.aw_read_requests(acc, 'accountant', 'all', null, 0)->'items') <> 1 then raise exception 'limit floor'; end if;
  if (public.aw_read_requests(acc, 'accountant', 'pricing', 2147483647, 5)->>'nextCursor') is not null
     and jsonb_array_length(public.aw_read_requests(acc, 'accountant', 'pricing', 2147483647, 100)->'items') < 100 then raise exception 'cursor only when full'; end if;

  -- Money fields are two-decimal strings, never numbers.
  for x in select value from jsonb_array_elements(public.aw_read_requests(acc, 'accountant', 'all', null, 100)->'items') loop
    if jsonb_typeof(x->'grossTotal') <> 'string' or x->>'grossTotal' !~ '^[0-9]+\.[0-9]{2}$'
       or (x->'finalGrossTotal' <> 'null'::jsonb and x->>'finalGrossTotal' !~ '^[0-9]+\.[0-9]{2}$') then raise exception 'money format %', x; end if;
  end loop;
  res := public.aw_read_request((select id from fx where name = 'req_r31'), acc, 'accountant');
  if res->'payable'->>'amount' !~ '^[0-9]+\.[0-9]{2}$' or res->>'custodyBalance' !~ '^-?[0-9]+\.[0-9]{2}$' or jsonb_typeof(res->'timeline') <> 'array' then raise exception 'detail money %', res; end if;
  if res->'timeline' @> '[{"source":"request"}]' is not true then raise exception 'timeline request events'; end if;
  if exists (select 1 from jsonb_array_elements(res->'timeline') e where e->'metadata' ? 'afterSnapshot') then raise exception 'snapshot leaked into timeline'; end if;

  -- Receipt history is in the request events; allocation events are reached through the allocations on the request's invoices.
  rid := (select id from fx where name = 'req_collected');
  if not exists (select 1 from jsonb_array_elements(public.aw_read_request(rid, acc, 'accountant')->'timeline') e where e->>'action' = 'collected_by_contractor') then
    raise exception 'receipt history missing from timeline'; end if;
  select i.request_id into rid from public.finance_allocations a join public.aw_external_invoices i on i.id = a.external_invoice_id order by a.id limit 1;
  if rid is null then raise exception 'fixture lacks allocations'; end if;
  if not exists (select 1 from jsonb_array_elements(public.aw_read_request(rid, acc, 'accountant')->'timeline') e where e->>'source' = 'allocation') then
    raise exception 'allocation event missing from timeline'; end if;

  -- A request with no payable row (zero supply, or not yet created) reads as null, never an error.
  select r.id into rid from public.aw_requests r where not exists (select 1 from public.contractor_payables p where p.request_id = r.id) order by r.id limit 1;
  res := public.aw_read_request(rid, acc, 'accountant');
  if res->'payable' <> 'null'::jsonb then raise exception 'missing payable %', res->'payable'; end if;

  -- Queue counts agree with the lists; ready_to_close only lists approved requests; a closed request is in no active queue.
  declare q text; cnt int; counts jsonb := public.aw_read_queue_counts();
  begin
    foreach q in array array['pricing', 'buyer', 'company_approval', 'execution_review', 'cancellations', 'refunds', 'awaiting_external_invoice', 'ready_to_close', 'late_collections'] loop
      select count(*) into cnt from public.aw_requests r where public.aw_queue_predicate(q, r);
      if (counts->>q)::int <> cnt then raise exception 'count % %', q, counts; end if;
    end loop;
  end;
  if exists (select 1 from public.aw_requests r where r.status = 'closed' and (public.aw_queue_predicate('ready_to_close', r) or public.aw_queue_predicate('awaiting_external_invoice', r))) then
    raise exception 'closed request still queued'; end if;
  if exists (select 1 from public.aw_requests r where public.aw_queue_predicate('ready_to_close', r) and r.status <> 'execution_approved') then raise exception 'ready_to_close status'; end if;

  -- Reconciliation: every section has a count and at most 100 items; money totals are strings.
  res := public.fin_read_reconciliation();
  foreach k in array array['unverifiedReceipts', 'lateRecordings', 'pendingRemittances', 'unallocatedBankIn', 'approvedRefundsNotExecuted',
    'awaitingExternalInvoice', 'readyToClose', 'payablesReady', 'openReceivables'] loop
    if res->k->>'count' is null or jsonb_array_length(res->k->'items') > 100 then raise exception 'reconciliation section %', k; end if;
    if res->k ? 'total' and res->k->>'total' !~ '^[0-9]+\.[0-9]{2}$' then raise exception 'reconciliation total %', k; end if;
  end loop;
  if (res->'pendingRemittances'->>'count')::int < 2 then raise exception 'pending remittances %', res->'pendingRemittances'; end if;

  -- Lists: bank transactions, refunds, payables, batches, receivables (draft batches reserve: remaining follows fin_receivable_remaining).
  res := public.fin_read_bank_transactions(null, false, null, 100);
  if jsonb_array_length(res->'items') < 1 or exists (select 1 from jsonb_array_elements(res->'items') e where e->>'amount' !~ '^[0-9]+\.[0-9]{2}$') then raise exception 'bank list'; end if;
  if jsonb_array_length(public.fin_read_bank_transactions('contractor_remittance', true, null, 100)->'items') < 1 then raise exception 'open remittance transactions'; end if;
  if jsonb_array_length(public.fin_read_refunds(null, null, 100)->'items') < 1 then raise exception 'refund list'; end if;
  if jsonb_array_length(public.fin_read_payables(null, null, null, 100)->'items') < 1 then raise exception 'payables list'; end if;
  if jsonb_array_length(public.fin_read_payout_batches(null, null, 100)->'items') < 1 then raise exception 'batch list'; end if;
  for x in select value from jsonb_array_elements(public.fin_read_receivables(null, false)->'items') loop
    if (x->>'remaining')::numeric <> public.fin_receivable_remaining((x->>'id')::bigint) or x->>'remaining' !~ '^[0-9]+\.[0-9]{2}$' then raise exception 'receivable remaining %', x; end if;
  end loop;
  if jsonb_array_length(public.fin_read_customer_accounts(null, null, 100)->'items') < 1 then raise exception 'account list'; end if;
  res := public.fin_read_open_invoices((select id from fx where name = 'company'));
  if exists (select 1 from jsonb_array_elements(res->'items') e where (e->>'due')::numeric <= 0) then raise exception 'open invoices'; end if;

  -- Contractor statement scope: a top-level manager reads only their own record; members and strangers get not-found.
  res := public.fin_read_contractor_statement(null, tmu, 'technician');
  if (res->>'contractorTechnicianId')::bigint <> tm or res->>'custodyTotal' !~ '^-?[0-9]+\.[0-9]{2}$' then raise exception 'manager statement %', res; end if;
  res := public.fin_read_contractor_statement(tm, tmu, 'technician');
  if (res->>'contractorTechnicianId')::bigint <> tm then raise exception 'manager statement by id'; end if;
  begin perform public.fin_read_contractor_statement(t2, tmu, 'technician'); raise exception 'other contractor statement';
  exception when others then if sqlerrm not like '%AW_REQUEST_NOT_FOUND%' then raise; end if; end;
  begin perform public.fin_read_contractor_statement(null, techu, 'technician'); raise exception 'member statement';
  exception when others then if sqlerrm not like '%AW_REQUEST_NOT_FOUND%' then raise; end if; end;
  res := public.fin_read_contractor_statement(tm, acc, 'accountant');
  if jsonb_typeof(res->'payables') <> 'array' or jsonb_typeof(res->'receivables') <> 'array' or jsonb_typeof(res->'batches') <> 'array' then raise exception 'accountant statement'; end if;
  begin perform public.fin_read_contractor_statement(tm, acc, 'operations_manager'); raise exception 'ops statement';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;

  -- Customer statement totals are consistent two-decimal strings.
  res := public.fin_read_customer_statement((select id from fx where name = 'company'), null);
  foreach k in array array['invoiced', 'credited', 'outstanding', 'unallocated'] loop
    if res->'totals'->>k !~ '^-?[0-9]+\.[0-9]{2}$' then raise exception 'statement total %', k; end if;
  end loop;
  raise notice 'task14 scope and shape: ok';
end;
$$;

-- Task 14: every invariant detects a deliberately broken fixture (each inside a rolled-back sub-transaction)
do $$
declare inv jsonb; rid bigint; pid bigint; rc bigint; bt bigint; ei bigint; acc bigint := (select id from fx where name = 'acc');
  names text[] := array['custodyNegative', 'allocationsExceedSource', 'allocationsExceedInvoice', 'refundsExceedPaid', 'payableAboveBasis', 'closedWithoutReferences'];
  nm text;
begin
  inv := public.fin_read_invariants();
  if (inv->>'ok')::boolean is not true then raise exception 'clean fixtures must pass: %', inv; end if;
  -- custody: a remittance larger than what was collected
  begin
    set local session_replication_role = replica;
    select r.id, r.contractor_technician_id into rid, pid from public.aw_requests r join public.contractor_custody_entries c on c.request_id = r.id limit 1;
    insert into public.contractor_custody_entries (contractor_technician_id, request_id, kind, amount, source_kind, source_id)
      values (pid, rid, 'remitted', 99999.00, 'remittance', 999999991);
    inv := public.fin_read_invariants();
    if (inv->>'ok')::boolean or inv->'custodyNegative' = '[]'::jsonb then raise exception 'custodyNegative not detected'; end if;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  -- allocation above its bank source only (the invoice is large enough)
  begin
    set local session_replication_role = replica;
    select id into bt from public.finance_bank_transactions where direction = 'in' order by id limit 1;
    select id into ei from public.aw_external_invoices where kind = 'invoice' order by id limit 1;
    update public.aw_external_invoices set gross_amount = gross_amount + 20000000.00 where id = ei;
    insert into public.finance_allocations (allocation_group, source_kind, source_id, external_invoice_id, amount, allocated_by_user_id)
      values (gen_random_uuid(), 'bank_transaction', bt, ei, 9999999.00, acc);
    inv := public.fin_read_invariants();
    if (inv->>'ok')::boolean or inv->'allocationsExceedSource' = '[]'::jsonb then raise exception 'allocationsExceedSource not detected'; end if;
    if inv->'allocationsExceedInvoice' <> '[]'::jsonb then raise exception 'invoice flagged by the source fixture %', inv; end if;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  -- allocation above its invoice only (the bank source is large enough)
  begin
    set local session_replication_role = replica;
    select id into bt from public.finance_bank_transactions where direction = 'in' order by id limit 1;
    select id into ei from public.aw_external_invoices where kind = 'invoice' order by id limit 1;
    update public.finance_bank_transactions set amount = amount + 20000000.00 where id = bt;
    insert into public.finance_allocations (allocation_group, source_kind, source_id, external_invoice_id, amount, allocated_by_user_id)
      values (gen_random_uuid(), 'bank_transaction', bt, ei, 9999999.00, acc);
    inv := public.fin_read_invariants();
    if (inv->>'ok')::boolean or inv->'allocationsExceedInvoice' <> jsonb_build_array(ei) then raise exception 'allocationsExceedInvoice not detected %', inv; end if;
    if inv->'allocationsExceedSource' <> '[]'::jsonb then raise exception 'source flagged by the invoice fixture %', inv; end if;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  -- allocation above a credit-note source
  begin
    set local session_replication_role = replica;
    select i.id into rc from public.aw_external_invoices i where i.kind = 'credit_note' and i.correction_id is not null order by i.id limit 1;
    if rc is null then raise exception 'fixture lacks a correction credit note'; end if;
    select id into ei from public.aw_external_invoices where kind = 'invoice' order by id limit 1;
    insert into public.finance_allocations (allocation_group, source_kind, source_id, external_invoice_id, amount, allocated_by_user_id)
      values (gen_random_uuid(), 'credit_note', rc, ei, 9999999.00, acc);
    inv := public.fin_read_invariants();
    if (inv->>'ok')::boolean or inv->'allocationsExceedSource' <> jsonb_build_array(jsonb_build_object('kind', 'credit_note', 'id', rc)) then
      raise exception 'credit note source not detected %', inv; end if;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  -- refunds above the paid receipt
  begin
    set local session_replication_role = replica;
    select c.id, c.request_id into rc, rid from public.finance_customer_receipts c order by c.id limit 1;
    insert into public.finance_refunds (request_id, receipt_id, scope, amount, net_amount, vat_amount, payer, status, reason, approved_by_user_id)
      values (rid, rc, 'partial', 999999.00, 999999.00, 0, 'company', 'approved', 'broken fixture', acc);
    inv := public.fin_read_invariants();
    if (inv->>'ok')::boolean or inv->'refundsExceedPaid' = '[]'::jsonb then raise exception 'refundsExceedPaid not detected'; end if;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  -- payable above its original amount (only that condition)
  begin
    set local session_replication_role = replica;
    alter table public.contractor_payables drop constraint contractor_payables_amount_cap;
    select id into pid from public.contractor_payables order by id limit 1;
    update public.contractor_payables set amount = original_amount + 500 where id = pid;
    inv := public.fin_read_invariants();
    if (inv->>'ok')::boolean or inv->'payableAboveBasis' <> jsonb_build_array(pid) then raise exception 'payable amount cap not detected %', inv; end if;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  -- payable whose original amount is off gross minus VAT (only that condition)
  begin
    set local session_replication_role = replica;
    alter table public.contractor_payables drop constraint contractor_payables_rule_amount;
    select id into pid from public.contractor_payables order by id limit 1;
    update public.contractor_payables set basis_vat = basis_vat + 1 where id = pid;
    inv := public.fin_read_invariants();
    if (inv->>'ok')::boolean or inv->'payableAboveBasis' <> jsonb_build_array(pid) then raise exception 'payable rule not detected %', inv; end if;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  -- payable basis above the request's gross (consistent otherwise)
  begin
    set local session_replication_role = replica;
    select p.id into pid from public.contractor_payables p order by p.id limit 1;
    update public.contractor_payables p set basis_gross = (select gross_total from public.aw_requests q where q.id = p.request_id) + 1,
      original_amount = original_amount + (select gross_total from public.aw_requests q where q.id = p.request_id) + 1 - basis_gross where p.id = pid;
    inv := public.fin_read_invariants();
    if (inv->>'ok')::boolean or inv->'payableAboveBasis' <> jsonb_build_array(pid) then raise exception 'payable basis not detected %', inv; end if;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  -- closed request whose references no longer reconcile with the final gross
  begin
    set local session_replication_role = replica;
    select r.id into rid from public.aw_requests r where r.status = 'closed' and r.final_gross_total > 0 order by r.id limit 1;
    if rid is null then raise exception 'fixture lacks a closed request with supply'; end if;
    update public.aw_requests set final_net_total = final_net_total + 10, final_gross_total = final_gross_total + 10 where id = rid;
    inv := public.fin_read_invariants();
    if (inv->>'ok')::boolean or inv->'closedWithoutReferences' <> jsonb_build_array(rid) then raise exception 'closedWithoutReferences not detected %', inv; end if;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  -- A zero-supply closed request with no references and no payable is not a violation (checked by the clean run above when present).
  if (public.fin_read_invariants()->>'ok')::boolean is not true then raise exception 'savepoints leaked'; end if;
  raise notice 'task14 invariants: ok';
end;
$$;

-- Task 14: grants and function attributes
do $$
declare bad text;
begin
  select string_agg(p.oid::regprocedure::text, ', ') into bad from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and (p.proname like 'aw\_read\_%' or p.proname like 'fin\_read\_%' or p.proname in ('aw_money', 'aw_queue_predicate', 'aw_request_list_item', 'aw_references_reconcile'))
     and p.proname not in ('fin_read_settings', 'fin_read_supplier_profile')
     and (p.prosecdef or p.provolatile = 'v' or p.proconfig is null or not p.proconfig::text like '%search_path%'
          or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
          or not has_function_privilege('service_role', p.oid, 'execute'));
  if bad is not null then raise exception 'read function attributes: %', bad; end if;
  raise notice 'task14 grants: ok';
end;
$$;
-- PR 2 final review fixes: error classes, money strings, custody index, allocation group, root buyer, decline cancellation
do $$
declare techu bigint := (select id from fx where name = 'techu'); acc bigint := (select id from fx where name = 'acc');
  pipe bigint := (select id from fx where name = 'pipe'); company bigint := (select id from fx where name = 'company');
  res jsonb; r2 jsonb; rid bigint; lid bigint; v int; ev int; au int; k uuid; company_b bigint; inc jsonb; so bigint; rc bigint;
  st text; bad text;
begin
  -- AW_TOTAL_INVALID is a validation error (P0001): a 100% discount approved at decision leaves nothing to bill.
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1', 'discountRequested', '100.00', 'discountReason', 'مجاني')),
    null, gen_random_uuid(), pg_temp.fp('pf1'), techu);
  begin
    perform public.aw_decide_pricing((res->>'id')::bigint, (res->>'version')::int,
      jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'discount', 'approve')),
      'موافقة', gen_random_uuid(), pg_temp.fp('pf2'), acc);
    raise exception 'zero total accepted';
  exception when others then
    if sqlerrm not like '%AW_TOTAL_INVALID%' or sqlstate <> 'P0001' then raise; end if; end;

  -- AW_CORRECTION_ZERO (P0001): a credit whose share rounds to 0.00 is not "already corrected".
  rc := pg_temp.company_ready(pipe, '10');
  perform pg_temp.invoice(rc, 'EXT-INV-ZERO');
  begin
    set local session_replication_role = replica;
    update public.aw_request_lines set line_net = 0.30, line_vat = 0.00, line_gross = 0.30 where request_id = rc;
    begin
      perform public.aw_record_quantity_correction(rc, (select version from public.aw_requests where id = rc),
        jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rc), 'quantity', '0.01')),
        'تصحيح صغير', gen_random_uuid(), pg_temp.fp('pf3'), acc);
      raise exception 'zero correction accepted';
    exception when others then
      if sqlerrm not like '%AW_CORRECTION_ZERO%' or sqlstate <> 'P0001' then raise; end if; end;
    raise exception 'AW_TEST_ROLLBACK';
  exception when others then if sqlerrm <> 'AW_TEST_ROLLBACK' then raise; end if; end;
  -- A credit note for a correction without its original invoice id is input validation (P0001), not a conflict.
  begin
    perform public.aw_record_external_invoice(rc, 'credit_note', 'EXT-CN-NOORIG', (now() at time zone 'Asia/Riyadh')::date, '1.00', null, null, 1,
      '', gen_random_uuid(), pg_temp.fp('pf4'), acc);
    raise exception 'credit note without original';
  exception when others then
    if sqlerrm not like '%AW_PAYLOAD_INVALID%' or sqlstate <> 'P0001' then raise; end if; end;
  -- An unknown allocation target invoice is a not-found (P0001), like every other not-found code.
  res := public.fin_record_bank_transaction('in', current_date, '10.00', 'CO-PF5', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('pf5a'), acc);
  begin
    perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', (res->>'id')::bigint, 'amount', '1.00')),
      jsonb_build_array(jsonb_build_object('externalInvoiceId', 987654321, 'amount', '1.00')), gen_random_uuid(), pg_temp.fp('pf5'), acc);
    raise exception 'unknown invoice allocated';
  exception when others then
    if sqlerrm not like '%FIN_INVOICE_NOT_FOUND%' or sqlstate <> 'P0001' then raise; end if; end;

  -- Custody balance lookups by request have their own index (added in PR 2 because PR 1 is applied).
  if not exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'contractor_custody_entries'
                  and indexname = 'contractor_custody_entries_request_idx' and indexdef like '%(request_id)') then
    raise exception 'custody request_id index missing'; end if;

  -- Allocation group is generated per command (an idempotency key is unique only per actor).
  k := gen_random_uuid();
  rid := pg_temp.company_ready(pipe, '1');
  r2 := public.aw_record_external_invoice(rid, 'invoice', 'EXT-INV-PF6', (now() at time zone 'Asia/Riyadh')::date, '115.00', null, null, null,
    '', gen_random_uuid(), pg_temp.fp('pf6a'), acc);
  res := public.fin_record_bank_transaction('in', current_date, '115.00', 'CO-PF6B', 'Company A', 'customer_receipt', company, null, null,
    gen_random_uuid(), pg_temp.fp('pf6b'), acc);
  r2 := public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', (res->>'id')::bigint, 'amount', '115.00')),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', (r2->>'id')::bigint, 'amount', '115.00')), k, pg_temp.fp('pf6c'), acc);
  if (r2->>'allocationGroup')::uuid = k or (r2->>'count')::int <> 1
     or (select count(*) from public.finance_allocations where allocation_group = (r2->>'allocationGroup')::uuid) <> 1
     or (select count(*) from public.finance_allocations where allocation_group = k) <> 0 then
    raise exception 'allocation group must be generated, not the idempotency key: %', r2; end if;
  -- The accountant timeline reaches the allocation event through that group.
  if not exists (select 1 from jsonb_array_elements(public.aw_read_request(rid, acc, 'accountant')->'timeline') e where e->>'source' = 'allocation') then
    raise exception 'timeline lost the allocation event'; end if;

  -- Money in event metadata is a two-decimal string, never a JSON number (the Worker would turn 115.00 into 115).
  select string_agg(distinct e.action || '.' || m.key, ', ') into bad
    from public.aw_request_events e cross join lateral jsonb_each(e.metadata - 'afterSnapshot') m
   where m.key in ('amount', 'grossAmount', 'approvedGross', 'autoAllocated', 'itemsTotal', 'offsetsTotal') and jsonb_typeof(m.value) <> 'string';
  if bad is not null then raise exception 'request event money as JSON number: %', bad; end if;
  select string_agg(distinct e.action || '.' || m.key, ', ') into bad
    from public.finance_events e cross join lateral jsonb_each(e.metadata) m
   where m.key in ('amount', 'grossAmount', 'itemsTotal', 'offsetsTotal') and jsonb_typeof(m.value) <> 'string';
  if bad is not null then raise exception 'finance event money as JSON number: %', bad; end if;

  -- Decline of a technician cancellation request: back to the status it had, then execution and increases work again.
  res := public.aw_submit_request(pg_temp.fx_order(), 'company', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')),
    null, gen_random_uuid(), pg_temp.fp('dc1'), techu);
  rid := (res->>'id')::bigint; so := (select service_order_id from public.aw_requests where id = rid);
  res := public.aw_assign_buyer(rid, (res->>'version')::int, company, null, gen_random_uuid(), pg_temp.fp('dc2'), acc);
  res := public.aw_record_company_approval(rid, (res->>'version')::int, 'ممثل', res->>'grossTotal', 'PO-DC', null, gen_random_uuid(), pg_temp.fp('dc3'), acc);
  v := (res->>'version')::int;
  begin perform public.aw_decline_cancellation(rid, v, 'لا يوجد طلب', gen_random_uuid(), pg_temp.fp('dc4'), acc); raise exception 'declined without request';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' or sqlstate <> 'PT409' then raise; end if; end;
  res := public.aw_request_cancellation(rid, v, 'العميل غير رأيه', gen_random_uuid(), pg_temp.fp('dc5'), techu);
  v := (res->>'version')::int;
  begin perform public.aw_submit_request(so, 'company', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), rid,
      gen_random_uuid(), pg_temp.fp('dc5b'), techu); raise exception 'increase during cancellation request';
  exception when others then if sqlerrm not like '%AW_PARENT_NOT_PAID%' then raise; end if; end;
  begin perform public.aw_decline_cancellation(rid, v, 'مرفوض', gen_random_uuid(), pg_temp.fp('dc6'), techu); raise exception 'technician declined';
  exception when others then if sqlerrm not like '%AW_ACTOR_INVALID%' then raise; end if; end;
  begin perform public.aw_decline_cancellation(rid, v + 5, 'مرفوض', gen_random_uuid(), pg_temp.fp('dc7'), acc); raise exception 'stale version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' or sqlstate <> 'PT409' then raise; end if; end;
  begin perform public.aw_decline_cancellation(rid, null, 'مرفوض', gen_random_uuid(), pg_temp.fp('dc7b'), acc); raise exception 'null version';
  exception when others then if sqlerrm not like '%AW_VERSION_CONFLICT%' then raise; end if; end;
  begin perform public.aw_decline_cancellation(rid, v, 'x', gen_random_uuid(), pg_temp.fp('dc8'), acc); raise exception 'short reason';
  exception when others then if sqlerrm not like '%AW_REASON_REQUIRED%' or sqlstate <> 'P0001' then raise; end if; end;
  begin perform public.aw_decline_cancellation(rid, v, repeat('x', 1001), gen_random_uuid(), pg_temp.fp('dc9'), acc); raise exception 'long reason';
  exception when others then if sqlerrm not like '%AW_PAYLOAD_INVALID%' then raise; end if; end;
  select count(*) into ev from public.aw_request_events where request_id = rid; select count(*) into au from public.audit_logs;
  k := gen_random_uuid();
  res := public.aw_decline_cancellation(rid, v, 'الطلب لا يزال قائماً', k, pg_temp.fp('dc10'), acc);
  if res->>'status' <> 'ready_to_execute' or (res->>'version')::int <> v + 1 or res->>'nextAction' <> 'report_execution'
     or (select cancellation_requested_at from public.aw_requests where id = rid) is not null then raise exception 'declined %', res; end if;
  if (select count(*) from public.aw_request_events where request_id = rid) <> ev + 1 or (select count(*) from public.audit_logs) <> au + 1
     or (select action from public.aw_request_events where request_id = rid order by id desc limit 1) <> 'cancellation_declined'
     or (select note from public.aw_request_events where request_id = rid order by id desc limit 1) <> 'الطلب لا يزال قائماً' then
    raise exception 'decline must write one event and one audit row'; end if;
  r2 := public.aw_decline_cancellation(rid, v, 'الطلب لا يزال قائماً', k, pg_temp.fp('dc10'), acc);
  if r2->>'replayed' <> 'true' or (select count(*) from public.aw_request_events where request_id = rid) <> ev + 1 then raise exception 'decline replay'; end if;
  begin perform public.aw_decline_cancellation(rid, (res->>'version')::int, 'مرة ثانية', gen_random_uuid(), pg_temp.fp('dc11'), acc);
    raise exception 'declined twice';
  exception when others then if sqlerrm not like '%AW_INVALID_STATE%' then raise; end if; end;
  begin perform public.aw_decline_cancellation(rid, v, 'x', k, pg_temp.fp('other'), acc); raise exception 'key reuse';
  exception when others then if sqlerrm not like '%AW_IDEMPOTENCY_KEY_REUSED%' then raise; end if; end;
  -- Execution can be reported again and the technician may ask once more.
  res := public.aw_request_cancellation(rid, (res->>'version')::int, 'طلب جديد', gen_random_uuid(), pg_temp.fp('dc12'), techu);
  if (select cancellation_requested_at from public.aw_requests where id = rid) is null then raise exception 'second request'; end if;
  res := public.aw_decline_cancellation(rid, (res->>'version')::int, 'رفض ثان', gen_random_uuid(), pg_temp.fp('dc13'), acc);
  -- Increase works again after the decline, and keeps the root's buyer.
  inc := public.aw_submit_request(so, 'company', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1',
    'discountRequested', '5.00', 'discountReason', 'x')), rid, gen_random_uuid(), pg_temp.fp('dc14'), techu);
  if inc->>'status' <> 'pricing_pending' then raise exception 'increase after decline %', inc; end if;
  res := public.fin_save_customer_account(null, null, jsonb_build_object(
    'kind', 'company', 'legalName', '[CHECK] Company B', 'vatStatus', 'registered', 'vatNumber', '300000000000103',
    'address', jsonb_build_object('city', 'Riyadh', 'line', 'Olaya'), 'invoiceChannel', 'email', 'invoiceRecipient', 'ap-b@example.test',
    'paymentTermsDays', 30), gen_random_uuid(), pg_temp.fp('dc15'), acc);
  company_b := (res->>'id')::bigint;
  begin perform public.aw_assign_buyer((inc->>'id')::bigint, (inc->>'version')::int, company_b, null, gen_random_uuid(), pg_temp.fp('dc16'), acc);
    raise exception 'increase moved to another account';
  exception when others then if sqlerrm not like '%AW_BUYER_ROOT_MISMATCH%' or sqlstate <> 'PT409' then raise; end if; end;
  res := public.aw_assign_buyer((inc->>'id')::bigint, (inc->>'version')::int, company, null, gen_random_uuid(), pg_temp.fp('dc17'), acc);
  if (select customer_account_id from public.aw_requests where id = (inc->>'id')::bigint) <> company then raise exception 'increase buyer'; end if;
  raise notice 'pr2 final fixes: ok';
end;
$$;

-- Task 15: final invariants after every scenario above
do $$
declare res jsonb := public.fin_read_invariants();
begin
  if (res->>'ok')::boolean is not true then raise exception 'invariants after all scenarios: %', res; end if;
  if exists (select 1 from public.aw_requests r where not exists (select 1 from public.aw_request_events e where e.request_id = r.id)) then
    raise exception 'a request has no event'; end if;
  if (select count(*) from public.audit_logs where event_type in ('additional_work_v2', 'finance')) = 0 then raise exception 'no audit rows'; end if;
  raise notice 'task15 invariants: ok';
end;
$$;
rollback;
