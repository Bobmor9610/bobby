alter table if exists public.import_job_chunks
  add column if not exists attempt_count integer not null default 0,
  add column if not exists processing_at timestamptz,
  add column if not exists last_error text not null default '';

create index if not exists idx_import_job_chunks_claim
  on public.import_job_chunks(job_id, processed_at, processing_at, chunk_index);
