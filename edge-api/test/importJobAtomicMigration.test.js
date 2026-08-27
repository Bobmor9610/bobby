import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260815020642_atomic_import_job_chunk_processing.sql",
  import.meta.url
);
const creationMigrationUrl = new URL(
  "../../supabase/migrations/20260815022103_atomic_import_job_creation.sql",
  import.meta.url
);

test("import chunk RPCs enforce atomic claims and service-role-only execution", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /for update skip locked/i);
  assert.match(sql, /processing_at\s*=\s*p_claim_token/i);
  assert.match(sql, /and processing_at\s*=\s*p_claim_token/i);
  assert.match(sql, /processed_rows\s*=\s*least\(total_rows, processed_rows \+ p_processed_count\)/i);
  assert.match(sql, /security invoker/gi);
  assert.match(sql, /set search_path\s*=\s*''/gi);

  for (const functionName of [
    "claim_import_job_chunk",
    "complete_import_job_chunk",
    "fail_import_job_chunk",
  ]) {
    assert.match(sql, new RegExp(`revoke all on function public\\.${functionName}\\([\\s\\S]*?from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant execute on function public\\.${functionName}\\([\\s\\S]*?to service_role`, "i"));
  }
});

test("import job creation is one service-role-only transaction with bounded chunks", async () => {
  const sql = await readFile(creationMigrationUrl, "utf8");

  assert.match(sql, /create or replace function public\.create_import_job/i);
  assert.match(sql, /jsonb_array_length\(chunks_payload\) < 1/i);
  assert.match(sql, /chunk_rows <> total_rows/i);
  assert.match(sql, /insert into public\.import_jobs/i);
  assert.match(sql, /insert into public\.import_job_chunks/i);
  assert.match(sql, /delete from public\.import_previews/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path\s*=\s*''/i);
  assert.match(sql, /revoke all on function public\.create_import_job\([\s\S]*?from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.create_import_job\([\s\S]*?to service_role/i);
});
