import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const migrationUrl = new URL("../../supabase/migrations/20261012090000_daily_manager_performance_report.sql", import.meta.url);
const timestampCompatibilityMigrationUrl = new URL("../../supabase/migrations/20261013090000_daily_manager_performance_text_timestamp_compatibility.sql", import.meta.url);

describe("daily manager performance report migration", () => {
  it("defines a bounded backend-only Riyadh report read", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    assert.match(sql, /read_daily_manager_performance_input/);
    assert.match(sql, /p_limit[^;]+5000/i);
    assert.match(sql, /at time zone 'Asia\/Riyadh'/i);
    assert.match(sql, /raise exception[\s\S]+54000/i);
    assert.match(sql, /revoke all on function[\s\S]+from public, anon, authenticated/i);
    assert.match(sql, /grant execute[\s\S]+to service_role/i);
  });

  it("returns manager hierarchy and audit evidence without direct browser policy", async () => {
    const sql = await readFile(migrationUrl, "utf8");
    for (const field of ["managerTechnicianId", "managerName", "ownershipReconstructed", "completedOnDate", "actionableAtStart", "statusMismatch"]) {
      assert.match(sql, new RegExp(`'${field}'`));
    }
    assert.doesNotMatch(sql, /create policy/i);
  });

  it("keeps the report compatible with legacy text completion timestamps", async () => {
    const sql = await readFile(timestampCompatibilityMigrationUrl, "utf8");
    assert.match(sql, /parse_service_order_instant\s*\(\s*p_value text/i);
    assert.match(sql, /exception\s+when others then\s+return null/i);
    assert.match(sql, /parse_service_order_instant\(orders\.completed_at::text\)/i);
    assert.match(sql, /parse_service_order_instant\(orders\.canceled_at::text\)/i);
    assert.match(sql, /parse_service_order_date\(orders\.return_deadline::text\)/i);
    assert.doesNotMatch(sql, /orders\.(?:completed_at|canceled_at)\s+at time zone/i);
    assert.doesNotMatch(sql, /orders\.return_deadline\s*<\s*p_operational_date/i);
  });
});
