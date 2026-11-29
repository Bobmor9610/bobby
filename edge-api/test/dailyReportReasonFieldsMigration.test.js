import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
const body = (sql) => sql.slice(sql.indexOf("create or replace function public.read_daily_manager_performance_input"), sql.indexOf("revoke all on function public.read_daily_manager_performance_input"));

describe("daily report reason fields migration", () => {
  const next = read("20261130090000_daily_report_reason_fields.sql");
  it("adds only the two reason keys to the read model", () => {
    const before = body(read("20261013090000_daily_manager_performance_text_timestamp_compatibility.sql"));
    const after = body(next);
    const added = after.split("\n").filter((line) => !before.includes(line));
    assert.deepEqual(added.map((line) => line.trim()), [
      "'rescheduleReason', source.reschedule_reason,",
      "'suspensionReason', source.suspension_reason,",
    ]);
  });
  it("keeps the service-role-only invoker contract", () => {
    assert.match(next, /security invoker/i);
    assert.match(next, /revoke all on function public\.read_daily_manager_performance_input\(date, integer\) from public, anon, authenticated;/);
    assert.match(next, /grant execute on function public\.read_daily_manager_performance_input\(date, integer\) to service_role;/);
  });
});
