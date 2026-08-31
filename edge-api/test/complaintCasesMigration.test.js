import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260824200505_independent_complaint_cases.sql",
  import.meta.url,
);

test("legacy complaint migration accepts text and timestamptz completion columns", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(
    sql,
    /nullif\(btrim\(n\.completed_at::text\), ''\)::timestamptz/i,
  );
  assert.match(sql, /coalesce\([\s\S]*n\.updated_at[\s\S]*now\(\)[\s\S]*\)/i);
});
