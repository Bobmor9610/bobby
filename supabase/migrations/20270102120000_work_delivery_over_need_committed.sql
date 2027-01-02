-- Owner decision 2027-01-02: the over_need warning counts committed deliveries, not only received ones.
-- Remaining need = planned - cancelled (the site line) less what the other deliveries of the site and
-- type have received (delivered, partial: received_qty) and less what they have committed and not yet
-- received (scheduled, in_transit, problem: qty). A cancelled delivery counts nothing and warns nothing.
-- Warning only: nothing is blocked. create or replace keeps the existing grants (service_role only).
create or replace function public.work_delivery_warnings(p_delivery_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when d.status <> 'cancelled' and d.qty > coalesce((
      select l.planned_qty - l.cancelled_qty from public.work_site_lines l
      where l.site_id = d.site_id and l.equipment_type_id = d.equipment_type_id), 0)
    - (select coalesce(sum(case when o.status in ('delivered', 'partial') then o.received_qty else o.qty end), 0)
      from public.work_deliveries o
      where o.site_id = d.site_id and o.equipment_type_id = d.equipment_type_id and o.id <> d.id
        and o.status in ('delivered', 'partial', 'scheduled', 'in_transit', 'problem'))
    then '["over_need"]'::jsonb else '[]'::jsonb end
  from public.work_deliveries d where d.id = p_delivery_id;
$$;
