import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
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

// edge-api/test/awFinanceMigrations.test.js (append)
export const REQUESTS = "20261209091000_aw_requests.sql";

test("requests: the technician cannot hold a price column and statuses are closed", async () => {
  const sql = await migration(REQUESTS);
  for (const table of ["aw_requests", "aw_request_lines", "aw_pricing_decisions", "aw_company_approvals",
    "aw_execution_reports", "aw_quantity_corrections", "aw_external_invoices", "aw_request_events"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"), table);
  }
  assert.match(sql, /'pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval',\s*'ready_to_execute', 'execution_reported', 'execution_approved', 'closed',\s*'canceled_before_payment', 'cancellation_pending_refund', 'canceled_refunded'/);
  assert.match(sql, /pricing_kind in \('list', 'custom'\)/);
  assert.match(sql, /discount_status in \('none', 'pending', 'approved', 'rejected'\)/);
  assert.match(sql, /AW_PRICE_LOCKED/);
  assert.match(sql, /kind in \('invoice', 'credit_note'\)/);
  assert.match(sql, /aw_requests_one_open_root_per_order/);
  assert.match(sql, /line_gross = line_net \+ line_vat/);
  assert.doesNotMatch(sql, /tax_document|zatca|icv|qr_payload/i);
});

test("requests: transition table matches the plan", async () => {
  const sql = await migration(REQUESTS);
  for (const pair of [
    "pricing_pending>awaiting_customer_confirmation", "pricing_pending>awaiting_payment",
    "pricing_pending>awaiting_company_approval", "awaiting_customer_confirmation>awaiting_payment",
    "awaiting_customer_confirmation>awaiting_company_approval", "awaiting_payment>ready_to_execute",
    "awaiting_company_approval>ready_to_execute", "ready_to_execute>execution_reported",
    "execution_reported>execution_approved", "execution_reported>ready_to_execute", "execution_approved>closed",
    "ready_to_execute>cancellation_pending_refund", "cancellation_pending_refund>canceled_refunded",
  ]) assert.match(sql, new RegExp(`'${pair}'`), pair);
});

test("requests: buyer frozen after lock, line insert guard, invoice account match", async () => {
  const sql = await migration(REQUESTS);
  assert.match(sql, /new\.customer_account_id, new\.branch_id\)/);
  assert.match(sql, /before insert on public\.aw_request_lines/);
  assert.match(sql, /AW_INVOICE_ACCOUNT_MISMATCH/);
  assert.match(sql, /before insert on public\.aw_external_invoices/);
});

export const LEDGER = "20261209092000_aw_finance_ledger.sql";

test("ledger: one live receipt per request, one remittance per transfer, payable rule is net_of_vat_v1", async () => {
  const sql = await migration(LEDGER);
  assert.match(sql, /finance_customer_receipts_one_per_request[\s\S]*where status in \('recorded', 'verified'\)/);
  assert.match(sql, /rule text not null default 'net_of_vat_v1' check \(rule = 'net_of_vat_v1'\)/);
  assert.match(sql, /kind text not null default 'additional_works' check \(kind = 'additional_works'\)/);
  assert.match(sql, /unique \(bank_reference, value_date, amount, direction\)/);
  assert.match(sql, /contractor_payout_batch_items_one_active[\s\S]*where active/);
  assert.match(sql, /transfer_amount = items_total - offsets_total/);
  for (const table of ["finance_bank_transactions", "finance_allocations", "contractor_custody_entries",
    "contractor_remittances", "contractor_payable_adjustments", "contractor_receivable_offsets"]) {
    assert.match(sql, new RegExp(`before update or delete on public\\.${table}`), table);
  }
  assert.doesNotMatch(sql, /grant[^;]*delete/i);
});

test("ledger: state tables have a transition guard, no security definer, no tax objects", async () => {
  const sql = await migration(LEDGER);
  assert.match(sql, /guard_aw_ledger_transition/);
  for (const pair of ["recorded>verified", "approved>executed_pending_verification", "executed_pending_verification>executed",
    "awaiting_funds>ready", "ready>in_batch", "in_batch>paid", "draft>transferred", "draft>canceled", "open>partially_offset"]) {
    assert.match(sql, new RegExp(`:${pair}'`), pair);
  }
  assert.doesNotMatch(sql, /security definer/i);
  assert.doesNotMatch(sql, /tax_document|zatca|icv|qr_payload/i);
});

test("the SQL check runner refuses non-local targets and lists every migration in order", async () => {
  const runner = await readFile(new URL("../../supabase/tests/run_aw_finance_checks.sh", import.meta.url), "utf8");
  assert.match(runner, /refusing non-local RentIT database container/);
  assert.match(runner, /refusing non-local Docker endpoint/);
  assert.match(runner, /unexpected local Supabase project/);
  assert.match(runner, /echo "rollback;"/);
  assert.match(runner, /20261119120000/, "the recovery-branch migration is hard-excluded");
  assert.match(runner, /refusing to apply 20261119120000/);
  assert.doesNotMatch(runner, /^20261119120000_/m, "never listed as a migration");
  const listed = [...runner.matchAll(/^(\d{14}_[a-z0-9_]+\.sql)$/gm)].map((m) => m[1]);
  assert.deepEqual(listed, [...listed].sort());
  assert.ok(listed.includes(PARTIES) && listed.includes(REQUESTS) && listed.includes(LEDGER));
});

test("every accounting migration sets a lock timeout and revokes browser access to its sequences", async () => {
  for (const name of [PARTIES, REQUESTS, LEDGER]) {
    const sql = await migration(name);
    assert.match(sql, /^set lock_timeout = '5s';$/m, name);
    assert.ok(sql.indexOf("set lock_timeout") < sql.search(/^create /m), `${name}: lock_timeout before the first statement`);
    assert.match(sql, /revoke all on sequence[\s\S]*?from public, anon, authenticated, service_role;/i, name);
  }
});

test("the SQL check runner proves the local database is unchanged after the run", async () => {
  const runner = await readFile(new URL("../../supabase/tests/run_aw_finance_checks.sh", import.meta.url), "utf8");
  assert.match(runner, /LOCAL DATABASE CHANGED/);
  assert.match(runner, /to_regclass\('public\.aw_requests'\)/);
  assert.match(runner, /exit 3/);
});

test("every accounting function is security invoker with an empty search_path and service_role only", async () => {
  const dir = new URL("../../supabase/migrations/", import.meta.url);
  const names = (await readdir(dir)).filter((name) => /^202612(09|12)\d{6}_(aw|fin)_/.test(name));
  assert.ok(names.length >= 1);
  for (const name of names) {
    const sql = await readFile(new URL(name, dir), "utf8");
    assert.doesNotMatch(sql, /security definer/i, name);
    const fns = [...sql.matchAll(/create or replace function public\.([a-z_]+)\(/g)].map((m) => m[1]);
    for (const fn of fns) {
      const body = sql.slice(sql.indexOf(`function public.${fn}(`));
      assert.match(body.slice(0, 600), /security invoker\s+set search_path = ''/, `${name}:${fn}`);
      if (!fn.startsWith("guard_")) assert.ok(sql.includes(`'${fn}'`), `${name}:${fn} missing from the grant loop`);
    }
    assert.doesNotMatch(sql, /errcode = '40001'/, name);
  }
});

test("the SQL runner applies every accounting migration that exists on disk", async () => {
  const runner = await readFile(new URL("../../supabase/tests/run_aw_finance_checks.sh", import.meta.url), "utf8");
  const listed = new Set([...runner.matchAll(/^(\d{14}_[a-z0-9_]+\.sql)$/gm)].map((m) => m[1]));
  const onDisk = (await readdir(new URL("../../supabase/migrations/", import.meta.url)))
    .filter((name) => /^202612(09|12)\d{6}_(aw|fin)_/.test(name));
  assert.ok(onDisk.length >= 1);
  for (const name of onDisk) assert.ok(listed.has(name), `${name} missing from run_aw_finance_checks.sh`);
});

test("the race runner works in a throwaway database and proves the local database is unchanged", async () => {
  const script = await readFile(new URL("../../supabase/tests/aw_finance_concurrency.sh", import.meta.url), "utf8");
  assert.match(script, /create database \$scratch/);
  assert.match(script, /trap cleanup EXIT/);
  assert.match(script, /trap 'exit 143' TERM/);
  assert.match(script, /B_NEVER_WAITED/);
  assert.match(script, /VERBOSITY=verbose/);
  assert.match(script, /drop database if exists \$scratch with \(force\)/);
  assert.match(script, /LOCAL DATABASE CHANGED/);
  assert.match(script, /refusing non-local RentIT database container/);
  for (const race of ["collection", "idempotency_replay", "decision_vs_collection", "payout_batch", "allocation", "alert_claims", "supplier_profile"]) {
    assert.ok(script.includes(`echo "race ${race}: ok"`), race);
  }
  assert.doesNotMatch(script, /20261119120000_/);
});

test("accountant alerts change only the role list of create_operational_notification", async () => {
  const sql = await migration("20261209110000_aw_accountant_alerts.sql");
  assert.match(sql, /'excel_uploader'', ''accountant''\) then'/);
  assert.match(sql, /does not hold the reviewed role list exactly once/);
  assert.match(sql, /unique \(kind, subject_id\)/);
  assert.doesNotMatch(sql, /create or replace function public\.create_operational_notification/);
});

test("accountant alerts claim per episode, oldest first, with the credit-note kinds", async () => {
  const sql = await migration("20261209110000_aw_accountant_alerts.sql");
  for (const kind of ["awaiting_credit_note_refund", "awaiting_credit_note_correction"]) assert.ok(sql.includes(`'${kind}'`), kind);
  assert.match(sql, /x\.from_status is distinct from x\.to_status/);
  assert.match(sql, /order by p\.entered_at, p\.subject_id, p\.kind/);
  assert.match(sql, /\) b\s+order by b\.kind, b\.subject_id\s+loop/, "claims are inserted in a deterministic lock order");
  assert.match(sql, /public\.additional_work_actor_has_role\(u\.id, 'accountant'\)/);
  assert.doesNotMatch(sql, /order by kind, subject_id/);
  assert.match(sql, /limit least\(greatest\(coalesce\(p_limit, 50\), 1\), 200\)/);
  assert.match(sql, /unaudited system action/);
});

test("follow-up reads: paged receivables next to the unchanged 2-arg read, bounded known keys, no new codes", async () => {
  const sql = await migration("20261209111000_fin_phase1_followup_reads.sql");
  assert.match(sql, /^set lock_timeout = '5s';$/m);
  assert.doesNotMatch(sql, /function public\.fin_read_receivables\(/, "the 2-arg read used by the contractor statement stays as it is");
  assert.match(sql, /order by v\.id desc limit least\(greatest\(coalesce\(p_limit, 50\), 1\), 100\)/);
  assert.match(sql, /when r\.price_locked_at is not null and r\.buyer_kind = 'company' then 'company_approved'\s+when r\.price_locked_at is not null then 'paid'/);
  assert.match(sql, /'unallocated', [^\n]*where purpose in \('credit_note', 'customer_receipt'\)/);
  assert.match(sql, /'unclassified', [^\n]*where purpose not in \('credit_note', 'customer_receipt'\)/);
  assert.match(sql, /'requestNumber', q\.request_number, 'amount', to_char\(o\.amount, 'FM9999999990\.00'\), 'releasedByCancel'/);
  assert.match(sql, /cardinality\(p_keys\) > 1000 then\s+raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'/);
  assert.doesNotMatch(sql, /^\s*(insert|update|delete)\b/im, "read side only");
  const codes = [...sql.matchAll(/raise exception '([A-Z0-9_]+)' using errcode = '([A-Z0-9]+)'/g)].map((m) => `${m[1]}:${m[2]}`);
  assert.deepEqual([...new Set(codes)].sort(), ["AW_QUERY_TOO_LARGE:P0001", "FIN_PAYLOAD_INVALID:P0001"]);
  const reads = await migration("20261209101500_aw_finance_reads.sql");
  assert.equal(reads.split("create or replace function public.fin_read_receivables(").length, 2);
});

test("row-lock grants: column-level UPDATE (id) for service_role on the two append-only locked tables only", async () => {
  const sql = await migration("20261212090000_fin_service_role_lock_grants.sql");
  const grants = [...sql.matchAll(/^\s*grant\s+[^;]+;/gim)].map((m) => m[0].trim());
  assert.deepEqual(grants, [
    "grant update (id) on public.finance_bank_transactions to service_role;",
    "grant update (id) on public.aw_external_invoices to service_role;",
  ]);
  assert.doesNotMatch(sql, /^\s*(revoke|alter|drop)\b/im);
  assert.deepEqual([...sql.matchAll(/^create or replace function public\.([a-z_]+)\(/gm)].map((m) => m[1]), ["fin_save_supplier_profile"]);
  assert.doesNotMatch(sql, /^\s*lock\s+table/im);
  assert.match(sql, /finance_bank_transactions_append_only/);
  assert.match(sql, /aw_external_invoices_append_only/);
  assert.match(sql, /session_replication_role/);
  const runner = await readFile(new URL("../../supabase/tests/run_aw_finance_checks.sh", import.meta.url), "utf8");
  assert.match(runner, /^20261212090000_fin_service_role_lock_grants\.sql$/m);
  const check = await readFile(new URL("../../supabase/tests/aw_finance_privileges.sql", import.meta.url), "utf8");
  assert.match(check, /^set local role service_role;$/m);
  for (const fn of ["fin_match_contractor_remittance", "fin_allocate", "fin_confirm_payout_transfer", "fin_cancel_payout_batch",
    "fin_execute_company_refund", "fin_record_contractor_collection", "fin_verify_direct_transfer", "aw_close_request"]) {
    assert.ok(check.includes(`public.${fn}(`), fn);
  }
});

test("the cut-over runbook dry-run list names all sixteen accounting migrations", async () => {
  const runbook = await readFile(new URL("../../docs/AW_FINANCE_CUTOVER_RUNBOOK.md", import.meta.url), "utf8");
  const onDisk = (await readdir(new URL("../../supabase/migrations/", import.meta.url)))
    .filter((name) => /^202612(09|12)\d{6}_(aw|fin)_/.test(name)).sort();
  assert.equal(onDisk.length, 16);
  const step = runbook.slice(runbook.indexOf("supabase db push --dry-run"), runbook.indexOf("Then apply them"));
  const listed = [...step.matchAll(/`(\d{14}_[a-z0-9_]+\.sql)`/g)].map((m) => m[1]);
  assert.deepEqual(listed, onDisk);
});

test("fin_save_supplier_profile redefinition differs from the applied one only in its lock", async () => {
  const body = (text) => text.slice(text.indexOf("create or replace function public.fin_save_supplier_profile("),
    text.indexOf("$$;\n", text.indexOf("create or replace function public.fin_save_supplier_profile(")) + 4);
  const original = body(await migration("20261209093500_fin_party_commands.sql"));
  const redefined = body(await migration("20261212090000_fin_service_role_lock_grants.sql"));
  assert.match(original, /lock table public\.finance_supplier_profiles in share row exclusive mode;/);
  assert.match(redefined, /perform pg_advisory_xact_lock\(hashtextextended\('fin_save_supplier_profile', 0\)\);/);
  const strip = (text) => text.split("\n").filter((line) => !/lock table|pg_advisory_xact_lock|^\s*-- Serialises/.test(line)).join("\n");
  assert.equal(strip(redefined), strip(original));
  const sql = await migration("20261212090000_fin_service_role_lock_grants.sql");
  assert.ok(sql.includes("'fin_save_supplier_profile'"), "redefinition re-applies the service_role-only grant");
  assert.doesNotMatch(sql, /^\s*grant [^;]*finance_supplier_profiles/im);
});
