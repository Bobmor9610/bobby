import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260815020642_atomic_import_job_chunk_processing.sql",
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
