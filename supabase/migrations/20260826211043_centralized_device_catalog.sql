create table public.service_device_types (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name_ar text not null check (char_length(btrim(name_ar)) between 2 and 120),
  name_en text not null check (char_length(btrim(name_en)) between 2 and 120),
  ac_type text not null check (ac_type in ('split','window','concealed','package','duct','cassette','other')),
  aliases text[] not null default '{}',
  is_active boolean not null default true,
  sort_order integer not null default 0 check (sort_order between 0 and 10000),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.service_device_catalog_state (
  id smallint primary key default 1 check (id = 1),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  updated_by_user_id text,
  updated_by_role text
);

insert into public.service_device_types (code, name_ar, name_en, ac_type, aliases, sort_order) values
  ('split', 'مكيف سبليت', 'Split AC', 'split', array['سبليت','split'], 10),
  ('window', 'مكيف شباك', 'Window AC', 'window', array['شباك','window'], 20),
  ('concealed', 'مكيف مخفي', 'Concealed AC', 'concealed', array['مخفي','concealed'], 30),
  ('package', 'مكيف دولابي / باكيج', 'Package AC', 'package', array['دولابي','باكيج','package'], 40)
on conflict (code) do nothing;

insert into public.service_device_catalog_state (id, revision) values (1, 1)
on conflict (id) do nothing;

create index service_device_types_active_sort_idx
  on public.service_device_types (sort_order, code) where is_active;
create index if not exists reference_catalog_audit_catalog_time_idx
  on public.reference_catalog_audit_events (catalog_name, occurred_at desc, id desc);

create or replace function public.audit_reference_catalog_change()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  old_data jsonb;
  new_data jsonb;
  changed_code text;
begin
  old_data := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) else null end;
  new_data := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) else null end;
  changed_code := coalesce(new_data->>'code', old_data->>'code', '');
  insert into public.reference_catalog_audit_events
    (catalog_name, record_code, action, before_data, after_data, actor_user_id, actor_role)
  values
    (tg_table_name, changed_code, lower(tg_op), old_data, new_data,
     coalesce(nullif(current_setting('app.actor_user_id', true), ''), nullif(current_setting('request.jwt.claim.sub', true), '')),
     coalesce(nullif(current_setting('app.actor_role', true), ''), current_user));
  return coalesce(new, old);
end;
$$;

create trigger audit_service_device_types
after insert or update or delete on public.service_device_types
for each row execute function public.audit_reference_catalog_change();

create trigger service_device_types_set_updated_at
before update on public.service_device_types
for each row execute function public.set_updated_at();

create or replace function public.replace_service_device_catalog(
  p_expected_revision integer,
  p_items jsonb,
  p_actor_user_id text,
  p_actor_role text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  current_revision integer;
  item jsonb;
  item_codes text[] := '{}';
  item_code text;
  active_count integer := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'device catalog must contain 1 to 100 items' using errcode = '22023';
  end if;

  select revision into current_revision
  from public.service_device_catalog_state where id = 1 for update;

  if p_expected_revision is distinct from current_revision then
    return jsonb_build_object('outcome', 'stale_revision', 'revision', current_revision);
  end if;

  perform set_config('app.actor_user_id', coalesce(p_actor_user_id, ''), true);
  perform set_config('app.actor_role', coalesce(p_actor_role, ''), true);

  for item in select value from jsonb_array_elements(p_items)
  loop
    item_code := lower(btrim(coalesce(item->>'code', '')));
    if item_code !~ '^[a-z][a-z0-9_]{1,39}$'
       or char_length(btrim(coalesce(item->>'nameAr', ''))) not between 2 and 120
       or char_length(btrim(coalesce(item->>'nameEn', ''))) not between 2 and 120
       or coalesce(item->>'acType', '') not in ('split','window','concealed','package','duct','cassette','other') then
      raise exception 'invalid device catalog item' using errcode = '22023';
    end if;
    if item_code = any(item_codes) then
      raise exception 'duplicate device catalog code' using errcode = '22023';
    end if;
    item_codes := array_append(item_codes, item_code);
    if coalesce((item->>'isActive')::boolean, true) then active_count := active_count + 1; end if;

    insert into public.service_device_types
      (code, name_ar, name_en, ac_type, aliases, is_active, sort_order)
    values
      (item_code, btrim(item->>'nameAr'), btrim(item->>'nameEn'), item->>'acType',
       coalesce(array(select jsonb_array_elements_text(coalesce(item->'aliases', '[]'::jsonb))), '{}'),
       coalesce((item->>'isActive')::boolean, true), coalesce((item->>'sortOrder')::integer, 0))
    on conflict (code) do update set
      name_ar = excluded.name_ar, name_en = excluded.name_en, ac_type = excluded.ac_type,
      aliases = excluded.aliases, is_active = excluded.is_active, sort_order = excluded.sort_order,
      version = public.service_device_types.version + 1;
  end loop;

  if active_count = 0 then
    raise exception 'at least one active device type is required' using errcode = '22023';
  end if;

  update public.service_device_types set is_active = false, version = version + 1
  where not (code = any(item_codes)) and is_active;

  update public.service_device_catalog_state
  set revision = revision + 1, updated_at = now(), updated_by_user_id = nullif(p_actor_user_id, ''), updated_by_role = nullif(p_actor_role, '')
  where id = 1 returning revision into current_revision;

  return jsonb_build_object('outcome', 'updated', 'revision', current_revision);
end;
$$;

alter table public.service_device_types enable row level security;
alter table public.service_device_catalog_state enable row level security;

revoke all on table public.service_device_types, public.service_device_catalog_state from public, anon, authenticated;
grant select, insert, update on table public.service_device_types to service_role;
grant select, update on table public.service_device_catalog_state to service_role;
revoke all on function public.replace_service_device_catalog(integer, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.replace_service_device_catalog(integer, jsonb, text, text) to service_role;
