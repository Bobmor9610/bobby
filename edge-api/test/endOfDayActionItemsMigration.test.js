import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (name) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
const fn = (sql) => sql.slice(sql.indexOf("create or replace function public.create_end_of_day_performance_snapshot"), sql.indexOf("revoke all on function public.create_end_of_day_performance_snapshot"));

describe("end-of-day action items migration", () => {
  const sql = read("20261130100000_end_of_day_action_items.sql");
  it("creates a locked-down table with explicit service-role grants", () => {
    assert.match(sql, /create table if not exists public\.end_of_day_action_items/);
    assert.match(sql, /alter table public\.end_of_day_action_items enable row level security;/);
    assert.match(sql, /revoke all on table public\.end_of_day_action_items from public, anon, authenticated;/);
    assert.match(sql, /grant select, insert, update on table public\.end_of_day_action_items to service_role;/);
    assert.match(sql, /check \(status in \('open', 'done'\)\)/);
    assert.doesNotMatch(sql, /create policy/i);
  });
  it("adds only the action-item insert to the snapshot function", () => {
    const before = fn(read("20261012091000_versioned_end_of_day_performance_snapshots.sql"));
    const after = fn(sql);
    const removed = before.split("\n").filter((line) => line.trim() && !after.includes(line));
    assert.deepEqual(removed, [], "no existing line may change");
    const added = after.split("\n").filter((line) => line.trim() && !before.includes(line)).join("\n");
    assert.match(added, /insert into public\.end_of_day_action_items/);
    assert.match(added, /jsonb_array_elements\(coalesce\(p_management_actions_json, '\[\]'::jsonb\)\)/);
  });
  it("inserts items after the replay check, so a replay creates none", () => {
    const after = fn(sql);
    assert.ok(after.indexOf("return existing_snapshot;") < after.indexOf("insert into public.end_of_day_action_items"));
  });
  it("never aborts the close on a malformed follow-up date or manager id", () => {
    const after = fn(sql);
    assert.equal(after.split("parse_service_order_date(action ->> 'followUpDate')").length - 1, 2);
    assert.doesNotMatch(after, /followUpDate'[^\n]*::date/);
    assert.match(after, /t\.id = case when action ->> 'managerTechnicianId' ~ '\^\[1-9\]\[0-9\]\{0,15\}\$' then \(action ->> 'managerTechnicianId'\)::bigint end/);
    assert.doesNotMatch(after, /and t\.id = \(action ->> 'managerTechnicianId'\)::bigint/);
  });
});
