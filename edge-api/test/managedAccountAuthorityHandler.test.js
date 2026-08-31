import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { json } from "../src/modules/responseHelpers.js";
import { createManagedAccountAuthorityHandler } from "../src/services/managedAccountAuthorityHandler.js";
import { createManagedAccountAuthorityService } from "../src/services/managedAccountAuthorityService.js";

function rejectingAuthority() {
  const unavailable = new Error("authority store unavailable");
  return createManagedAccountAuthorityService({
    systemAuthority: {
      async isSystemOwner() {
        throw unavailable;
      },
    },
  });
}

async function assertUnavailable(response) {
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    message: "System authority verification is temporarily unavailable",
    code: "system_authority_unavailable",
  });
}

describe("managed account authority handler", () => {
  it("returns 503 and suppresses create DB/Auth mutations when authority lookup fails", async () => {
    const dbCreate = mock.fn();
    const authCreate = mock.fn();
    const handler = createManagedAccountAuthorityHandler({
      managedAccountAuthority: rejectingAuthority(),
      json,
    });

    const response = await handler.runCreate({
      request: new Request("https://api.example.test/api/admin/users", { method: "POST" }),
      env: {},
      actor: { sub: 41, role: "admin" },
      nextRoles: ["customer"],
      onAuthorized: async () => {
        await authCreate();
        await dbCreate();
        return Response.json({ ok: true });
      },
    });

    await assertUnavailable(response);
    assert.equal(dbCreate.mock.callCount(), 0);
    assert.equal(authCreate.mock.callCount(), 0);
  });

  it("returns 503 and suppresses update/password-reset DB/Auth mutations when authority lookup fails", async () => {
    const dbUpdate = mock.fn();
    const authUpdate = mock.fn();
    const passwordReset = mock.fn();
    const handler = createManagedAccountAuthorityHandler({
      managedAccountAuthority: rejectingAuthority(),
      json,
    });

    const response = await handler.runMutation({
      request: new Request("https://api.example.test/api/admin/users/70", { method: "PUT" }),
      env: {},
      actor: { sub: 41, role: "admin" },
      input: {
        targetId: 70,
        operation: "update",
        currentRoles: ["customer"],
        nextRoles: ["customer"],
        nextStatus: "active",
      },
      onAuthorized: async () => {
        await dbUpdate();
        await authUpdate();
        await passwordReset();
        return Response.json({ ok: true });
      },
    });

    await assertUnavailable(response);
    assert.equal(dbUpdate.mock.callCount(), 0);
    assert.equal(authUpdate.mock.callCount(), 0);
    assert.equal(passwordReset.mock.callCount(), 0);
  });

  it("returns 503 and suppresses delete DB/Auth mutations when authority lookup fails", async () => {
    const dbDeactivate = mock.fn();
    const authDelete = mock.fn();
    const dbDelete = mock.fn();
    const handler = createManagedAccountAuthorityHandler({
      managedAccountAuthority: rejectingAuthority(),
      json,
    });

    const response = await handler.runMutation({
      request: new Request("https://api.example.test/api/admin/users/70", { method: "DELETE" }),
      env: {},
      actor: { sub: 41, role: "admin" },
      input: {
        targetId: 70,
        operation: "delete",
        currentRoles: ["customer"],
      },
      onAuthorized: async () => {
        await dbDeactivate();
        await authDelete();
        await dbDelete();
        return Response.json({ ok: true });
      },
    });

    await assertUnavailable(response);
    assert.equal(dbDeactivate.mock.callCount(), 0);
    assert.equal(authDelete.mock.callCount(), 0);
    assert.equal(dbDelete.mock.callCount(), 0);
  });

  it("returns stable denial JSON and never enters the mutation continuation", async () => {
    let mutationCalls = 0;
    const handler = createManagedAccountAuthorityHandler({
      managedAccountAuthority: {
        async authorizeCreate() {
          return {
            allowed: false,
            code: "system_owner_required",
            message: "System owner authority is required for administrator account management",
          };
        },
      },
      json,
    });

    const response = await handler.runCreate({
      request: new Request("https://api.example.test/api/admin/users", { method: "POST" }),
      env: {},
      actor: { sub: 41, role: "admin" },
      nextRoles: ["admin"],
      onAuthorized: async () => {
        mutationCalls += 1;
        return Response.json({ ok: true });
      },
    });

    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "system_owner_required");
    assert.equal(mutationCalls, 0);
  });
});
