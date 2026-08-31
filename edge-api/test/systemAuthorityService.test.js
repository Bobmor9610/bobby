import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SYSTEM_OWNER_AUTHORITY,
  createSystemAuthorityService,
  normalizeSystemAuthorities,
} from "../src/services/systemAuthorityService.js";

function createService({ getActiveGrantForUser } = {}) {
  return createSystemAuthorityService({
    getDatabase: () => ({
      systemAuthority: {
        getActiveGrantForUser: getActiveGrantForUser || (async (userId, authority) =>
          userId === 52 && authority === "system_owner"
            ? { id: 7, user_id: 52, authority }
            : null),
      },
    }),
  });
}

describe("system authority service", () => {
  it("resolves system-owner authority only from an active grant", async () => {
    const service = createService();

    assert.equal(SYSTEM_OWNER_AUTHORITY, "system_owner");
    assert.deepEqual(await service.listForUser({}, 52), ["system_owner"]);
    assert.equal(await service.isSystemOwner({}, 52), true);
    assert.deepEqual(await service.listForUser({}, "52"), ["system_owner"]);
    assert.equal(await service.isSystemOwner({}, "52"), true);
    assert.equal(await service.isSystemOwner({}, 53), false);
  });

  it("normalizes only the supported system-owner authority", () => {
    assert.deepEqual(
      normalizeSystemAuthorities([" system_owner ", "system_owner", "admin", null]),
      ["system_owner"]
    );
    assert.deepEqual(normalizeSystemAuthorities("admin"), []);
  });

  it("requires both an admin actor and an active system-owner grant", async () => {
    const service = createService();
    const owner = { sub: "52", role: "admin" };

    assert.equal((await service.requireSystemOwner({}, owner)).sub, "52");
    assert.equal(await service.requireSystemOwner({}, { sub: "52", role: "operations_manager" }), null);
    assert.equal(await service.requireSystemOwner({}, { sub: "53", role: "admin" }), null);
  });

  it("fails closed for invalid user IDs without querying the adapter", async () => {
    let calls = 0;
    const service = createService({
      getActiveGrantForUser: async () => {
        calls += 1;
        return { id: 7, user_id: 52, authority: "system_owner" };
      },
    });

    for (const userId of [undefined, null, "", 0, -1, "not-a-number", 52.5]) {
      assert.deepEqual(await service.listForUser({}, userId), []);
      assert.equal(await service.isSystemOwner({}, userId), false);
    }
    assert.equal(calls, 0);
  });

  it("rejects coercible and noncanonical user IDs before resolving the database adapter", async () => {
    let databaseResolutions = 0;
    let adapterCalls = 0;
    const service = createSystemAuthorityService({
      getDatabase: () => {
        databaseResolutions += 1;
        return {
          systemAuthority: {
            getActiveGrantForUser: async () => {
              adapterCalls += 1;
              return { id: 7, user_id: 52, authority: "system_owner" };
            },
          },
        };
      },
    });

    for (const userId of [true, [52], {}, Object.create(null), "052", " 52", "52 ", "+52", "52.0", "5e1", Symbol("52")]) {
      assert.deepEqual(await service.listForUser({}, userId), []);
      assert.equal(await service.isSystemOwner({}, userId), false);
    }
    assert.equal(databaseResolutions, 0);
    assert.equal(adapterCalls, 0);
  });

  it("propagates database errors instead of converting them to owner access", async () => {
    const databaseError = new Error("database unavailable");
    const service = createService({
      getActiveGrantForUser: async () => {
        throw databaseError;
      },
    });

    await assert.rejects(service.isSystemOwner({}, 52), databaseError);
    await assert.rejects(service.listForUser({}, 52), databaseError);
    await assert.rejects(service.requireSystemOwner({}, { sub: "52", role: "admin" }), databaseError);
  });
});
