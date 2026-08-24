import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationUrl = new URL(
  "../../supabase/migrations/20260825101500_project_configuration_commands.sql",
  import.meta.url,
);

test("configuration commands enforce role, versions, idempotency, and atomic publication", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  for (const name of [
    "save_project_configuration_draft",
    "propose_project_configuration",
    "publish_project_configuration",
    "decide_project_change_request",
    "apply_project_change_request",
  ]) {
    assert.match(sql, new RegExp(`create or replace function public\\.${name}`, "i"));
    assert.match(
      sql,
      new RegExp(
        `create or replace function public\\.${name}[\\s\\S]+?security definer[\\s\\S]+?set search_path = ''`,
        "i",
      ),
    );
    assert.match(sql, new RegExp(`revoke all on function public\\.${name}[\\s\\S]+from public, anon, authenticated`, "i"));
    assert.match(sql, new RegExp(`grant execute on function public\\.${name}[\\s\\S]+to service_role`, "i"));
  }

  assert.equal((sql.match(/security definer/gi) || []).length, 5);
  assert.match(sql, /PROJECT_CONFIGURATION_ACCESS_DENIED/);
  assert.match(sql, /PROJECT_CONFIGURATION_VERSION_CONFLICT/);
  assert.match(sql, /PROJECT_CHANGE_REQUEST_VERSION_CONFLICT/);
  assert.match(sql, /PROJECT_CHANGE_REQUEST_REQUIRED/);
  assert.match(sql, /PROJECT_CONFIGURATION_NOT_READY/);
  assert.match(sql, /project_command_receipts/i);
  assert.match(sql, /insert into public\.audit_logs/i);
});

test("publication locks state, reconciles totals, and stamps an immutable baseline", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /from public\.projects[\s\S]*for update/i);
  assert.match(sql, /from public\.project_configuration_versions[\s\S]*for update/i);
  assert.match(sql, /from public\.project_change_requests[\s\S]*for update/i);
  assert.match(sql, /project_site_executions[\s\S]*stage in \('delivered', 'installed', 'inspected', 'closed'\)/i);
  assert.match(sql, /sum\(site_target\.baseline_unit_count\)/i);
  assert.match(sql, /count\(distinct site_target\.project_site_id\)/i);
  assert.match(sql, /insert into public\.project_site_equipment_targets/i);
  assert.match(sql, /configuration_version_id = excluded\.configuration_version_id/i);
  assert.match(sql, /baseline_unit_count = excluded\.baseline_unit_count/i);
  assert.match(sql, /set status = 'superseded'/i);
  assert.match(sql, /set status = 'published'/i);
});

test("applying an approved request publishes its proposal once and replays its receipt", async () => {
  const sql = await readFile(migrationUrl, "utf8");

  assert.match(sql, /PROJECT_CHANGE_REQUEST_NOT_APPROVED/);
  assert.match(sql, /perform public\.publish_project_configuration|:= public\.publish_project_configuration/i);
  assert.match(sql, /set status = 'applied'/i);
  assert.match(sql, /p_command_type\s+constant\s+text\s*:=\s*'apply_project_change_request'/i);
  assert.match(sql, /if found then\s+return v_replayed/i);
  assert.match(sql, /PROJECT_IDEMPOTENCY_KEY_REQUIRED/);
});
