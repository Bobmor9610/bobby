-- Consume an optional preview exactly once in the job/chunk transaction.
create or replace function public.create_import_job(
  p_job jsonb,
  p_chunks jsonb,
  p_preview_id text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  job_payload jsonb := coalesce(p_job, '{}'::jsonb);
  chunks_payload jsonb := coalesce(p_chunks, '[]'::jsonb);
  v_job_id text := btrim(coalesce(p_job->>'id', ''));
  total_rows integer;
  chunk_rows integer;
  job_row public.import_jobs%rowtype;
begin
  if jsonb_typeof(job_payload) <> 'object' or jsonb_typeof(chunks_payload) <> 'array' then
    raise exception 'invalid import job payload';
  end if;
  if v_job_id = '' or length(v_job_id) > 160 then
    raise exception 'invalid import job id';
  end if;
  if jsonb_array_length(chunks_payload) < 1 or jsonb_array_length(chunks_payload) > 1000 then
    raise exception 'invalid import job chunk count';
  end if;

  total_rows := coalesce((job_payload->>'total_rows')::integer, 0);
  select coalesce(sum(row_count), 0)::integer into chunk_rows
  from jsonb_to_recordset(chunks_payload) as chunk(row_count integer);
  if total_rows < 1 or total_rows > 10000 or chunk_rows <> total_rows then
    raise exception 'import job row count does not match chunks';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(chunks_payload) as chunk(job_id text, chunk_index integer, row_count integer, orders_json jsonb)
    where chunk.job_id is distinct from v_job_id
      or chunk.chunk_index < 0
      or chunk.row_count < 1
      or jsonb_typeof(chunk.orders_json) <> 'array'
      or jsonb_array_length(chunk.orders_json) <> chunk.row_count
  ) then
    raise exception 'invalid import job chunk payload';
  end if;

  -- DELETE takes the row lock. A competing consumer waits, then finds no row.
  -- Any later insert failure rolls this consumption back with the job/chunks.
  if nullif(btrim(coalesce(p_preview_id, '')), '') is not null then
    delete from public.import_previews where id = btrim(p_preview_id);
    if not found then
      raise exception 'IMPORT_PREVIEW_UNAVAILABLE' using errcode = 'PT409';
    end if;
  end if;

  insert into public.import_jobs (
    id, file_name, status, orders_json, total_rows, processed_rows,
    imported_count, created_count, updated_count, archived_count, restored_count,
    unchanged_count, skipped_count, skipped_orders_json, last_error,
    created_by_user_id, created_by_role, created_at, updated_at
  ) values (
    v_job_id,
    left(coalesce(nullif(btrim(job_payload->>'file_name'), ''), 'Excel'), 500),
    'pending',
    '[]'::jsonb,
    total_rows,
    0, 0, 0, 0, 0, 0, 0, 0,
    '[]'::jsonb,
    '',
    nullif(job_payload->>'created_by_user_id', '')::bigint,
    left(coalesce(job_payload->>'created_by_role', ''), 80),
    coalesce(nullif(job_payload->>'created_at', '')::timestamptz, now()),
    coalesce(nullif(job_payload->>'updated_at', '')::timestamptz, now())
  );

  insert into public.import_job_chunks (
    job_id, chunk_index, row_count, orders_json, created_at
  )
  select
    chunk.job_id,
    chunk.chunk_index,
    chunk.row_count,
    chunk.orders_json,
    coalesce(chunk.created_at, now())
  from jsonb_to_recordset(chunks_payload) as chunk(
    job_id text,
    chunk_index integer,
    row_count integer,
    orders_json jsonb,
    created_at timestamptz
  );


  select * into job_row from public.import_jobs where id = v_job_id;
  return to_jsonb(job_row);
end;
$$;

revoke all on function public.create_import_job(jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.create_import_job(jsonb, jsonb, text) to service_role;
