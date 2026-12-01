import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
const body = (sql) => sql.slice(sql.indexOf("create or replace function public.read_daily_manager_performance_input"), sql.indexOf("revoke all on function public.read_daily_manager_performance_input"));

const OLD_SELECT = "      technician.manager_technician_id,\n";
const NEW_SELECT = "      coalesce(manager.id, technician.manager_technician_id) as manager_technician_id,\n";
const OLD_JOIN = "    left join public.technicians manager on manager.id = technician.manager_technician_id\n";
const NEW_JOIN = "    left join public.technicians manager on manager.id = case\n"
  + "        when technician.manager_technician_id is null and technician.team_role = 'manager' then technician.id\n"
  + "        else technician.manager_technician_id\n"
  + "      end\n";

describe("daily report: a team manager's own orders belong to his team", () => {
  const next = read("20261201090000_daily_report_team_manager_own_orders.sql");
  it("changes only the manager resolution of the read model", () => {
    const before = body(read("20261130090000_daily_report_reason_fields.sql"));
    const after = body(next);
    assert.equal(after.split(NEW_SELECT).length - 1, 1);
    assert.equal(after.split(NEW_JOIN).length - 1, 1);
    assert.equal(after.replace(NEW_SELECT, OLD_SELECT).replace(NEW_JOIN, OLD_JOIN), before);
  });
  it("keeps the manager-row guards and the service-role-only contract", () => {
    assert.match(next, /and manager\.team_role = 'manager'\n\s+and manager\.manager_technician_id is null/);
    assert.match(next, /security invoker/i);
    assert.match(next, /revoke all on function public\.read_daily_manager_performance_input\(date, integer\) from public, anon, authenticated;/);
    assert.match(next, /grant execute on function public\.read_daily_manager_performance_input\(date, integer\) to service_role;/);
  });
});
