import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260823121730_correct_imported_ac_types.sql",
  import.meta.url,
);

test("imported AC type repair uses device descriptions and preserves JSON fields", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /when lower\(coalesce\(service_items_json::text, ''\)\) ~ '\(window\|شباك\)' then 'window'/i);
  assert.match(sql, /jsonb_array_elements\(orders\.service_items_json\) with ordinality/i);
  assert.match(sql, /jsonb_set\(item, '\{type\}', to_jsonb\('window'::text\), true\)/i);
  assert.match(sql, /orders\.service_items_json is distinct from rebuilt\.corrected_items/i);
  assert.doesNotMatch(sql, /delete from public\.service_orders/i);
});
