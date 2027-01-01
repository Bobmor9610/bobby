-- supabase/tests/customer_paid_orders_schema.sql
-- Rolled back by run_aw_finance_checks.sh. Uses fixture rows created here.
begin;
do $$
declare
  u bigint; so bigint; child bigint; item bigint; caught text; saved jsonb; entry jsonb; v integer;
  base jsonb := '{"code":"check_cpo_split","labelAr":"تركيب سبليت","labelEn":"Split installation","unitAr":"وحدة",
    "unitEn":"unit","referenceUnitPrice":150,"quantityKind":"integer","maxQuantity":10,"requiresPhoto":false,
    "status":"active","sortOrder":1}';
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] cpo', 'check.cpo@local.test', 'x', 'accountant', 'active') returning id into u;

  -- Order source: present for the foreign key, but inactive (not offered by the intake form) and with no
  -- aliases (no imported row matches it).
  if not exists (select 1 from public.order_sources
      where code = 'customer_paid' and name_ar = 'تركيب مدفوع' and not is_active and aliases = '{}') then
    raise exception 'customer_paid order source must exist, inactive and without aliases';
  end if;

  -- Source link: optional, restricted on delete, indexed.
  insert into public.service_orders (customer_name, phone, address, city, status) values ('[CHECK] src', '0500000000', 'addr', 'Riyadh', 'completed') returning id into so;
  insert into public.service_orders (customer_name, phone, address, city, status, order_source_code, source_service_order_id)
    values ('[CHECK] paid', '0500000000', 'addr', 'Riyadh', 'pending', 'customer_paid', so) returning id into child;
  begin
    delete from public.service_orders where id = so;
    raise exception 'expected restricted delete';
  exception when foreign_key_violation then null; end;
  if not exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
      where i.indrelid = 'public.service_orders'::regclass and a.attname = 'source_service_order_id') then
    raise exception 'source_service_order_id is not indexed';
  end if;

  -- Catalog table constraints.
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('check_cpo_hole', 'فتحة', 'Wall hole', 'عدد', 'pcs', 50, 'integer', 5, u, u) returning id into item;
  if not exists (select 1 from public.additional_work_catalog_items where id = item and kind = 'extra' and ac_type is null) then
    raise exception 'catalog default kind';
  end if;
  begin
    update public.additional_work_catalog_items set kind = 'installation' where id = item;
    raise exception 'expected installation without ac_type refused';
  exception when check_violation then null; end;
  begin
    update public.additional_work_catalog_items set ac_type = 'split' where id = item;
    raise exception 'expected extra with ac_type refused';
  exception when check_violation then null; end;
  begin
    update public.additional_work_catalog_items set kind = 'other' where id = item;
    raise exception 'expected unknown kind refused';
  exception when check_violation then null; end;

  -- Catalog commands.
  select catalog_version into v from public.additional_work_catalog_state where id;
  saved := public.save_additional_work_catalog(v, jsonb_build_array(base || '{"kind":"installation","acType":"split"}'), u, 'accountant');
  select value into entry from jsonb_array_elements(saved->'items') where value->>'code' = 'check_cpo_split';
  if (entry->>'kind', entry->>'acType') is distinct from ('installation', 'split') then raise exception 'saved installation: %', entry; end if;
  if not exists (select 1 from public.additional_work_catalog_events where catalog_item_id = (entry->>'id')::bigint
      and action = 'created' and after_state->>'kind' = 'installation' and after_state->>'ac_type' = 'split') then
    raise exception 'created event lacks kind';
  end if;
  select value into entry from jsonb_array_elements(public.read_additional_work_catalog(false)->'items') where value->>'code' = 'check_cpo_split';
  if (entry->>'kind', entry->>'acType') is distinct from ('installation', 'split') then raise exception 'read installation: %', entry; end if;

  v := (saved->>'catalogVersion')::integer;
  -- An update that omits kind keeps the stored kind and type.
  saved := public.save_additional_work_catalog(v, jsonb_build_array(base || jsonb_build_object('id', (entry->>'id')::bigint)), u, 'accountant');
  if (saved->>'changedItems')::integer <> 0 then raise exception 'omitted kind changed the item: %', saved; end if;
  -- A change of AC type alone is a change.
  saved := public.save_additional_work_catalog(v, jsonb_build_array(base || jsonb_build_object('id', (entry->>'id')::bigint, 'kind', 'installation', 'acType', 'window')), u, 'accountant');
  if (saved->>'changedItems')::integer <> 1 then raise exception 'acType change ignored: %', saved; end if;
  v := (saved->>'catalogVersion')::integer;
  -- Switching to extra clears the type.
  saved := public.save_additional_work_catalog(v, jsonb_build_array(base || jsonb_build_object('id', (entry->>'id')::bigint, 'kind', 'extra')), u, 'accountant');
  select value into entry from jsonb_array_elements(saved->'items') where value->>'code' = 'check_cpo_split';
  if entry->>'kind' <> 'extra' or entry->>'acType' is not null then raise exception 'switch to extra: %', entry; end if;
  v := (saved->>'catalogVersion')::integer;

  -- A new item without kind is an extra; the read shape carries acType null.
  saved := public.save_additional_work_catalog(v, jsonb_build_array(base || '{"code":"check_cpo_bracket","acType":null}'), u, 'accountant');
  select value into entry from jsonb_array_elements(saved->'items') where value->>'code' = 'check_cpo_bracket';
  if entry->>'kind' <> 'extra' or not entry ? 'acType' or entry->>'acType' is not null then raise exception 'default extra: %', entry; end if;
  v := (saved->>'catalogVersion')::integer;

  -- Refusals.
  foreach entry in array array[
    '{"kind":"installation"}'::jsonb, '{"kind":"installation","acType":null}', '{"kind":"installation","acType":"  "}',
    '{"kind":"installation","acType":5}', '{"kind":"extra","acType":"split"}', '{"acType":"split"}',
    '{"kind":"other"}', '{"kind":null}'
  ] loop
    begin
      perform public.save_additional_work_catalog(v, jsonb_build_array(base || '{"code":"check_cpo_bad"}' || entry), u, 'accountant');
      raise exception 'expected refusal';
    exception when others then caught := sqlerrm; end;
    if caught <> 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID' then raise exception 'refusal of %: %', entry, caught; end if;
  end loop;

  -- Quote lines.
  insert into public.customer_paid_order_lines (service_order_id, catalog_item_id, kind, ac_type, quantity, unit_price, created_by_user_id)
    values (child, item, 'installation', 'split', 2, 150, u);
  insert into public.customer_paid_order_lines (service_order_id, catalog_item_id, kind, quantity, unit_price, discount, reason, created_by_user_id)
    values (child, item, 'extra', 1, 50, 10, 'agreed', u);
  insert into public.customer_paid_order_lines (service_order_id, custom_label, kind, quantity, unit_price, reason, created_by_user_id)
    values (child, 'custom', 'extra', 1, 20, 'not listed', u);
  foreach caught in array array[
    -- discount without a reason, custom line without a reason, reason too short
    format('(%s, %s, null, ''extra'', null, 1, 50, 10, null, %s)', child, item, u),
    format('(%s, null, ''custom'', ''extra'', null, 1, 50, 0, null, %s)', child, u),
    format('(%s, %s, null, ''extra'', null, 1, 50, 10, '' a '', %s)', child, item, u),
    -- neither or both of catalog item and custom label
    format('(%s, null, null, ''extra'', null, 1, 50, 0, ''reason'', %s)', child, u),
    format('(%s, %s, ''custom'', ''extra'', null, 1, 50, 0, ''reason'', %s)', child, item, u),
    -- kind and type disagree, and bad amounts
    format('(%s, %s, null, ''installation'', null, 1, 50, 0, null, %s)', child, item, u),
    format('(%s, %s, null, ''extra'', ''split'', 1, 50, 0, null, %s)', child, item, u),
    format('(%s, %s, null, ''extra'', null, 0, 50, 0, null, %s)', child, item, u),
    format('(%s, %s, null, ''extra'', null, 1, -1, 0, null, %s)', child, item, u),
    format('(%s, %s, null, ''extra'', null, 1, 50, -1, ''reason'', %s)', child, item, u)
  ] loop
    begin
      execute 'insert into public.customer_paid_order_lines (service_order_id, catalog_item_id, custom_label, kind, ac_type, quantity, unit_price, discount, reason, created_by_user_id) values ' || caught;
      raise exception 'accepted invalid line: %', caught;
    exception when check_violation then null; end;
  end loop;

  -- Access.
  if not (select relrowsecurity from pg_class where oid = 'public.customer_paid_order_lines'::regclass) then raise exception 'RLS disabled'; end if;
  if exists (select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
      where has_table_privilege(r, 'public.customer_paid_order_lines', p)) then
    raise exception 'browser roles may reach customer_paid_order_lines';
  end if;
  if exists (select 1 from unnest(array['anon', 'authenticated']) r
      where has_sequence_privilege(r, 'public.customer_paid_order_lines_id_seq', 'USAGE')) then
    raise exception 'browser roles may use the line sequence';
  end if;
  if not has_table_privilege('service_role', 'public.customer_paid_order_lines', 'SELECT')
     or not has_table_privilege('service_role', 'public.customer_paid_order_lines', 'INSERT')
     or has_table_privilege('service_role', 'public.customer_paid_order_lines', 'UPDATE')
     or has_table_privilege('service_role', 'public.customer_paid_order_lines', 'DELETE')
     or has_table_privilege('service_role', 'public.customer_paid_order_lines', 'TRUNCATE')
     or not has_sequence_privilege('service_role', 'public.customer_paid_order_lines_id_seq', 'USAGE') then
    raise exception 'service_role privileges on customer_paid_order_lines';
  end if;
  if exists (select 1 from unnest(array['anon', 'authenticated']) r, unnest(array[
        'public.read_additional_work_catalog(boolean)', 'public.save_additional_work_catalog(integer,jsonb,bigint,text,text)']) f
      where has_function_privilege(r, f, 'EXECUTE')) then
    raise exception 'browser roles may execute catalog commands';
  end if;

  raise notice 'customer_paid_orders_schema: ok';
end;
$$;
rollback;
