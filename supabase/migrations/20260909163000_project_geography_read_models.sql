-- Add canonical school geography to the existing private project reporting
-- read model. The legacy function remains the single source of the published
-- baseline, execution facts, filters, pagination, and aggregate calculations;
-- this wrapper only enriches its already server-projected rows. CSV and JSON
-- therefore use the exact same bounded row population.

create index if not exists idx_project_sites_reporting_area_city_status
  on public.project_sites (project_id, project_area_id, project_area_city_id, status, source_presence_status, id)
  where project_area_city_id is not null;

create index if not exists idx_project_area_cities_reporting_city
  on public.project_area_cities (project_id, project_area_id, city_code, status, id);

alter function public.read_project_progress(bigint, jsonb)
  rename to read_project_progress_legacy;

create or replace function public.read_project_progress(
  p_project_id bigint,
  p_scope jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result jsonb;
  v_row jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_city jsonb;
begin
  -- The legacy function validates project scope, customer access, published
  -- baseline, and bounded pagination before this enrichment is reached.
  v_result := public.read_project_progress_legacy(p_project_id, p_scope);

  for v_row in select value from jsonb_array_elements(coalesce(v_result->'rows', '[]'::jsonb))
  loop
    v_city := null;
    select jsonb_build_object(
      'code', project_city.city_code,
      'nameAr', operational_city.name_ar,
      'nameEn', operational_city.name_en
    )
    into v_city
    from public.project_sites site
    join public.project_area_cities project_city
      on project_city.project_id = site.project_id
     and project_city.project_area_id = site.project_area_id
     and project_city.id = site.project_area_city_id
    join public.operational_cities operational_city
      on operational_city.code = project_city.city_code
    where site.project_id = p_project_id
      and site.site_code = v_row->>'schoolCode'
    order by site.id
    limit 1;

    v_city := coalesce(v_city, jsonb_build_object('code', '', 'nameAr', '', 'nameEn', ''));
    v_rows := v_rows || jsonb_build_array(
      v_row || jsonb_build_object(
        'city', v_city,
        'cityCode', coalesce(v_city->>'code', ''),
        'cityNameAr', coalesce(v_city->>'nameAr', ''),
        'cityNameEn', coalesce(v_city->>'nameEn', ''),
        'educationOffice', coalesce((
          select site.education_office
          from public.project_sites site
          where site.project_id = p_project_id
            and site.site_code = v_row->>'schoolCode'
          order by site.id
          limit 1
        ), '')
      )
    );
  end loop;

  return jsonb_set(v_result, '{rows}', v_rows, true);
end;
$$;

revoke all on function public.read_project_progress_legacy(bigint, jsonb)
  from public, anon, authenticated;
revoke all on function public.read_project_progress(bigint, jsonb)
  from public, anon, authenticated;
grant execute on function public.read_project_progress(bigint, jsonb)
  to service_role;
