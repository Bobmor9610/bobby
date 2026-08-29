import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { evaluateManagedAccountAuthority } from "../src/services/managedAccountAuthorityPolicy.js";

const cases = [
  ["normal admin creates technician", { actorIsOwner: false, operation: "create", nextRoles: ["technician"] }, true, "allowed"],
  ["normal admin creates admin", { actorIsOwner: false, operation: "create", nextRoles: ["admin"] }, false, "system_owner_required"],
  ["owner creates admin", { actorIsOwner: true, operation: "create", nextRoles: ["admin"] }, true, "allowed"],
  ["normal admin updates owner", { actorIsOwner: false, operation: "update", targetIsOwner: true, currentRoles: ["admin"], nextRoles: ["admin"] }, false, "system_owner_protected"],
  ["normal admin updates another admin", { actorIsOwner: false, operation: "update", currentRoles: ["admin"], nextRoles: ["admin"] }, false, "system_owner_required"],
  ["normal admin promotes customer", { actorIsOwner: false, operation: "update", currentRoles: ["customer"], nextRoles: ["admin"] }, false, "system_owner_required"],
  ["owner deactivates self", { actorIsOwner: true, operation: "update", targetIsOwner: true, isSelf: true, nextStatus: "inactive", currentRoles: ["admin"], nextRoles: ["admin"] }, false, "last_owner_protected"],
  ["owner deletes self", { actorIsOwner: true, operation: "delete", targetIsOwner: true, isSelf: true, currentRoles: ["admin"] }, false, "last_owner_protected"],
  ["owner updates ordinary admin", { actorIsOwner: true, operation: "update", currentRoles: ["admin"], nextRoles: ["admin"] }, true, "allowed"],
];

describe("managed account authority policy", () => {
  for (const [name, input, allowed, code] of cases) {
    it(name, () => {
      const result = evaluateManagedAccountAuthority(input);

      assert.equal(result.allowed, allowed);
      assert.equal(result.code, code);
      assert.equal(typeof result.message, "string");
      assert.ok(result.message.length > 0);
    });
  }

  it("treats an admin primary role or workspace role as administrative authority", () => {
    assert.equal(evaluateManagedAccountAuthority({
      actorIsOwner: false,
      operation: "update",
      currentRole: "admin",
      currentRoles: ["customer"],
      nextRoles: ["customer"],
    }).code, "system_owner_required");

    assert.equal(evaluateManagedAccountAuthority({
      actorIsOwner: false,
      operation: "update",
      currentRole: "customer",
      currentRoles: ["admin"],
      nextRoles: ["customer"],
    }).code, "system_owner_required");
  });

  it("prevents an owner identity from losing the admin role", () => {
    assert.deepEqual(evaluateManagedAccountAuthority({
      actorIsOwner: true,
      targetIsOwner: true,
      isSelf: true,
      operation: "update",
      currentRoles: ["admin"],
      nextRoles: ["operations_manager"],
      nextStatus: "active",
    }), {
      allowed: false,
      code: "last_owner_protected",
      message: "The active system owner must retain administrator authority",
    });
  });

  it("classifies every non-owner mutation of the owner as owner protection", () => {
    const result = evaluateManagedAccountAuthority({
      actorIsOwner: false,
      targetIsOwner: true,
      isSelf: false,
      operation: "update",
      currentRoles: ["admin"],
      nextRoles: ["customer"],
      nextStatus: "active",
    });

    assert.equal(result.allowed, false);
    assert.equal(result.code, "system_owner_protected");
  });

  it("does not read runtime authority inputs", async () => {
    const source = await readFile(
      new URL("../src/services/managedAccountAuthorityPolicy.js", import.meta.url),
      "utf8",
    );

    assert.doesNotMatch(source, /process\.env|\benv\b|email|jwt|getDatabase|systemAuthority/i);
  });
});
