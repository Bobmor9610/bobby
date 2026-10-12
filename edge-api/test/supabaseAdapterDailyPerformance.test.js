import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

describe("Supabase daily performance adapter", () => {
  it("calls the bounded backend report RPC with the selected date", async () => {
    let captured;
    globalThis.fetch = async (input, init = {}) => {
      captured = { url: new URL(String(input)), body: JSON.parse(init.body) };
      return Response.json({ operationalDate: "2026-10-12", candidateCount: 1, orders: [{ id: 42 }] });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const result = await adapter.operations.readDailyManagerPerformanceInput({ operationalDate: "2026-10-12", limit: 7000 });
    assert.equal(captured.url.pathname, "/rest/v1/rpc/read_daily_manager_performance_input");
    assert.deepEqual(captured.body, { p_operational_date: "2026-10-12", p_limit: 5000 });
    assert.equal(result.orders[0].id, 42);
  });

  it("persists versioned closure through the atomic RPC without a fallback write", async () => {
    let captured;
    globalThis.fetch = async (input, init = {}) => {
      captured = { url: new URL(String(input)), body: JSON.parse(init.body) };
      return Response.json({ id: 91, report_version: 2, report_fingerprint: "a".repeat(64) });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const result = await adapter.operations.createEndOfDayPerformanceSnapshot({
      operationalDate: "2026-10-12",
      title: "Close",
      reportFingerprint: "a".repeat(64),
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
      summaryJson: '{"total":8}',
      performance: { workload: { total: 8 } },
      managementActions: [{ managerTechnicianId: 10, explanation: "" }],
      policy: { version: 1 },
      createdByUserId: 7,
      createdByRole: "operations_manager",
      requestId: "req-1",
    });
    assert.equal(captured.url.pathname, "/rest/v1/rpc/create_end_of_day_performance_snapshot");
    assert.equal(captured.body.p_idempotency_key, "11111111-1111-4111-8111-111111111111");
    assert.deepEqual(captured.body.p_performance_json, { workload: { total: 8 } });
    assert.equal(result.report_version, 2);
  });
});
