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
    values ('AWR-2026-000001', v_so, v_tech, v_tm, v_acc, 'individual', '{}', 'pricing_pending', 1, 0.15, 0, 0, 0) returning id into v_req;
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
rollback;
