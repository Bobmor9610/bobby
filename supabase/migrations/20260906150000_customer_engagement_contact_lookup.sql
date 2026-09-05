create or replace function public.read_customer_engagement_contact(
  p_actor_user_id bigint,
  p_actor_role text,
  p_service_order_id bigint,
  p_complaint_case_id bigint,
  p_project_id bigint,
  p_project_site_id bigint
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_subject_count integer :=
    (p_service_order_id is not null)::integer
    + (p_complaint_case_id is not null)::integer
    + (p_project_site_id is not null)::integer;
  v_result jsonb;
begin
  if not public.is_customer_engagement_actor(
    p_actor_user_id,
    v_role,
    array['admin', 'customer_service']::text[]
  ) then
    raise exception using errcode = '42501', message = 'CUSTOMER_ENGAGEMENT_ACCESS_DENIED';
  end if;

  if v_subject_count <> 1
     or (p_project_id is null) <> (p_project_site_id is null) then
    raise exception using errcode = '22023', message = 'CUSTOMER_ENGAGEMENT_SUBJECT_INVALID';
  end if;

  if p_service_order_id is not null then
    select pg_catalog.jsonb_build_object(
      'subject_reference', coalesce(
        nullif(btrim(order_row.external_order_id), ''),
        nullif(btrim(order_row.request_number), ''),
        nullif(btrim(order_row.external_work_order_id), ''),
        '—'
      ),
      'subject_name', coalesce(nullif(btrim(order_row.customer_name), ''), '—'),
      'contact_name', coalesce(btrim(order_row.customer_name), ''),
      'contact_phone', coalesce(btrim(order_row.phone), ''),
      'whatsapp_phone', coalesce(
        nullif(btrim(order_row.whatsapp_phone), ''),
        nullif(btrim(order_row.phone), ''),
        ''
      )
    ) into v_result
    from public.service_orders order_row
    where order_row.id = p_service_order_id;
  elsif p_complaint_case_id is not null then
    select pg_catalog.jsonb_build_object(
      'subject_reference', coalesce(nullif(btrim(complaint.reference), ''), '—'),
      'subject_name', coalesce(nullif(btrim(complaint.customer_name), ''), '—'),
      'contact_name', coalesce(btrim(complaint.customer_name), ''),
      'contact_phone', coalesce(btrim(complaint.customer_phone), ''),
      'whatsapp_phone', coalesce(btrim(complaint.customer_phone), '')
    ) into v_result
    from public.complaint_cases complaint
    where complaint.id = p_complaint_case_id;
  else
    select pg_catalog.jsonb_build_object(
      'subject_reference', coalesce(nullif(btrim(school.site_code), ''), '—'),
      'subject_name', coalesce(nullif(btrim(school.name), ''), '—'),
      'contact_name', coalesce(btrim(school.contact_name), ''),
      'contact_phone', coalesce(btrim(school.contact_phone), ''),
      'whatsapp_phone', coalesce(btrim(school.contact_phone), '')
    ) into v_result
    from public.project_sites school
    where school.id = p_project_site_id
      and school.project_id = p_project_id
      and school.site_type = 'school';
  end if;

  return v_result;
end;
$$;

revoke all on function public.read_customer_engagement_contact(
  bigint, text, bigint, bigint, bigint, bigint
) from public, anon, authenticated;

grant execute on function public.read_customer_engagement_contact(
  bigint, text, bigint, bigint, bigint, bigint
) to service_role;
