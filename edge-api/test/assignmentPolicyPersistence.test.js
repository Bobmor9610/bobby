import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
it("reads policy snapshots and preserves the complete optimistic multi-manager command", async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ path: new URL(url).pathname, body: JSON.parse(init.body) });
    return Response.json(calls.length === 1 ? { version: 0, ledgerReady: false, policies: [] } : { outcome: "conflict", version: 3 });
  };
  const db = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "test-only" });
  assert.equal((await db.assignmentPolicies.readSnapshot()).ledgerReady, false);
  const command = {
    expectedVersion: 2, actorUserId: 8, reason: "Adjust daily limits",
    policy: { policy_key: "dammam", city_code: "dammam", excel_mode: "disabled" },
    managers: [{ manager_id: 1, daily_orders: 10, daily_devices: 40 }, { manager_id: 2, daily_orders: 5, daily_devices: 20 }],
    managerLimits: [{ manager_id: 1, daily_orders: 20, daily_devices: 80 }],
  };
  assert.deepEqual(await db.assignmentPolicies.saveAreaPolicy(command), { outcome: "conflict", version: 3 });
  assert.equal(calls[1].path, "/rest/v1/rpc/save_assignment_area_policy");
  assert.deepEqual(calls[1].body, {
    p_expected_version: 2, p_actor_user_id: 8, p_reason: command.reason,
    p_policy: command.policy, p_managers: command.managers, p_manager_limits: command.managerLimits,
  });
});

it("reads a bounded live capacity snapshot through its named RPC", async () => {
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { path: new URL(url).pathname, body: JSON.parse(init.body) };
    return Response.json({ ledgerReady: false, incompleteCount: 1, loads: [] });
  };
  const db = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "test-only" });
  const result = await db.assignmentPolicies.readCapacitySnapshot({ dateFrom: "2026-10-31", dateTo: "2026-11-01" });
  assert.equal(result.incompleteCount, 1);
  assert.deepEqual(captured, { path: "/rest/v1/rpc/read_assignment_capacity_snapshot", body: { p_date_from: "2026-10-31", p_date_to: "2026-11-01" } });
});
