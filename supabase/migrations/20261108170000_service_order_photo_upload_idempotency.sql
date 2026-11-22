-- Idempotent single-photo uploads for the field app.
--
-- One logical upload is identified by a client-generated UUID that is bound to the
-- uploading account. The key, the order and the content hash are stored with the photo
-- row, so a retry (lost response, killed app, double tap, two concurrent requests)
-- returns the first result, and reusing the key for other content or another order is
-- rejected. The object key is derived from the same values, so concurrent retries
-- write the same storage object instead of creating a second one.
--
-- Legacy rows (no upload_key) are untouched; every new column is nullable for them.

alter table public.service_order_photos
  add column if not exists upload_key uuid,
  add column if not exists content_sha256 text,
  add column if not exists size_bytes integer,
  add column if not exists content_type text,
  add column if not exists object_key text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.service_order_photos'::regclass
      and conname = 'service_order_photos_upload_metadata_check'
  ) then
    alter table public.service_order_photos
      add constraint service_order_photos_upload_metadata_check
      check (
        upload_key is null
        or (
          uploaded_by_user_id is not null
          and content_sha256 ~ '^[0-9a-f]{64}$'
          and size_bytes between 1 and 8388608
          and content_type in ('image/jpeg', 'image/png', 'image/webp')
          and object_key is not null
          and length(object_key) between 1 and 512
        )
      );
  end if;
end
$$;

-- The key belongs to the account that created it.
create unique index if not exists service_order_photos_upload_key_uq
  on public.service_order_photos (uploaded_by_user_id, upload_key)
  where upload_key is not null;

-- One row per storage object.
create unique index if not exists service_order_photos_object_key_uq
  on public.service_order_photos (object_key)
  where object_key is not null;

create or replace function public.register_service_order_photo_upload(
  p_order_id bigint,
  p_actor_user_id bigint,
  p_actor_technician_id bigint,
  p_upload_key uuid,
  p_content_sha256 text,
  p_size_bytes integer,
  p_content_type text,
  p_image_name text,
  p_object_key text,
  p_image_url text,
  p_max_photos integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_order public.service_orders%rowtype;
  existing public.service_order_photos%rowtype;
  created public.service_order_photos%rowtype;
  v_count integer;
begin
  if coalesce(p_order_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or coalesce(p_actor_technician_id, 0) <= 0
     or p_upload_key is null
     or coalesce(p_content_sha256, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_size_bytes, 0) not between 1 and 8388608
     or coalesce(p_content_type, '') not in ('image/jpeg', 'image/png', 'image/webp')
     or coalesce(p_object_key, '') = ''
     or coalesce(p_image_url, '') = ''
     or coalesce(p_max_photos, 0) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'invalid photo upload arguments';
  end if;

  -- Serializes every upload for this order: concurrent requests with the same key
  -- see each other's row, and the per-order limit cannot be overrun.
  select service_order.* into current_order
  from public.service_orders service_order
  where service_order.id = p_order_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- A repeated key returns the first result, or is rejected if anything differs.
  select photo.* into existing
  from public.service_order_photos photo
  where photo.uploaded_by_user_id = p_actor_user_id
    and photo.upload_key = p_upload_key;

  if found then
    if existing.order_id = p_order_id and existing.content_sha256 = p_content_sha256 then
      return jsonb_build_object('outcome', 'replayed', 'photo', to_jsonb(existing));
    end if;
    return jsonb_build_object('outcome', 'key_conflict');
  end if;

  if current_order.status in ('canceled', 'cancelled') then
    return jsonb_build_object('outcome', 'inactive');
  end if;

  if not exists (
    select 1
    from public.technicians actor
    where actor.id = p_actor_technician_id
      and actor.user_id = p_actor_user_id
      and actor.status in ('available', 'busy')
  ) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;

  if current_order.technician_id is distinct from p_actor_technician_id
     and not exists (
       select 1
       from public.technicians member
       join public.technicians manager on manager.id = member.manager_technician_id
       where member.id = current_order.technician_id
         and member.team_role = 'member'
         and manager.id = p_actor_technician_id
         and manager.team_role = 'manager'
         and manager.manager_technician_id is null
     ) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;

  select count(*) into v_count
  from public.service_order_photos photo
  where photo.order_id = p_order_id;

  if v_count >= p_max_photos then
    return jsonb_build_object('outcome', 'limit_reached', 'photoCount', v_count);
  end if;

  insert into public.service_order_photos (
    order_id, image_name, image_url, uploaded_by_user_id,
    upload_key, content_sha256, size_bytes, content_type, object_key
  ) values (
    p_order_id, left(coalesce(nullif(p_image_name, ''), 'photo'), 160), p_image_url, p_actor_user_id,
    p_upload_key, p_content_sha256, p_size_bytes, p_content_type, p_object_key
  )
  returning * into created;

  return jsonb_build_object('outcome', 'created', 'photo', to_jsonb(created), 'photoCount', v_count + 1);
end;
$$;

revoke all on function public.register_service_order_photo_upload(bigint, bigint, bigint, uuid, text, integer, text, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.register_service_order_photo_upload(bigint, bigint, bigint, uuid, text, integer, text, text, text, text, integer)
  to service_role;

comment on function public.register_service_order_photo_upload(bigint, bigint, bigint, uuid, text, integer, text, text, text, text, integer) is
  'Registers one field-app photo per (uploader, upload key) under the order row lock; replays the first result and rejects a key reused with other content or another order.';
