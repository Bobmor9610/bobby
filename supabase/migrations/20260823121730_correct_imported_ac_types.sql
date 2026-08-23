-- Repair imported AC types from the device description itself. Some legacy
-- Zamil sync paths persisted `split` even when the product name said Window AC.
with classified as (
  select
    id,
    case
      when lower(coalesce(service_items_json::text, '')) ~ '(window|شباك)' then 'window'
      when lower(coalesce(service_items_json::text, '')) ~ '(cassette|كاسيت)' then 'cassette'
      when lower(coalesce(service_items_json::text, '')) ~ '(concealed|مخفي)' then 'concealed'
      when lower(coalesce(service_items_json::text, '')) ~ '(duct|دكت)' then 'duct'
      when lower(coalesce(service_items_json::text, '')) ~ '(split|سبلت|سبليت)' then 'split'
      else null
    end as corrected_type
  from public.service_orders
  where jsonb_typeof(service_items_json) = 'array'
)
update public.service_orders as orders
set ac_type = classified.corrected_type
from classified
where orders.id = classified.id
  and classified.corrected_type is not null
  and orders.ac_type is distinct from classified.corrected_type;

with rebuilt as (
  select
    orders.id,
    jsonb_agg(
      case
        when lower(concat_ws(' ', item->>'name', item->>'description', item->>'type')) ~ '(window|شباك)'
          then jsonb_set(item, '{type}', to_jsonb('window'::text), true)
        when lower(concat_ws(' ', item->>'name', item->>'description', item->>'type')) ~ '(cassette|كاسيت)'
          then jsonb_set(item, '{type}', to_jsonb('cassette'::text), true)
        when lower(concat_ws(' ', item->>'name', item->>'description', item->>'type')) ~ '(concealed|مخفي)'
          then jsonb_set(item, '{type}', to_jsonb('concealed'::text), true)
        when lower(concat_ws(' ', item->>'name', item->>'description', item->>'type')) ~ '(duct|دكت)'
          then jsonb_set(item, '{type}', to_jsonb('duct'::text), true)
        when lower(concat_ws(' ', item->>'name', item->>'description', item->>'type')) ~ '(split|سبلت|سبليت)'
          then jsonb_set(item, '{type}', to_jsonb('split'::text), true)
        else item
      end
      order by ordinal
    ) as corrected_items
  from public.service_orders as orders
  cross join lateral jsonb_array_elements(orders.service_items_json) with ordinality as entries(item, ordinal)
  where jsonb_typeof(orders.service_items_json) = 'array'
  group by orders.id
)
update public.service_orders as orders
set service_items_json = rebuilt.corrected_items
from rebuilt
where orders.id = rebuilt.id
  and orders.service_items_json is distinct from rebuilt.corrected_items;
