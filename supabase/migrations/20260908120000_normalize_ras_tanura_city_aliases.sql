-- Keep source spellings compatible with the canonical technician coverage key.
update public.operational_cities
set aliases = (
  select array_agg(distinct alias_value order by alias_value)
  from unnest(aliases || array[
    'Ras Tanura',
    'Ras Tanurah',
    'rastanura',
    'راس تنورة',
    'رأس تنورة',
    'رأس تنوره'
  ]) as alias_value
),
updated_at = now(),
version = version + 1
where code = 'ras_tanura'
  and not aliases @> array[
    'Ras Tanura',
    'Ras Tanurah',
    'rastanura',
    'راس تنورة',
    'رأس تنورة',
    'رأس تنوره'
  ];
