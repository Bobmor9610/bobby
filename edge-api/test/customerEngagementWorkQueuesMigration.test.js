import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260908214907_customer_engagement_work_queues.sql", import.meta.url),
  "utf8",
);

test("customer engagement work queues filter Zamil and schools before pagination", () => {
  assert.match(sql, /create or replace function public\.list_customer_engagement_follow_ups/i);
  assert.match(sql, /p_subject_type text default 'all'/i);
  assert.match(sql, /p_search text default ''/i);
  assert.match(sql, /v_subject_type not in \('all', 'zamil', 'school', 'complaint'\)/i);
  assert.match(sql, /order_row\.closure_policy = 'provider_otp'/i);
  assert.match(sql, /school\.site_type = 'school'/i);
  assert.match(sql, /regexp_replace\(v_search, '\[\^0-9\]', '', 'g'\) <> ''/i);
  assert.match(sql, /limit v_limit \+ 1/i);
  assert.match(sql, /grant execute on function public\.list_customer_engagement_follow_ups[\s\S]*to service_role/i);
});
