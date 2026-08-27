create or replace function public.claim_import_job_chunk(
  p_job_id text,
  p_stale_before timestamptz,
  p_claim_token timestamptz
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  job_row public.import_jobs%rowtype;
  chunk_row public.import_job_chunks%rowtype;
begin
  if nullif(btrim(p_job_id), '') is null or length(p_job_id) > 160 then
    raise exception 'invalid import job id';
  end if;
  if p_stale_before is null or p_claim_token is null then
    raise exception 'claim timestamps are required';
  end if;

  select * into job_row
  from public.import_jobs
  where id = p_job_id;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if job_row.status in ('completed', 'failed') then
    return jsonb_build_object('outcome', 'terminal', 'job', to_jsonb(job_row));
  end if;

  select * into chunk_row
  from public.import_job_chunks
  where job_id = p_job_id
    and processed_at is null
    and (processing_at is null or processing_at < p_stale_before)
  order by chunk_index
  for update skip locked
  limit 1;

  if not found then
    if exists (
      select 1 from public.import_job_chunks
      where job_id = p_job_id and processed_at is null
    ) then
      return jsonb_build_object('outcome', 'busy', 'job', to_jsonb(job_row));
    end if;

    update public.import_jobs
    set status = 'completed',
        completed_at = coalesce(completed_at, now()),
        updated_at = now()
    where id = p_job_id
    returning * into job_row;
    return jsonb_build_object('outcome', 'completed', 'job', to_jsonb(job_row));
  end if;

  update public.import_job_chunks
  set processing_at = p_claim_token,
      attempt_count = attempt_count + 1,
      last_error = ''
  where job_id = chunk_row.job_id and chunk_index = chunk_row.chunk_index
  returning * into chunk_row;

  update public.import_jobs
  set status = 'processing',
      started_at = coalesce(started_at, now()),
      last_error = '',
      updated_at = now()
  where id = p_job_id
  returning * into job_row;

  return jsonb_build_object(
    'outcome', 'claimed',
    'job', to_jsonb(job_row),
    'chunk', to_jsonb(chunk_row)
  );
end;
$$;

create or replace function public.complete_import_job_chunk(
  p_job_id text,
  p_chunk_index integer,
  p_claim_token timestamptz,
  p_processed_count integer,
  p_remaining_orders jsonb default '[]'::jsonb,
  p_report jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  chunk_row public.import_job_chunks%rowtype;
  job_row public.import_jobs%rowtype;
  remaining_orders jsonb := coalesce(p_remaining_orders, '[]'::jsonb);
  report jsonb := coalesce(p_report, '{}'::jsonb);
  skipped_orders jsonb;
begin
  if p_chunk_index < 0 or p_claim_token is null or p_processed_count < 0 or p_processed_count > 1000 then
    raise exception 'invalid import chunk completion';
  end if;
  if jsonb_typeof(remaining_orders) <> 'array' or jsonb_typeof(report) <> 'object' then
    raise exception 'invalid import chunk completion payload';
  end if;

  select * into chunk_row
  from public.import_job_chunks
  where job_id = p_job_id
    and chunk_index = p_chunk_index
    and processed_at is null
    and processing_at = p_claim_token
  for update;

  if not found then
    return jsonb_build_object('outcome', 'claim_lost');
  end if;

  if jsonb_array_length(remaining_orders) > 0 then
    update public.import_job_chunks
    set orders_json = remaining_orders,
        row_count = jsonb_array_length(remaining_orders),
        processing_at = null,
        last_error = ''
    where job_id = p_job_id and chunk_index = p_chunk_index;
  else
    update public.import_job_chunks
    set orders_json = '[]'::jsonb,
        row_count = 0,
        processed_at = now(),
        processing_at = null,
        last_error = ''
    where job_id = p_job_id and chunk_index = p_chunk_index;
  end if;

  skipped_orders := case
    when jsonb_typeof(report->'skippedOrders') = 'array' then report->'skippedOrders'
    else '[]'::jsonb
  end;

  update public.import_jobs
  set processed_rows = least(total_rows, processed_rows + p_processed_count),
      imported_count = imported_count + greatest(0, coalesce((report->>'importedCount')::integer, 0)),
      created_count = created_count + greatest(0, coalesce((report->>'createdCount')::integer, 0)),
      updated_count = updated_count + greatest(0, coalesce((report->>'updatedCount')::integer, 0)),
      archived_count = archived_count + greatest(0, coalesce((report->>'archivedCount')::integer, 0)),
      restored_count = restored_count + greatest(0, coalesce((report->>'restoredCount')::integer, 0)),
      unchanged_count = unchanged_count + greatest(0, coalesce((report->>'unchangedCount')::integer, 0)),
      skipped_count = skipped_count + greatest(0, coalesce((report->>'skippedCount')::integer, 0)),
      skipped_orders_json = coalesce(skipped_orders_json, '[]'::jsonb) || skipped_orders,
      status = case
        when not exists (
          select 1 from public.import_job_chunks
          where job_id = p_job_id and processed_at is null
        ) then 'completed'
        else 'processing'
      end,
      completed_at = case
        when not exists (
          select 1 from public.import_job_chunks
          where job_id = p_job_id and processed_at is null
        ) then coalesce(completed_at, now())
        else completed_at
      end,
      last_error = '',
      updated_at = now()
  where id = p_job_id
  returning * into job_row;

  return jsonb_build_object('outcome', 'completed', 'job', to_jsonb(job_row));
end;
$$;

create or replace function public.fail_import_job_chunk(
  p_job_id text,
  p_chunk_index integer,
  p_claim_token timestamptz,
  p_error text,
  p_max_attempts integer default 3
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  chunk_row public.import_job_chunks%rowtype;
  job_row public.import_jobs%rowtype;
  exhausted boolean;
  safe_error text := left(coalesce(p_error, 'Import job failed'), 1000);
begin
  select * into chunk_row
  from public.import_job_chunks
  where job_id = p_job_id
    and chunk_index = p_chunk_index
    and processed_at is null
    and processing_at = p_claim_token
  for update;

  if not found then
    return jsonb_build_object('outcome', 'claim_lost');
  end if;

  exhausted := chunk_row.attempt_count >= greatest(1, least(coalesce(p_max_attempts, 3), 10));
  update public.import_job_chunks
  set processing_at = null, last_error = safe_error
  where job_id = p_job_id and chunk_index = p_chunk_index;

  update public.import_jobs
  set status = case when exhausted then 'failed' else 'processing' end,
      last_error = safe_error,
      updated_at = now()
  where id = p_job_id
  returning * into job_row;

  return jsonb_build_object(
    'outcome', case when exhausted then 'failed' else 'retry' end,
    'attempts', chunk_row.attempt_count,
    'job', to_jsonb(job_row)
  );
end;
$$;

revoke all on function public.claim_import_job_chunk(text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.complete_import_job_chunk(text, integer, timestamptz, integer, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.fail_import_job_chunk(text, integer, timestamptz, text, integer) from public, anon, authenticated;
grant execute on function public.claim_import_job_chunk(text, timestamptz, timestamptz) to service_role;
grant execute on function public.complete_import_job_chunk(text, integer, timestamptz, integer, jsonb, jsonb) to service_role;
grant execute on function public.fail_import_job_chunk(text, integer, timestamptz, text, integer) to service_role;
