import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20261111130000_additional_works_foundation.sql",
  import.meta.url,
);
const behaviourTestUrl = new URL("../../supabase/tests/additional_works_foundation.sql", import.meta.url);

const TABLES = [
  "additional_work_catalog_state",
  "additional_work_catalog_items",
  "additional_work_catalog_events",
  "additional_work_requests",
  "additional_work_request_lines",
  "additional_work_request_files",
  "additional_work_request_events",
];

test("every additional-works table has RLS and no browser-role grants", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  for (const table of TABLES) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"), table);
  }
  assert.match(sql, /from public, anon, authenticated, service_role;/i);
  assert.doesNotMatch(sql, /to (anon|authenticated)\b/i);
  assert.doesNotMatch(sql, /grant[^;]*delete[^;]*additional_work_requests\b/i);
  assert.doesNotMatch(sql, /security definer/i);
});

test("pricing keeps reference, proposed, and approved prices excluding VAT", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /price_source in \('catalog', 'override', 'custom'\)/);
  assert.match(sql, /reference_unit_price numeric\(12,2\)/);
  assert.match(sql, /proposed_unit_price numeric\(12,2\) not null/);
  assert.match(sql, /approved_unit_price numeric\(12,2\)/);
  assert.match(sql, /proposed_vat_amount = round\(proposed_subtotal \* vat_rate, 2\)/);
  assert.match(sql, /approved_vat_amount = round\(approved_subtotal \* vat_rate, 2\)/);
  assert.match(sql, /collected_amount numeric\(12,2\) not null/);
});

test("workflow integrity is enforced in the database", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /additional_work_requests_one_open_per_order[\s\S]*where status in \('submitted', 'returned_for_correction'\)/);
  assert.match(sql, /decided_by_user_id <> submitted_by_user_id/);
  assert.match(sql, /version must advance by exactly one/);
  assert.match(sql, /an approved additional work request may only be voided/);
  assert.match(sql, /deferrable initially deferred/);
  assert.match(sql, /is append-only/);
});

test("behavioural SQL checks exist and always roll back", async () => {
  const sql = await readFile(behaviourTestUrl, "utf8");
  assert.match(sql, /^begin;$/m);
  assert.match(sql, /^rollback;$/m);
  assert.doesNotMatch(sql, /^commit;$/im);
});
