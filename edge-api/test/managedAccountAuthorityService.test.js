import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createManagedAccountAuthorityService } from "../src/services/managedAccountAuthorityService.js";

function createService(ownerIds = []) {
  const calls = [];
  const owners = new Set(ownerIds);
  const service = createManagedAccountAuthorityService({
    systemAuthority: {
      async isSystemOwner(env, userId) {
        calls.push({ env, userId });
        return owners.has(userId);
      },
    },
  });
  return { calls, service };
}

describe("managed account authority service", () => {
  it("resolves actor ownership and rejects ordinary-admin creation of an admin", async () => {
    const env = { marker: "runtime" };
    const { calls, service } = createService();

    const result = await service.authorizeCreate(
      env,
      { sub: "41", role: "admin", workspaceRoles: ["admin"] },
      ["admin"],
    );

    assert.equal(result.allowed, false);
    assert.equal(result.code, "system_owner_required");
    assert.deepEqual(calls, [{ env, userId: 41 }]);
  });

  it("resolves actor and target ownership by numeric application ID on every mutation", async () => {
    const env = { marker: "runtime" };
    const { calls, service } = createService([52]);
    const actor = { id: "52", role: "admin", roles: ["admin"] };

    assert.equal((await service.authorizeMutation(env, actor, {
      targetId: "71",
      operation: "update",
      currentRole: "admin",
      currentRoles: ["admin"],
      nextRole: "admin",
      nextRoles: ["admin"],
      nextStatus: "active",
    })).allowed, true);
    assert.equal((await service.authorizeMutation(env, actor, {
      targetId: 72,
      operation: "delete",
      currentRole: "customer",
      currentRoles: ["customer"],
    })).allowed, true);

    assert.deepEqual(calls.map(({ userId }) => userId), [52, 71, 52, 72]);
    assert.ok(calls.every(({ userId }) => Number.isSafeInteger(userId)));
  });

  it("lets an ordinary admin update non-administrative managed accounts", async () => {
    const { service } = createService();
    const actor = { sub: 41, role: "admin", workspaceRoles: ["admin"] };

    for (const role of ["technician", "customer_service", "customer"]) {
      const result = await service.authorizeMutation({}, actor, {
        targetId: 70,
        operation: "update",
        currentRole: role,
        currentRoles: [role],
        nextRole: role,
        nextRoles: [role],
        nextStatus: "active",
      });
      assert.equal(result.allowed, true, role);
    }
  });

  it("lets an operations manager update a non-owner technician when the route opts into technician-only protection", async () => {
    const { service } = createService();

    const result = await service.authorizeMutation({}, {
      sub: 42,
      role: "operations_manager",
      workspaceRoles: ["operations_manager"],
    }, {
      targetId: 70,
      operation: "update",
      currentRole: "technician",
      currentRoles: ["technician"],
      nextRole: "technician",
      nextRoles: ["technician"],
      nextStatus: "active",
      allowNonAdminActor: true,
    });

    assert.equal(result.allowed, true);
  });

  it("lets the owner update an ordinary administrator", async () => {
    const { service } = createService([52]);

    const result = await service.authorizeMutation({}, { sub: 52, role: "admin" }, {
      targetId: 71,
      operation: "update",
      currentRole: "admin",
      currentRoles: ["admin"],
      nextRole: "admin",
      nextRoles: ["admin"],
      nextStatus: "active",
    });

    assert.equal(result.allowed, true);
  });

  it("prevents deleting or deactivating the active owner through managed-account routes", async () => {
    const { service } = createService([52]);

    const selfDelete = await service.authorizeMutation({}, { sub: 52, role: "admin" }, {
      targetId: 52,
      operation: "delete",
      currentRole: "admin",
      currentRoles: ["admin"],
    });
    const otherDeactivate = await service.authorizeMutation({}, { sub: 41, role: "admin" }, {
      targetId: 52,
      operation: "update",
      currentRole: "admin",
      currentRoles: ["admin"],
      nextRole: "admin",
      nextRoles: ["admin"],
      nextStatus: "inactive",
    });

    assert.equal(selfDelete.allowed, false);
    assert.equal(selfDelete.code, "last_owner_protected");
    assert.equal(otherDeactivate.allowed, false);
    assert.equal(otherDeactivate.code, "system_owner_protected");
  });

  it("rethrows authority-store failures rather than returning an allow decision", async () => {
    const databaseError = new Error("authority database unavailable");
    const service = createManagedAccountAuthorityService({
      systemAuthority: {
        async isSystemOwner() {
          throw databaseError;
        },
      },
    });

    await assert.rejects(
      service.authorizeCreate({}, { sub: 41, role: "admin" }, ["customer"]),
      (error) => error === databaseError,
    );
    await assert.rejects(
      service.authorizeMutation({}, { sub: 41, role: "admin" }, {
        targetId: 70,
        operation: "update",
        currentRoles: ["customer"],
        nextRoles: ["customer"],
      }),
      (error) => error === databaseError,
    );
  });

  it("rejects invalid actor and target application ids before consulting the authority store", async () => {
    const { calls, service } = createService();

    await assert.rejects(
      service.authorizeCreate({}, { sub: "not-a-user", role: "admin" }, ["customer"]),
      /actor id/i,
    );
    await assert.rejects(
      service.authorizeMutation({}, { sub: 41, role: "admin" }, {
        targetId: "0",
        operation: "update",
        currentRoles: ["customer"],
        nextRoles: ["customer"],
      }),
      /target id/i,
    );
    assert.deepEqual(calls, []);
  });

});
