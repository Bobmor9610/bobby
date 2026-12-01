import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
const body = (sql) => sql.slice(sql.indexOf("create or replace function public.read_daily_manager_performance_input"), sql.indexOf("revoke all on function public.read_daily_manager_performance_input"));

describe("daily report skips archived orders", () => {
  const next = read("20261201110000_daily_report_skip_archived_orders.sql");
  it("adds only the two archived_at filters to the read model", () => {
    const before = body(read("20261201090000_daily_report_team_manager_own_orders.sql"));
    const after = body(next);
    assert.equal(after.split("orders.archived_at is null").length - 1, 2);
    const restored = after
      .replace("  )\n  and orders.archived_at is null;\n", "  );\n")
      .replace("    )\n    and orders.archived_at is null\n    order by", "    )\n    order by");
    assert.equal(restored, before);
  });
  it("keeps the service-role-only invoker contract", () => {
    assert.match(next, /security invoker/i);
    assert.match(next, /revoke all on function public\.read_daily_manager_performance_input\(date, integer\) from public, anon, authenticated;/);
    assert.match(next, /grant execute on function public\.read_daily_manager_performance_input\(date, integer\) to service_role;/);
  });
});
