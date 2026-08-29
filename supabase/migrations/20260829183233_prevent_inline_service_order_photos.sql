do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.service_order_photos'::regclass
      and conname = 'service_order_photos_storage_reference_check'
  ) then
    alter table public.service_order_photos
      add constraint service_order_photos_storage_reference_check
      check (image_url !~* '^[[:space:]]*data:')
      not valid;
  end if;
end
$$;

comment on constraint service_order_photos_storage_reference_check
  on public.service_order_photos is
  'New photo rows must reference owned object storage; legacy inline data URLs remain recoverable until backfilled.';
