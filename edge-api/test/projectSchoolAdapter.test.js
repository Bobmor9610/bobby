import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";

const originalFetch = globalThis.fetch;
const env = { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" };

describe("project school Supabase adapter", () => {
  afterEach(() => { globalThis.fetch = originalFetch; });

  it("loads active equipment types and project areas with cities", async () => {
    const urls = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      urls.push(url);
      return Response.json(url.pathname.endsWith("/project_equipment_types")
        ? [{ id: 14, code: "split" }]
        : [{ id: 16, code: "QTF", name: "القطيف", project_area_cities: [] }]);
    };
    const options = await createSupabaseDatabaseAdapter(env).projectSchools.getFormOptions(10);
    const types = urls.find((url) => url.pathname === "/rest/v1/project_equipment_types");
    const areas = urls.find((url) => url.pathname === "/rest/v1/project_areas");
    assert.equal(types.searchParams.get("project_id"), "eq.10");
    assert.equal(types.searchParams.get("status"), "eq.active");
    assert.equal(areas.searchParams.get("status"), "in.(planned,active,on_hold)");
    assert.match(areas.searchParams.get("select"), /project_area_cities\(id,city_code,status,operational_cities\(name_ar,name_en\)\)/);
    assert.equal(options.equipmentTypes[0].code, "split");
    assert.equal(options.areas[0].code, "QTF");
  });

  it("loads one school with targets, equipment executions and execution stage", async () => {
    let captured;
    globalThis.fetch = async (input) => {
      captured = new URL(String(input));
      return Response.json([{ id: 902, version: 2 }]);
    };
    const row = await createSupabaseDatabaseAdapter(env).projectSchools.getSchool(10, 902);
    assert.equal(captured.pathname, "/rest/v1/project_sites");
    assert.equal(captured.searchParams.get("id"), "eq.902");
    assert.equal(captured.searchParams.get("project_id"), "eq.10");
    assert.equal(captured.searchParams.get("site_type"), "eq.school");
    const select = captured.searchParams.get("select");
    for (const part of ["site_code_provisional", "version", "project_site_equipment_targets(", "project_site_equipment_executions(", "project_site_executions(stage)"]) {
      assert.ok(select.includes(part), part);
    }
    assert.equal(row.id, 902);
  });

  it("calls the manage_project_school rpc", async () => {
    let captured;
    globalThis.fetch = async (input, init) => {
      captured = { url: new URL(String(input)), body: JSON.parse(init.body) };
      return Response.json({ siteId: 5 });
    };
    const result = await createSupabaseDatabaseAdapter(env).projectSchools.manage({ p_project_id: 10, p_site_id: null });
    assert.equal(captured.url.pathname, "/rest/v1/rpc/manage_project_school");
    assert.deepEqual(captured.body, { p_project_id: 10, p_site_id: null });
    assert.deepEqual(result, { siteId: 5 });
  });

  it("includes provisional flag and version in the school list", async () => {
    let captured;
    globalThis.fetch = async (input) => {
      captured = new URL(String(input));
      return Response.json([]);
    };
    await createSupabaseDatabaseAdapter(env).projectImports.listSites({ projectId: 10, limit: 25, offset: 0, status: "active" });
    const select = captured.searchParams.get("select");
    assert.ok(select.includes("site_code_provisional"));
    assert.ok(select.includes(",version,"));
    assert.equal(captured.searchParams.get("status"), "eq.active");
  });
});
