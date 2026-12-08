import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migration = (name) => readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
export const PARTIES = "20261209090000_aw_finance_parties.sql";

const PARTY_TABLES = [
  "finance_supplier_profiles", "finance_settings", "customer_accounts", "customer_account_branches",
  "customer_account_events", "finance_files", "aw_command_log", "finance_events",
];

test("parties: RLS on, no browser grants, no security definer, no seed of the company", async () => {
  const sql = await migration(PARTIES);
  for (const table of PARTY_TABLES) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"), table);
  }
  assert.match(sql, /from public, anon, authenticated, service_role;/i);
  assert.doesNotMatch(sql, /to (anon|authenticated)\b/i);
  assert.doesNotMatch(sql, /security definer/i);
  assert.doesNotMatch(sql, /insert into public\.finance_supplier_profiles/i, "company identity is entered by the system owner");
  assert.doesNotMatch(sql, /التركيب المحترف|Altarkib/i);
  assert.ok(sql.includes("vat_number text not null check (vat_number ~ '^3[0-9]{13}3$')"), "company VAT number format");
});

test("parties: append-only tables have no update/delete grant and a guard trigger", async () => {
  const sql = await migration(PARTIES);
  for (const table of ["finance_supplier_profiles", "customer_account_events", "finance_files", "aw_command_log", "finance_events"]) {
    assert.match(sql, new RegExp(`grant select, insert on public\\.${table} to service_role`), table);
    assert.match(sql, new RegExp(`before update or delete on public\\.${table}`), table);
  }
  assert.match(sql, /unique \(actor_user_id, idempotency_key\)/);
  assert.match(sql, /payout_owner_threshold numeric\(12,2\) not null default 0/);
  assert.match(sql, /\(vat_number, cr_number\) nulls not distinct/);
  assert.match(sql, /customer_account_branches_versioned before update or delete/);
  assert.match(sql, /late_collection_minutes integer not null default 30/);
});
