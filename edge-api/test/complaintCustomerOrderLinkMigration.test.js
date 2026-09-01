import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260901120000_enforce_complaint_customer_order_link.sql",
  import.meta.url,
);

test("complaint creation enforces customer ownership of a linked order", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /from public\.service_orders so[\s\S]*where so\.id = v_linked_order_id/i);
  assert.match(sql, /linked service order was not found[\s\S]*23503/i);
  assert.match(sql, /linked service order belongs to a different customer[\s\S]*22023/i);
  assert.match(sql, /right\(regexp_replace\([\s\S]*, 9\)/i);
  assert.match(sql, /v_linked_order_reference := v_order_reference/i);
  assert.match(sql, /security invoker/i);
  assert.match(sql, /revoke all[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute[\s\S]*to service_role/i);
});
