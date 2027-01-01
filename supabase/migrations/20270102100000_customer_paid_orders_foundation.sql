-- Customer-paid installation orders, foundation (design 2027-01-01, plan task 1):
--   * order source 'customer_paid' and the optional link from a paid order to its delivery order;
--   * the additional works catalog gains installation items (kind, ac_type);
--   * the price quote of a paid order: snapshot lines, insert-only.

set lock_timeout = '5s';

-- Inactive so that no intake form offers it (a paid order is only created by its own command), and without
-- aliases so that no imported row matches it. The foreign key on order_source_code does not need it active.
insert into public.order_sources (code, name_ar, name_en, aliases, is_active, sort_order) values
  ('customer_paid', 'تركيب مدفوع', 'Customer-paid installation', '{}', false, 50)
on conflict (code) do update set name_ar = excluded.name_ar, name_en = excluded.name_en,
  aliases = excluded.aliases, is_active = excluded.is_active, sort_order = excluded.sort_order;

-- The index is built without concurrently (a migration runs in one transaction): a brief lock on service_orders,
-- short because the column is new and the partial index holds no row yet.
alter table public.service_orders
  add column source_service_order_id bigint references public.service_orders(id) on delete restrict;
create index service_orders_source_order_idx on public.service_orders (source_service_order_id)
  where source_service_order_id is not null;

-- Existing rows become extras through the default.
alter table public.additional_work_catalog_items
  add column kind text not null default 'extra'
    constraint additional_work_catalog_items_kind_check check (kind in ('extra', 'installation')),
  add column ac_type text
    constraint additional_work_catalog_items_ac_type_text_check check (length(btrim(ac_type)) between 1 and 60),
  add constraint additional_work_catalog_items_ac_type_check check ((kind = 'installation') = (ac_type is not null));

-- A line is either a catalog item or a custom label. unit_price is the snapshot taken at creation and
-- excludes VAT. A discount or a custom line always says why.
create table public.customer_paid_order_lines (
  id bigint generated always as identity primary key,
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  catalog_item_id bigint references public.additional_work_catalog_items(id) on delete restrict,
  kind text not null check (kind in ('extra', 'installation')),
  ac_type text check (length(btrim(ac_type)) between 1 and 60),
  quantity numeric(10,2) not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  discount numeric(12,2) not null default 0 check (discount >= 0),
  custom_label text check (length(btrim(custom_label)) between 1 and 300),
  reason text check (length(btrim(reason)) between 3 and 500),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint customer_paid_order_lines_source_check check (num_nonnulls(catalog_item_id, custom_label) = 1),
  constraint customer_paid_order_lines_kind_ac_type_check check ((kind = 'installation') = (ac_type is not null)),
  constraint customer_paid_order_lines_reason_required_check check (
    reason is not null or (discount = 0 and custom_label is null)
  )
);
create index customer_paid_order_lines_order_idx on public.customer_paid_order_lines (service_order_id);
create index customer_paid_order_lines_item_idx on public.customer_paid_order_lines (catalog_item_id);

alter table public.customer_paid_order_lines enable row level security;
revoke all on public.customer_paid_order_lines from public, anon, authenticated, service_role;
revoke all on sequence public.customer_paid_order_lines_id_seq from public, anon, authenticated, service_role;
grant select, insert on public.customer_paid_order_lines to service_role;
grant usage, select on sequence public.customer_paid_order_lines_id_seq to service_role;

-- ---------------------------------------------------------------------------
-- Catalog commands: same signatures and behaviour as 20261111140000, plus kind and acType.
-- ---------------------------------------------------------------------------

create or replace function public.read_additional_work_catalog(p_include_inactive boolean default false)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'catalogVersion', s.catalog_version,
    'vatRate', s.vat_rate,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'code', c.code,
        'labelAr', c.label_ar,
        'labelEn', c.label_en,
        'unitAr', c.unit_ar,
        'unitEn', c.unit_en,
        'referenceUnitPrice', c.reference_unit_price,
        'quantityKind', c.quantity_kind,
        'maxQuantity', c.max_quantity,
        'requiresPhoto', c.requires_photo,
        'status', c.status,
        'sortOrder', c.sort_order,
        'kind', c.kind,
        'acType', c.ac_type,
        'updatedAt', c.updated_at
      ) order by c.sort_order, c.id)
      from public.additional_work_catalog_items c
      where coalesce(p_include_inactive, false) or c.status = 'active'
    ), '[]'::jsonb)
  )
  from public.additional_work_catalog_state s
  where s.id;
$$;

-- Upserts the given items (others are untouched; nothing is ever deleted).
-- Each item: { id?, code, labelAr, labelEn, unitAr, unitEn, referenceUnitPrice,
--              quantityKind, maxQuantity, requiresPhoto, status, sortOrder, reason?, kind?, acType? }
-- kind is 'extra' or 'installation'; acType is required for installation and null for extra. A new item
-- without kind is an extra; an update without kind keeps the stored kind and type.
create or replace function public.save_additional_work_catalog(
  p_expected_catalog_version integer,
  p_items jsonb,
  p_actor_user_id bigint,
  p_actor_role text,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  allowed_keys constant text[] := array[
    'id', 'code', 'labelAr', 'labelEn', 'unitAr', 'unitEn', 'referenceUnitPrice',
    'quantityKind', 'maxQuantity', 'requiresPhoto', 'status', 'sortOrder', 'reason', 'kind', 'acType'
  ];
  state public.additional_work_catalog_state%rowtype;
  next_version integer;
  element jsonb;
  item_id bigint;
  current_item public.additional_work_catalog_items%rowtype;
  saved_item public.additional_work_catalog_items%rowtype;
  seen_ids bigint[] := '{}';
  seen_codes text[] := '{}';
  v_code text;
  v_label_ar text;
  v_label_en text;
  v_unit_ar text;
  v_unit_en text;
  reference_price numeric;
  v_quantity_kind text;
  v_max_quantity numeric;
  v_requires_photo boolean;
  item_status text;
  v_sort_order integer;
  v_kind text;
  v_ac_type text;
  reason text;
  action text;
  changed integer := 0;
begin
  if p_actor_role not in ('accountant', 'admin')
    or not public.additional_work_actor_has_role(p_actor_user_id, p_actor_role)
  then
    raise exception 'ADDITIONAL_WORK_ACTOR_INVALID';
  end if;

  select * into state from public.additional_work_catalog_state where id for update;
  if state.catalog_version <> coalesce(p_expected_catalog_version, -1) then
    raise exception 'ADDITIONAL_WORK_CATALOG_VERSION_CONFLICT';
  end if;
  next_version := state.catalog_version + 1;

  if p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 100
  then
    raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
  end if;

  for element in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(element) <> 'object'
      or exists (select 1 from jsonb_object_keys(element) k where not (k = any(allowed_keys)))
      or jsonb_typeof(element->'code') is distinct from 'string'
      or jsonb_typeof(element->'labelAr') is distinct from 'string'
      or jsonb_typeof(element->'labelEn') is distinct from 'string'
      or jsonb_typeof(element->'unitAr') is distinct from 'string'
      or jsonb_typeof(element->'unitEn') is distinct from 'string'
      or jsonb_typeof(element->'quantityKind') is distinct from 'string'
      or jsonb_typeof(element->'requiresPhoto') is distinct from 'boolean'
      or jsonb_typeof(element->'status') is distinct from 'string'
      or jsonb_typeof(element->'sortOrder') is distinct from 'number'
      or (element ? 'id' and jsonb_typeof(element->'id') not in ('number', 'null'))
      or (element ? 'reason' and jsonb_typeof(element->'reason') not in ('string', 'null'))
      or (element ? 'kind' and jsonb_typeof(element->'kind') <> 'string')
      or (element ? 'acType' and jsonb_typeof(element->'acType') not in ('string', 'null'))
    then
      raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
    end if;

    v_code := btrim(element->>'code');
    v_label_ar := btrim(element->>'labelAr');
    v_label_en := btrim(element->>'labelEn');
    v_unit_ar := btrim(element->>'unitAr');
    v_unit_en := btrim(element->>'unitEn');
    v_quantity_kind := element->>'quantityKind';
    v_requires_photo := (element->>'requiresPhoto')::boolean;
    item_status := element->>'status';
    reason := btrim(coalesce(element->>'reason', ''));
    reference_price := public.additional_work_parse_amount(element->'referenceUnitPrice', 1000000);
    v_max_quantity := public.additional_work_parse_amount(element->'maxQuantity', 99999999.99);
    begin
      v_sort_order := (element->>'sortOrder')::integer;
    exception when others then
      raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
    end;

    if v_code !~ '^[a-z][a-z0-9_]{1,63}$'
      or v_code = any(seen_codes)
      or length(v_label_ar) not between 1 and 300 or length(v_label_en) not between 1 and 300
      or length(v_unit_ar) not between 1 and 60 or length(v_unit_en) not between 1 and 60
      or v_quantity_kind not in ('integer', 'decimal')
      or item_status not in ('active', 'inactive')
      or reference_price is null
      or v_max_quantity is null or v_max_quantity <= 0
      or (v_quantity_kind = 'integer' and v_max_quantity <> trunc(v_max_quantity))
      or v_sort_order not between -100000 and 100000
      or (element->>'sortOrder')::numeric <> v_sort_order
      or length(reason) > 1000
    then
      raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
    end if;
    seen_codes := seen_codes || v_code;

    item_id := null;
    if element ? 'id' and jsonb_typeof(element->'id') = 'number' then
      begin
        item_id := (element->>'id')::bigint;
      exception when others then
        raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
      end;
    end if;

    if item_id is not null and (item_id <= 0 or (element->>'id')::numeric <> item_id) then
      raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
    end if;

    -- Saves are serialised by the catalog state lock above, so the stored kind cannot change under us.
    v_kind := null;
    v_ac_type := null;
    if item_id is not null then
      select c.kind, c.ac_type into v_kind, v_ac_type
      from public.additional_work_catalog_items c where c.id = item_id;
    end if;
    v_kind := coalesce(element->>'kind', v_kind, 'extra');
    if element ? 'acType' then
      v_ac_type := btrim(element->>'acType');
    elsif v_kind = 'extra' then
      v_ac_type := null;
    end if;
    if v_kind not in ('extra', 'installation')
      or (v_kind = 'installation') <> (v_ac_type is not null)
      or length(v_ac_type) not between 1 and 60
    then
      raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
    end if;

    if item_id is null then
      if exists (select 1 from public.additional_work_catalog_items where additional_work_catalog_items.code = v_code) then
        raise exception 'ADDITIONAL_WORK_CATALOG_CODE_EXISTS';
      end if;
      insert into public.additional_work_catalog_items (
        code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
        requires_photo, status, sort_order, kind, ac_type, created_by_user_id, updated_by_user_id
      ) values (
        v_code, v_label_ar, v_label_en, v_unit_ar, v_unit_en, reference_price, v_quantity_kind, v_max_quantity,
        v_requires_photo, item_status, v_sort_order, v_kind, v_ac_type, p_actor_user_id, p_actor_user_id
      )
      returning * into saved_item;

      insert into public.additional_work_catalog_events (
        catalog_item_id, action, catalog_version, before_state, after_state, reason,
        actor_user_id, actor_role, worker_request_id
      ) values (
        saved_item.id, 'created', next_version, null,
        to_jsonb(saved_item) - array['created_at', 'updated_at', 'created_by_user_id', 'updated_by_user_id'],
        reason, p_actor_user_id, p_actor_role, left(btrim(coalesce(p_worker_request_id, '')), 200)
      );
      perform public.write_additional_work_audit('additional_work_catalog_item', saved_item.id, saved_item.code, 'created',
        p_actor_user_id, p_actor_role, null, to_jsonb(saved_item), jsonb_build_object('workerRequestId',p_worker_request_id,'catalogVersion',next_version));
      changed := changed + 1;
    else
      if item_id = any(seen_ids) then
        raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
      end if;
      seen_ids := seen_ids || item_id;

      select * into current_item from public.additional_work_catalog_items where id = item_id for update;
      if not found or current_item.code <> v_code then
        raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
      end if;

      if (current_item.label_ar, current_item.label_en, current_item.unit_ar, current_item.unit_en,
          current_item.reference_unit_price, current_item.quantity_kind, current_item.max_quantity,
          current_item.requires_photo, current_item.status, current_item.sort_order, current_item.kind,
          current_item.ac_type)
        is distinct from
         (v_label_ar, v_label_en, v_unit_ar, v_unit_en, reference_price, v_quantity_kind, v_max_quantity,
          v_requires_photo, item_status, v_sort_order, v_kind, v_ac_type)
      then
        update public.additional_work_catalog_items
        set label_ar = v_label_ar,
            label_en = v_label_en,
            unit_ar = v_unit_ar,
            unit_en = v_unit_en,
            reference_unit_price = reference_price,
            quantity_kind = v_quantity_kind,
            max_quantity = v_max_quantity,
            requires_photo = v_requires_photo,
            status = item_status,
            sort_order = v_sort_order,
            kind = v_kind,
            ac_type = v_ac_type,
            updated_by_user_id = p_actor_user_id
        where id = item_id
        returning * into saved_item;

        action := case
          when current_item.status = 'inactive' and item_status = 'active' then 'activated'
          when current_item.status = 'active' and item_status = 'inactive' then 'deactivated'
          else 'updated'
        end;

        insert into public.additional_work_catalog_events (
          catalog_item_id, action, catalog_version, before_state, after_state, reason,
          actor_user_id, actor_role, worker_request_id
        ) values (
          item_id, action, next_version,
          to_jsonb(current_item) - array['created_at', 'updated_at', 'created_by_user_id', 'updated_by_user_id'],
          to_jsonb(saved_item) - array['created_at', 'updated_at', 'created_by_user_id', 'updated_by_user_id'],
          reason, p_actor_user_id, p_actor_role, left(btrim(coalesce(p_worker_request_id, '')), 200)
        );
        perform public.write_additional_work_audit('additional_work_catalog_item', saved_item.id, saved_item.code, action,
          p_actor_user_id, p_actor_role, to_jsonb(current_item), to_jsonb(saved_item), jsonb_build_object('workerRequestId',p_worker_request_id,'catalogVersion',next_version));
        changed := changed + 1;
      end if;
    end if;
  end loop;

  if changed > 0 then
    update public.additional_work_catalog_state
    set catalog_version = next_version, updated_by_user_id = p_actor_user_id, updated_at = now()
    where id;
  end if;

  return public.read_additional_work_catalog(true) || jsonb_build_object('changedItems', changed);
end;
$$;

revoke all on function public.read_additional_work_catalog(boolean) from public, anon, authenticated;
revoke all on function public.save_additional_work_catalog(integer, jsonb, bigint, text, text) from public, anon, authenticated;
grant execute on function public.read_additional_work_catalog(boolean) to service_role;
grant execute on function public.save_additional_work_catalog(integer, jsonb, bigint, text, text) to service_role;
