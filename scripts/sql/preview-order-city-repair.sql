-- READ ONLY. Run on the explicitly selected provider after the canonical-city migration.
-- No order/customer rows are exported: only city-level diagnostic counts.
-- Work date is an operator input; do not substitute created_at for it.
begin read only;
with candidates as (
 select o.city,public.resolve_order_city_code(o.city) proposed_city_code
 from public.service_orders o
 where o.technician_id is not null and o.status<>'canceled'
  and coalesce(o.scheduled_date,o.preferred_date)='2026-11-04'::date
  and nullif(btrim(o.city_code),'') is null
)
select city,proposed_city_code,count(*) order_count,
 case when proposed_city_code is null then 'review' else 'unique_active_match' end resolution
from candidates group by city,proposed_city_code order by city;
commit;
