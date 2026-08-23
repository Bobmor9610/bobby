import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

const sql = fs.readFileSync(
  new URL("../../supabase/migrations/20260823110338_harden_warehouse_receipt_and_password_rotation.sql", import.meta.url),
  "utf8",
).toLowerCase();

describe("password rotation and warehouse receipt migration", () => {
  it("stores a persistent one-time password requirement behind service-role-only invoker RPCs", () => {
    assert.match(sql, /must_change_password boolean not null default true/);
    assert.match(sql, /password_changed_at timestamptz/);
    for (const name of ["complete_user_password_change", "require_user_password_change"]) {
      assert.match(sql, new RegExp(`function public\\.${name}`));
      assert.match(sql, new RegExp(`revoke all on function public\\.${name}[\\s\\S]*from public, anon, authenticated`));
      assert.match(sql, new RegExp(`grant execute on function public\\.${name}[\\s\\S]*to service_role`));
    }
    assert.match(sql, /where id = p_user_id\s+and auth_user_id = p_auth_user_id/);
  });

  it("locks receipt updates and rechecks the current direct-team relationship atomically", () => {
    assert.match(sql, /function public\.set_service_order_warehouse_receipt/);
    assert.match(sql, /from public\.service_orders service_order[\s\S]*for update/);
    assert.match(sql, /scoped\.manager_technician_id = manager_row\.id/);
    assert.match(sql, /audit_log_json = coalesce\(audit_log_json, '\[\]'::jsonb\) \|\| jsonb_build_array/);
    assert.match(sql, /revoke all on function public\.set_service_order_warehouse_receipt[\s\S]*from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.set_service_order_warehouse_receipt[\s\S]*to service_role/);
  });
});
