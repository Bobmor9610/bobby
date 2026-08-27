import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260815222018_append_order_message_atomically.sql",
  import.meta.url,
);

test("order message and audit append is one service-role-only transaction", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /create or replace function public\.append_order_message/i);
  assert.match(sql, /insert into public\.order_messages[\s\S]*update public\.service_orders/i);
  assert.match(sql, /audit_log_json\s*=\s*case[\s\S]*jsonb_typeof\(audit_log_json\)[\s\S]*jsonb_build_array/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /from public, anon, authenticated/i);
  assert.match(sql, /to service_role/i);
  assert.doesNotMatch(sql, /security definer/i);
});
