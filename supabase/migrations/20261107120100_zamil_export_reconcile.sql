-- Read-only comparison of a Zamil CSV export with stored orders. Never writes.
create function public.reconcile_zamil_export(p_rows jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
  with file_rows as (
    select distinct on (upper(btrim(r.wo))) upper(btrim(r.wo)) wo,btrim(coalesce(r.status,'')) status
    from jsonb_to_recordset(p_rows) r(wo text,status text)
    where btrim(coalesce(r.wo,''))<>''
    order by upper(btrim(r.wo))
  ),
  compared as (
    select f.wo,f.status file_status,o.id order_id,o.status local_status,btrim(coalesce(o.zamil_status,'')) local_zamil_status
    from file_rows f
    left join lateral (
      select so.id,so.status,so.zamil_status from public.service_orders so
      where upper(btrim(so.external_work_order_id))=f.wo order by so.id desc limit 1
    ) o on true
  ),
  differs as (
    select * from compared where order_id is not null and lower(file_status)<>lower(local_zamil_status)
  )
  select jsonb_build_object(
    'fileRows',jsonb_array_length(p_rows),
    'uniqueWorkOrders',(select count(*) from file_rows),
    'matched',(select count(*) from compared where order_id is not null),
    'missingCount',(select count(*) from compared where order_id is null),
    'missing',coalesce((select jsonb_agg(wo order by wo) from (select wo from compared where order_id is null order by wo limit 200) m),'[]'),
    'statusDifferenceCount',(select count(*) from differs),
    'statusDifferences',coalesce((select jsonb_agg(jsonb_build_object('wo',wo,'orderId',order_id,'fileStatus',file_status,'zamilStatus',local_zamil_status,'localStatus',local_status) order by wo)
      from (select * from differs order by wo limit 200) d),'[]')
  );
$$;
revoke all on function public.reconcile_zamil_export(jsonb) from public,anon,authenticated;
grant execute on function public.reconcile_zamil_export(jsonb) to service_role;
