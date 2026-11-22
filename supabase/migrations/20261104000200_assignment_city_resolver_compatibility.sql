-- Forward fix: preserve the already-applied canonical-city migration.
-- Compatibility spellings never create/activate a city or rewrite provider labels.
-- Keep parity with assignmentGeographyService.js; PostgreSQL regression checks cover every alias.
create or replace function public.resolve_order_city_code(p_label text)
returns text language sql stable security invoker set search_path='' as $$
 with compatibility(code,label) as (values
  ('ahsa','hofuf'),('ahsa','al hassa'),('ahsa','alhassa'),
  ('ahsa','hassa'),('ahsa','al ahsa'),('ahsa','alahsa'),
  ('abqaiq','bqaiq'),('abqaiq','buqyq'),('abqaiq','buqayq'),
  ('madinah','medina'),('buraidah','buraydah'),('buraidah','buraida'),
  ('ras_tanura','ras tanurah'),('ras_tanura','rastanura'),
  ('kharj','al kharj'),('ula','al ula'),
  ('unayzah','unaizah'),('unayzah','unaiza'),('baha','al baha')
 ), labels as (
  select c.code,a.label from public.operational_cities c
  cross join lateral unnest(array[c.code,c.name_ar,c.name_en] || c.aliases) a(label)
  where c.is_active
  union all
  select c.code,a.label from public.operational_cities c
  join compatibility a on a.code=c.code where c.is_active
 ), matches as (
  select distinct code from labels
  where public.normalize_order_city_label(p_label)<>''
    and public.normalize_order_city_label(label)=public.normalize_order_city_label(p_label)
 ) select case when count(*)=1 and min(code)<>'qassim' then min(code) end from matches;
$$;
revoke all on function public.resolve_order_city_code(text) from public,anon,authenticated;
grant execute on function public.resolve_order_city_code(text) to service_role;
