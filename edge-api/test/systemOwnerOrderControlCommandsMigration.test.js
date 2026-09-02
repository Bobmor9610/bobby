import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260901233434_system_owner_order_control_commands.sql", import.meta.url),
  "utf8"
);

describe("system-owner order-control commands migration", () => {
  it("locks the order and returns a version conflict before mutation", () => {
    assert.match(sql, /create or replace function public\.apply_system_owner_order_command/i);
    assert.match(sql, /from public\.service_orders[\s\S]*for update/i);
    assert.match(sql, /control_version is distinct from p_expected_version[\s\S]*version_conflict/i);
  });

  it("rechecks the active admin and system-owner grant inside the transaction", () => {
    assert.match(sql, /public\.system_authority_grants/i);
    assert.match(sql, /authority = 'system_owner'/i);
    assert.match(sql, /workspace\.role = 'admin'/i);
    assert.match(sql, /SYSTEM_OWNER_REQUIRED/i);
  });

  it("implements only safe source-aware actions and keeps archive unavailable", () => {
    for (const action of [
      "order.edit_core", "order.assign", "order.change_status", "order.cancel",
      "order.approve_proof", "order.override_closure", "order.correct_references",
    ]) assert.match(sql, new RegExp(`'${action.replace(".", "\\.")}'`));
    assert.match(sql, /ORDER_CONTROL_ARCHIVE_NOT_READY/i);
    assert.match(sql, /closure_policy <> 'provider_otp'[\s\S]*ORDER_CONTROL_DOMAIN_MISMATCH/i);
    assert.match(sql, /team_role = 'manager'[\s\S]*manager_technician_id is null/i);
  });

  it("writes both immutable control history and the global audit in the same function", () => {
    assert.match(sql, /insert into public\.service_order_control_events/i);
    assert.match(sql, /insert into public\.audit_logs/i);
    assert.match(sql, /before_json[\s\S]*after_json/i);
  });

  it("is invoker-only and unavailable to browser database roles", () => {
    assert.match(sql, /security invoker/i);
    assert.match(sql, /revoke all on function public\.apply_system_owner_order_command[\s\S]*from public, anon, authenticated/i);
    assert.match(sql, /grant execute on function public\.apply_system_owner_order_command[\s\S]*to service_role/i);
    assert.doesNotMatch(sql, /security definer/i);
  });
});
