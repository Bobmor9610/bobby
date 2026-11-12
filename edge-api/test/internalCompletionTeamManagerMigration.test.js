import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const sql = readFileSync(new URL("../../supabase/migrations/20261108150000_internal_completion_team_manager.sql", import.meta.url), "utf8");

describe("internal completion team manager migration", () => {
  it("checks the acting profile, then the assigned technician or the direct top-level manager, inside the row lock", () => {
    const lock = sql.indexOf("for update");
    const profile = sql.indexOf("actor.user_id = p_actor_user_id");
    const team = sql.indexOf("manager.manager_technician_id is null");
    const update = sql.indexOf("update public.service_orders");
    assert.ok(lock > 0 && lock < profile && profile < team && team < update);
    assert.match(sql, /member\.team_role = 'member'/);
    assert.match(sql, /manager\.team_role = 'manager'/);
    assert.match(sql, /and technician_id = current_order\.technician_id/);
  });

  it("records who closed and keeps the function private to the service role", () => {
    assert.match(sql, /'actor', v_actor_role/);
    assert.match(sql, /coalesce\(actor_user\.email, ''\), v_actor_role/);
    assert.match(sql, /revoke all on function public\.complete_internal_service_order\(bigint, bigint, bigint, text\)\s+from public, anon, authenticated/);
    assert.match(sql, /security invoker/);
  });
});
