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
  it("keeps technician lifecycle routes behind named atomic identity operations", async () => {
    const source = await readFile(sourceUrl, "utf8");
    const createSource = functionSource(source, "createTechnician", "updateTechnician");
    const updateSource = functionSource(source, "updateTechnician", "deleteTechnician");
    const deleteSource = functionSource(source, "deleteTechnician", "updateServiceOrder");

    for (const routeSource of [createSource, updateSource, deleteSource]) {
      assert.doesNotMatch(routeSource, /shouldUseSupabaseRest\(env\)/);
      assert.doesNotMatch(routeSource, /supabaseRest(?:Rows|Request)\(env,/);
      assert.doesNotMatch(routeSource, /env\.DB\.(?:prepare|batch|exec)/);
      assert.doesNotMatch(routeSource, /execute_compat/i);
    }

    assert.match(createSource, /readApplicationUserByEmail\(env, email\)/);
    assert.match(createSource, /identity\.createManagedTechnicianAccount/);
    assert.match(updateSource, /readTechnicianAccountById\(env, id\)/);
    assert.match(updateSource, /identity\.updateManagedTechnicianAccount/);
    assert.match(deleteSource, /readActiveTechnicianOrder\(env, id\)/);
    assert.match(deleteSource, /identity\.deleteManagedUser/);
  });

  it("uses named adapters for admin-side technician constraints and atomic profile writes", async () => {
    const source = await readFile(sourceUrl, "utf8");
    const createAdminSource = functionSource(source, "createAdminUser", "updateAdminUser");
    const updateAdminSource = functionSource(source, "updateAdminUser", "readManagedUserForAdminUpdate");
    const deleteAdminSource = functionSource(source, "deleteAdminUser", "updateManagedUserAndRevokeSessions");

    assert.match(deleteAdminSource, /readTechnicianChild\(env, technician\.id\)/);
    assert.match(deleteAdminSource, /readActiveTechnicianOrder\(env, technician\.id\)/);
    assert.match(createAdminSource, /identity\.createManagedTechnicianAccount/);
    assert.match(updateAdminSource, /identity\.updateManagedTechnicianAccount/);
    assert.doesNotMatch(deleteAdminSource, /execute_compat/i);
  });

  it("preserves the regional-manager branch and member ownership in atomic mutations", async () => {
    const source = await readFile(sourceUrl, "utf8");
    const createSource = functionSource(source, "createTechnician", "updateTechnician");
    const updateSource = functionSource(source, "updateTechnician", "deleteTechnician");

    assert.match(createSource, /let newTeamRole = actingManager \? "member" : "manager"/);
    assert.match(createSource, /let newManagerTechnicianId = actingManager \? Number\(actingManager\.id\) : null/);
    assert.match(createSource, /managerTechnicianId: newManagerTechnicianId/);
    assert.match(createSource, /teamRole: newTeamRole/);
    assert.match(createSource, /targetType: "technician"/);
    assert.match(createSource, /createdByRegionalManager: Boolean\(actingManager\)/);
    assert.match(updateSource, /let teamRole = existing\.team_role \|\| "manager"/);
    assert.match(updateSource, /let managerTechnicianId = Number\(existing\.manager_technician_id \|\| 0\) \|\| null/);
    assert.match(updateSource, /manager\.role !== "technician" && \(body\.teamRole !== undefined \|\| body\.managerTechnicianId !== undefined\)/);
    assert.match(updateSource, /You can only update technicians in your regional team/);
  });

  it("only allows admin/operations_manager callers to reassign a technician's team role or manager", async () => {
    const source = await readFile(sourceUrl, "utf8");
    const updateSource = functionSource(source, "updateTechnician", "deleteTechnician");

    assert.match(updateSource, /Reassign this manager's team members before changing their role/);
    assert.match(updateSource, /The selected technician is not a regional team manager/);
    assert.match(updateSource, /readTechnicianChild\(env, id\)/);
  });

  it("checks the linked numeric application user against system-owner authority before technician writes", async () => {
    const source = await readFile(sourceUrl, "utf8");
    const updateSource = functionSource(source, "updateTechnician", "deleteTechnician");
    const deleteSource = functionSource(source, "deleteTechnician", "updateServiceOrder");

    assert.match(updateSource, /managedTechnicianAuthorityGuard\.runUpdate\(/);
    assert.match(deleteSource, /managedTechnicianAuthorityGuard\.runDelete\(/);
    assert.match(updateSource, /existingAccount: existing/);
    assert.match(deleteSource, /existingAccount: technician/);
    assert.ok(
      updateSource.indexOf("managedTechnicianAuthorityGuard.runUpdate(")
        < updateSource.indexOf("identity.updateManagedTechnicianAccount"),
    );
    assert.ok(
      deleteSource.indexOf("managedTechnicianAuthorityGuard.runDelete(")
        < deleteSource.indexOf("identity.updateManagedProfile"),
    );
    assert.ok(
      deleteSource.indexOf("managedTechnicianAuthorityGuard.runDelete(")
        < deleteSource.indexOf("identity.deleteManagedUser"),
    );
  });
});
