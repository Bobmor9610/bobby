import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const schemaSql = readFileSync(
  new URL("../../supabase/migrations/20260909143000_project_geography.sql", import.meta.url),
  "utf8",
);
const commandSql = readFileSync(
  new URL("../../supabase/migrations/20260909144500_project_geography_commands.sql", import.meta.url),
  "utf8",
);

describe("project geography migrations", () => {
  it("owns project geography with an audited optimistic command", () => {
    assert.match(schemaSql, /create table public\.project_area_cities/i);
    assert.match(schemaSql, /alter table public\.project_area_cities enable row level security/i);
    assert.match(commandSql, /for update/i);
    assert.match(commandSql, /PROJECT_GEOGRAPHY_VERSION_CONFLICT/);
    assert.match(commandSql, /PROJECT_IDEMPOTENCY_KEY_REUSED/);
    assert.match(commandSql, /operational_cities[\s\S]+region_code/);
    assert.match(commandSql, /project_geography_saved/);
  });

  it("keeps geography behind the service role and project-consistent keys", () => {
    assert.match(schemaSql, /foreign key \(project_id, project_area_id\)[\s\S]+references public\.project_areas\(project_id, id\)[\s\S]+on delete restrict/i);
    assert.match(schemaSql, /revoke all on table public\.project_area_cities from public, anon, authenticated/i);
    assert.match(schemaSql, /grant select, insert, update on table public\.project_area_cities to service_role/i);
    assert.match(commandSql, /security definer[\s\S]+set search_path = ''/i);
    assert.match(commandSql, /revoke all on function public\.save_project_geography[\s\S]+from public, anon, authenticated/i);
    assert.match(commandSql, /grant execute on function public\.save_project_geography[\s\S]+to service_role/i);
  });
});
