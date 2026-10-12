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
});
