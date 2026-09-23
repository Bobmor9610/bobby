import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const migrationUrl = new URL("../../supabase/migrations/20260923213514_project_manual_school_entry.sql", import.meta.url);
const load = async () => (await readFile(migrationUrl, "utf8")).toLowerCase();

describe("project manual school entry migration", () => {
  it("adds the provisional-code flag and optimistic version to project sites", async () => {
    const sql = await load();
    assert.match(sql, /add column site_code_provisional boolean not null default false/);
    assert.match(sql, /add column version integer not null default 1/);
    assert.match(sql, /check \(version > 0\)/);
  });

  it("defines the command function as a locked-down security definer", async () => {
    const sql = await load();
    assert.match(sql, /create or replace function public\.manage_project_school\(\s*p_project_id bigint,\s*p_site_id bigint,\s*p_command jsonb,\s*p_expected_version integer,\s*p_actor_user_id bigint,\s*p_actor_role text,\s*p_actor jsonb,\s*p_idempotency_key text\s*\)/);
    const body = sql.slice(sql.indexOf("create or replace function public.manage_project_school("));
    assert.match(body, /security definer/);
    assert.match(body, /set search_path = ''/);
    assert.match(sql, /revoke all on function public\.manage_project_school\(bigint, bigint, jsonb, integer, bigint, text, jsonb, text\)\s*from public, anon, authenticated;/);
    assert.match(sql, /grant execute on function public\.manage_project_school\(bigint, bigint, jsonb, integer, bigint, text, jsonb, text\)\s*to service_role;/);
  });

  it("keeps internal helpers off every api role", async () => {
    const sql = await load();
    assert.match(sql, /revoke all on function public\.next_project_provisional_site_code\(bigint\)\s*from public, anon, authenticated, service_role;/);
    assert.match(sql, /revoke all on function public\.publish_project_school_change\(bigint, bigint, text, text, bigint, text, jsonb, text\)\s*from public, anon, authenticated, service_role;/);
  });

  it("supports exactly the five command types with role and reason rules", async () => {
    const sql = await load();
    assert.match(sql, /v_type not in \('create', 'update_details', 'set_quantities', 'deactivate', 'reactivate'\)/);
    assert.match(sql, /v_role <> 'admin' and v_type <> 'update_details'/);
    assert.match(sql, /char_length\(v_reason\) not between 10 and 1000/);
    assert.match(sql, /project_school_access_denied/);
  });

  it("enforces idempotency, optimistic version and duplicate codes", async () => {
    const sql = await load();
    assert.match(sql, /project_command_receipts/);
    assert.match(sql, /project_idempotency_key_reused/);
    assert.match(sql, /v_site\.version <> p_expected_version/);
    assert.match(sql, /project_school_version_conflict/);
    assert.match(sql, /project_school_code_duplicate/);
  });

  it("protects executed work", async () => {
    const sql = await load();
    assert.match(sql, /project_school_quantity_below_executed/);
    assert.match(sql, /project_school_has_execution/);
    assert.match(sql, /project_school_assigned/);
    assert.match(sql, /stage <> 'unassigned'/);
  });

  it("records each structural change as a committed manual-entry import", async () => {
    const sql = await load();
    assert.match(sql, /insert into public\.project_site_imports/);
    assert.match(sql, /'manual-entry'/);
    assert.match(sql, /'committed'/);
    assert.match(sql, /gen_random_uuid\(\)/);
    assert.match(sql, /last_seen_import_id = v_import_id/);
  });

  it("publishes through the existing change-request chain and rejects drift", async () => {
    const sql = await load();
    for (const name of [
      "save_project_configuration_draft",
      "save_project_change_request_draft",
      "propose_project_configuration",
      "propose_project_change_request",
      "decide_project_change_request",
      "apply_project_change_request",
    ]) assert.match(sql, new RegExp(`public\\.${name}\\(`));
    assert.match(sql, /project_school_configuration_drift/);
    assert.match(sql, /'approved'/);
  });

  it("assigns provisional codes from 90001 upward", async () => {
    const sql = await load();
    assert.match(sql, /greatest\(90000,/);
    assert.match(sql, /site_code_provisional/);
  });

  it("writes an audit log row per command", async () => {
    const sql = await load();
    assert.match(sql, /insert into public\.audit_logs/);
    assert.match(sql, /'project_school_' \|\| v_type/);
  });
});
