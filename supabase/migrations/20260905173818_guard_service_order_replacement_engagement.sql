drop index public.customer_interactions_subject_history;
alter index public.customer_interactions_service_order_history_idx
  rename to customer_interactions_subject_history;
drop index public.customer_follow_ups_subject_idx;

create or replace function public.replace_service_orders_for_date(
  p_date date,
  p_retained_request_numbers text[] default '{}'::text[]
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_retained text[] := coalesce(p_retained_request_numbers, '{}'::text[]);
  v_order_ids bigint[] := '{}'::bigint[];
begin
  if p_date is null then
    raise exception using errcode = '22023', message = 'replacement date is required';
  end if;

  select coalesce(array_agg(candidate.id order by candidate.id), '{}'::bigint[])
  into v_order_ids
  from (
    select service_order.id
    from public.service_orders service_order
    where coalesce(service_order.scheduled_date, service_order.preferred_date, (service_order.created_at at time zone 'UTC')::date) = p_date
      and not (service_order.request_number = any(v_retained))
    order by service_order.id
    for update
  ) candidate;

  if cardinality(v_order_ids) > 0 and exists (
    select 1
    from public.customer_interactions
    where service_order_id = any(v_order_ids)
    union all
    select 1
    from public.customer_follow_ups
    where service_order_id = any(v_order_ids)
    union all
    select 1
    from public.customer_feedback
    where service_order_id = any(v_order_ids)
  ) then
    raise exception using
      errcode = '23503',
      message = 'SERVICE_ORDER_REPLACEMENT_ENGAGEMENT_CONFLICT';
  end if;

  if cardinality(v_order_ids) > 0 then
    delete from public.service_order_photos where order_id = any(v_order_ids);
    delete from public.notifications where related_order_id = any(v_order_ids);
    delete from public.service_order_archives where original_order_id = any(v_order_ids);
    delete from public.service_orders where id = any(v_order_ids);
  end if;

  return jsonb_build_object(
    'date', p_date,
    'retained_count', cardinality(v_retained),
    'removed_count', cardinality(v_order_ids)
  );
end;
$$;

revoke all on function public.replace_service_orders_for_date(date, text[]) from public, anon, authenticated;
grant execute on function public.replace_service_orders_for_date(date, text[]) to service_role;
