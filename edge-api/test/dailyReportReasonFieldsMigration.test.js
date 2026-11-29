import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
const body = (sql) => sql.slice(sql.indexOf("create or replace function public.read_daily_manager_performance_input"), sql.indexOf("revoke all on function public.read_daily_manager_performance_input"));

const REASON_KEYS = "    'rescheduleReason', source.reschedule_reason,\n    'suspensionReason', source.suspension_reason,\n";

describe("daily report reason fields migration", () => {
  const next = read("20261130090000_daily_report_reason_fields.sql");
  it("adds exactly the two reason keys and nothing else to the read model", () => {
    const before = body(read("20261013090000_daily_manager_performance_text_timestamp_compatibility.sql"));
    const after = body(next);
    assert.equal(after.split(REASON_KEYS).length - 1, 1, "reason keys must appear exactly once");
    assert.equal(after.replace(REASON_KEYS, ""), before);
  });
  it("places the reason keys immediately after delayReason", () => {
    assert.match(next, /'delayReason', source\.delay_reason,\n    'rescheduleReason', source\.reschedule_reason,\n    'suspensionReason', source\.suspension_reason,\n/);
  });
  it("keeps the service-role-only invoker contract", () => {
    assert.match(next, /security invoker/i);
    assert.match(next, /revoke all on function public\.read_daily_manager_performance_input\(date, integer\) from public, anon, authenticated;/);
    assert.match(next, /grant execute on function public\.read_daily_manager_performance_input\(date, integer\) to service_role;/);
  });
});
