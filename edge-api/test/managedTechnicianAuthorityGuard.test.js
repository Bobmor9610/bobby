import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { json } from "../src/modules/responseHelpers.js";
import { createManagedAccountAuthorityHandler } from "../src/services/managedAccountAuthorityHandler.js";
import { createManagedAccountAuthorityService } from "../src/services/managedAccountAuthorityService.js";
import { createManagedTechnicianAuthorityGuard } from "../src/services/managedTechnicianAuthorityGuard.js";

function createGuard({ ownerIds = [], currentRoles = ["technician"], readCurrentRoles } = {}) {
  const guard = createManagedTechnicianAuthorityGuard({
    managedAccountAuthorityHandler: createManagedAccountAuthorityHandler({
      managedAccountAuthority: createManagedAccountAuthorityService({
        systemAuthority: {
          async isSystemOwner(_env, userId) {
            return ownerIds.includes(userId);
          },
        },
      }),
      json,
    }),
    readCurrentRoles: readCurrentRoles || (async () => currentRoles),
  });
  return guard;
}

async function assertJsonCode(response, status, code) {
  assert.equal(response.status, status);
  assert.equal((await response.json()).code, code);
}

describe("managed technician authority guard", () => {
  for (const actor of [
    { name: "ordinary admin", value: { sub: 41, role: "admin", workspaceRoles: ["admin"] } },
    { name: "operations manager", value: { sub: 42, role: "operations_manager", workspaceRoles: ["operations_manager"] } },
  ]) {
    it(`blocks ${actor.name} update side effects when the technician target is the active owner`, async () => {
      const profileRename = mock.fn();
      const emailUpdate = mock.fn();
      const passwordReset = mock.fn();
      const technicianDeactivation = mock.fn();
      const guard = createGuard({
        ownerIds: [52],
        currentRoles: ["admin", "technician"],
      });

      const response = await guard.runUpdate({
        request: new Request("https://api.example.test/api/operations/technicians/9", { method: "PUT" }),
        env: {},
        actor: actor.value,
        existingAccount: {
          user_id: 52,
          role: "admin",
          user_status: "active",
        },
        nextStatus: "active",
        onAuthorized: async () => {
          await profileRename();
          await emailUpdate();
          await passwordReset();
          await technicianDeactivation();
          return Response.json({ ok: true });
        },
      });

      await assertJsonCode(response, 403, "system_owner_protected");
      assert.equal(profileRename.mock.callCount(), 0);
      assert.equal(emailUpdate.mock.callCount(), 0);
      assert.equal(passwordReset.mock.callCount(), 0);
      assert.equal(technicianDeactivation.mock.callCount(), 0);
    });

    it(`blocks ${actor.name} delete side effects when the technician target is the active owner`, async () => {
      const dbDeactivate = mock.fn();
      const authDelete = mock.fn();
      const dbDelete = mock.fn();
      const guard = createGuard({
        ownerIds: [52],
        currentRoles: ["admin", "technician"],
      });

      const response = await guard.runDelete({
        request: new Request("https://api.example.test/api/operations/technicians/9", { method: "DELETE" }),
        env: {},
        actor: actor.value,
        existingAccount: {
          user_id: 52,
          role: "admin",
          user_status: "active",
        },
        onAuthorized: async () => {
          await dbDeactivate();
          await authDelete();
          await dbDelete();
          return Response.json({ ok: true });
        },
      });

      await assertJsonCode(response, 403, "system_owner_protected");
      assert.equal(dbDeactivate.mock.callCount(), 0);
      assert.equal(authDelete.mock.callCount(), 0);
      assert.equal(dbDelete.mock.callCount(), 0);
    });
  }

  it("returns 503 and suppresses update side effects when authority lookup fails", async () => {
    const dbUpdate = mock.fn();
    const authUpdate = mock.fn();
    const passwordReset = mock.fn();
    const unavailable = new Error("authority unavailable");
    const guard = createManagedTechnicianAuthorityGuard({
      managedAccountAuthorityHandler: createManagedAccountAuthorityHandler({
        managedAccountAuthority: createManagedAccountAuthorityService({
          systemAuthority: {
            async isSystemOwner() {
              throw unavailable;
            },
          },
        }),
        json,
      }),
      readCurrentRoles: async () => ["technician"],
    });

    const response = await guard.runUpdate({
      request: new Request("https://api.example.test/api/operations/technicians/9", { method: "PUT" }),
      env: {},
      actor: { sub: 41, role: "admin", workspaceRoles: ["admin"] },
      existingAccount: {
        user_id: 70,
        role: "technician",
        user_status: "active",
      },
      nextStatus: "active",
      onAuthorized: async () => {
        await dbUpdate();
        await authUpdate();
        await passwordReset();
        return Response.json({ ok: true });
      },
    });

    await assertJsonCode(response, 503, "system_authority_unavailable");
    assert.equal(dbUpdate.mock.callCount(), 0);
    assert.equal(authUpdate.mock.callCount(), 0);
    assert.equal(passwordReset.mock.callCount(), 0);
  });

  it("returns 503 and suppresses delete side effects when authority lookup fails", async () => {
    const dbDeactivate = mock.fn();
    const authDelete = mock.fn();
    const dbDelete = mock.fn();
    const unavailable = new Error("authority unavailable");
    const guard = createManagedTechnicianAuthorityGuard({
      managedAccountAuthorityHandler: createManagedAccountAuthorityHandler({
        managedAccountAuthority: createManagedAccountAuthorityService({
          systemAuthority: {
            async isSystemOwner() {
              throw unavailable;
            },
          },
        }),
        json,
      }),
      readCurrentRoles: async () => ["technician"],
    });

    const response = await guard.runDelete({
      request: new Request("https://api.example.test/api/operations/technicians/9", { method: "DELETE" }),
      env: {},
      actor: { sub: 41, role: "admin", workspaceRoles: ["admin"] },
      existingAccount: {
        user_id: 70,
        role: "technician",
        user_status: "active",
      },
      onAuthorized: async () => {
        await dbDeactivate();
        await authDelete();
        await dbDelete();
        return Response.json({ ok: true });
      },
    });

    await assertJsonCode(response, 503, "system_authority_unavailable");
    assert.equal(dbDeactivate.mock.callCount(), 0);
    assert.equal(authDelete.mock.callCount(), 0);
    assert.equal(dbDelete.mock.callCount(), 0);
  });

  it("keeps owner self-delete on the stable last-owner protection path", async () => {
    const dbDeactivate = mock.fn();
    const authDelete = mock.fn();
    const dbDelete = mock.fn();
    const guard = createGuard({
      ownerIds: [52],
      currentRoles: ["admin", "technician"],
    });

    const response = await guard.runDelete({
      request: new Request("https://api.example.test/api/operations/technicians/9", { method: "DELETE" }),
      env: {},
      actor: { sub: 52, role: "admin", workspaceRoles: ["admin"] },
      existingAccount: {
        user_id: 52,
        role: "admin",
        user_status: "active",
      },
      onAuthorized: async () => {
        await dbDeactivate();
        await authDelete();
        await dbDelete();
        return Response.json({ ok: true });
      },
    });

    await assertJsonCode(response, 409, "last_owner_protected");
    assert.equal(dbDeactivate.mock.callCount(), 0);
    assert.equal(authDelete.mock.callCount(), 0);
    assert.equal(dbDelete.mock.callCount(), 0);
  });

  it("preserves the allowed non-owner technician update path for operations managers and uses a numeric target id", async () => {
    const dbUpdate = mock.fn();
    const authUpdate = mock.fn();
    const passwordReset = mock.fn();
    const roleReads = mock.fn(async (_env, userId, fallbackRole) => {
      assert.equal(userId, 70);
      assert.equal(fallbackRole, "technician");
      return ["technician"];
    });
    const guard = createGuard({ readCurrentRoles: roleReads });

    const response = await guard.runUpdate({
      request: new Request("https://api.example.test/api/operations/technicians/9", { method: "PUT" }),
      env: {},
      actor: { sub: 42, role: "operations_manager", workspaceRoles: ["operations_manager"] },
      existingAccount: {
        user_id: "70",
        role: "technician",
        user_status: "active",
      },
      nextStatus: "active",
      onAuthorized: async () => {
        await dbUpdate();
        await authUpdate();
        await passwordReset();
        return Response.json({ ok: true });
      },
    });

    assert.equal(response.status, 200);
    assert.equal(roleReads.mock.callCount(), 1);
    assert.equal(dbUpdate.mock.callCount(), 1);
    assert.equal(authUpdate.mock.callCount(), 1);
    assert.equal(passwordReset.mock.callCount(), 1);
  });

  it("preserves the allowed non-owner technician delete path for operations managers", async () => {
    const dbDeactivate = mock.fn();
    const authDelete = mock.fn();
    const dbDelete = mock.fn();
    const guard = createGuard({ currentRoles: ["technician"] });

    const response = await guard.runDelete({
      request: new Request("https://api.example.test/api/operations/technicians/9", { method: "DELETE" }),
      env: {},
      actor: { sub: 42, role: "operations_manager", workspaceRoles: ["operations_manager"] },
      existingAccount: {
        user_id: 70,
        role: "technician",
        user_status: "active",
      },
      onAuthorized: async () => {
        await dbDeactivate();
        await authDelete();
        await dbDelete();
        return Response.json({ ok: true });
      },
    });

    assert.equal(response.status, 200);
    assert.equal(dbDeactivate.mock.callCount(), 1);
    assert.equal(authDelete.mock.callCount(), 1);
    assert.equal(dbDelete.mock.callCount(), 1);
  });

  it("rejects a technician record without its linked numeric application user id", async () => {
    const guard = createGuard();

    await assert.rejects(
      guard.runUpdate({
        request: new Request("https://api.example.test/api/operations/technicians/9", { method: "PUT" }),
        env: {},
        actor: { sub: 42, role: "operations_manager", workspaceRoles: ["operations_manager"] },
        existingAccount: { id: 9, role: "technician" },
        onAuthorized: async () => Response.json({ ok: true }),
      }),
      /target user id/i,
    );
  });
});
