import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const sourceUrl = new URL("../src/services/applicationService.js", import.meta.url);

function functionSource(source, name, nextName) {
  const start = source.indexOf(`async function ${name}(`);
  const end = source.indexOf(`async function ${nextName}(`, start + 1);
  assert.notEqual(start, -1, `${name} must exist`);
  assert.notEqual(end, -1, `${nextName} must follow ${name}`);
  return source.slice(start, end);
}

describe("technician account persistence contract", () => {
  it("keeps Supabase technician lifecycle paths on scoped PostgREST", async () => {
    const source = await readFile(sourceUrl, "utf8");
    const createSource = functionSource(source, "createTechnician", "updateTechnician");
    const updateSource = functionSource(source, "updateTechnician", "deleteTechnician");
    const deleteSource = functionSource(source, "deleteTechnician", "updateServiceOrder");

    for (const routeSource of [createSource, updateSource, deleteSource]) {
      assert.match(routeSource, /shouldUseSupabaseRest\(env\)/);
      assert.match(routeSource, /supabaseRestRequest\(env,/);
      assert.doesNotMatch(routeSource, /execute_compat/i);
    }

    assert.match(createSource, /readApplicationUserByEmail\(env, email\)/);
    assert.match(updateSource, /readTechnicianAccountById\(env, id\)/);
    assert.match(deleteSource, /readActiveTechnicianOrder\(env, id\)/);
  });

  it("uses scoped REST for admin-side technician constraints and profile writes", async () => {
    const source = await readFile(sourceUrl, "utf8");
    const deleteAdminSource = functionSource(source, "deleteAdminUser", "updateManagedUserAndRevokeSessions");
    const profileSource = functionSource(source, "ensureTechnicianProfileForUser", "createBooking");

    assert.match(deleteAdminSource, /readTechnicianChild\(env, technician\.id\)/);
    assert.match(deleteAdminSource, /readActiveTechnicianOrder\(env, technician\.id\)/);
    assert.match(profileSource, /supabaseRestRequest\(env, "technicians"/);
    assert.doesNotMatch(deleteAdminSource, /execute_compat/i);
    assert.doesNotMatch(profileSource, /execute_compat/i);
  });
});
