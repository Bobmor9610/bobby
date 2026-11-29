import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AUTH_COOKIE_NAME } from "../src/services/authService.js";
import { createAuthSessionService } from "../src/services/authSessionService.js";

describe("auth session service", () => {
  it("returns a safe current-user payload for an active cookie session", async () => {
    const service = createAuthSessionService({
      readActiveUser: async () => ({
        sub: "user-12",
        email: "ops@example.com",
        name: "Operations User",
        role: "operations_manager",
        roles: ["operations_manager", "technician"],
        workspaceRoles: ["operations_manager", "technician"],
        status: "active",
        mustChangePassword: true,
        exp: 9999999999,
        sessionVersion: 4,
      }),
      readTechnicianForUser: async () => {
        throw new Error("non-technician sessions must not query technician profiles");
      },
    });

    const response = await service.getAuthSession(
      new Request("https://api.example.test/api/auth/session", {
        headers: { Cookie: `${AUTH_COOKIE_NAME}=opaque-token` },
      }),
      {}
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      user: {
        id: "user-12",
        email: "ops@example.com",
        name: "Operations User",
        role: "operations_manager",
        workspaceRoles: ["operations_manager", "technician"],
        systemAuthorities: [],
        status: "active",
        mustChangePassword: true,
        technicianId: null,
        region: null,
        zone: null,
        technicianName: null,
        technician: null,
      },
    });
  });

  it("returns the fixed system owner display hint for an active numeric user", async () => {
    const service = createAuthSessionService({
      readActiveUser: async () => ({
        sub: "52",
        email: "owner@example.com",
        name: "System Owner",
        role: "admin",
        workspaceRoles: ["admin"],
      }),
      readSystemAuthoritiesForUser: async (env, userId) => {
        assert.equal(env.name, "test-env");
        assert.equal(userId, "52");
        return ["system_owner"];
      },
    });

    const response = await service.getAuthSession(
      new Request("https://api.example.test/api/auth/session"),
      { name: "test-env" }
    );

    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).user.systemAuthorities, ["system_owner"]);
  });

  it("returns an empty system-authority hint for an ordinary numeric admin session", async () => {
    let authorityReads = 0;
    const service = createAuthSessionService({
      readActiveUser: async () => ({
        sub: "54",
        email: "admin@example.com",
        name: "Ordinary Admin",
        role: "admin",
        workspaceRoles: ["admin"],
      }),
      readSystemAuthoritiesForUser: async (env, userId) => {
        authorityReads += 1;
        assert.equal(env.name, "test-env");
        assert.equal(userId, "54");
        return [];
      },
    });

    const response = await service.getAuthSession(
      new Request("https://api.example.test/api/auth/session"),
      { name: "test-env" }
    );

    assert.equal(response.status, 200);
    assert.equal(authorityReads, 1);
    assert.deepEqual((await response.json()).user.systemAuthorities, []);
  });

  it("normalizes unsupported authority values before exposing the hint", async () => {
    const service = createAuthSessionService({
      readActiveUser: async () => ({ sub: "53", role: "admin" }),
      readSystemAuthoritiesForUser: async () => [
        " system_owner ",
        "system_owner",
        "system_admin",
        null,
      ],
    });

    const response = await service.getAuthSession(
      new Request("https://api.example.test/api/auth/session"),
      {}
    );

    assert.deepEqual((await response.json()).user.systemAuthorities, ["system_owner"]);
  });

  it("does not ask for authority data for a non-numeric session identity", async () => {
    let authorityReads = 0;
    const service = createAuthSessionService({
      readActiveUser: async () => ({ sub: "supabase-uuid", role: "admin" }),
      readSystemAuthoritiesForUser: async () => {
        authorityReads += 1;
        return ["system_owner"];
      },
    });

    const response = await service.getAuthSession(
      new Request("https://api.example.test/api/auth/session"),
      {}
    );

    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).user.systemAuthorities, []);
    assert.equal(authorityReads, 0);
  });

  it("restores the linked technician profile for technician sessions", async () => {
    const service = createAuthSessionService({
      readActiveUser: async () => ({
        sub: "tech-user-7",
        email: "tech@example.com",
        name: "Field Technician",
        role: "technician",
        workspaceRoles: ["technician"],
        status: "active",
      }),
      readTechnicianForUser: async (env, userId) => {
        assert.equal(env.name, "test-env");
        assert.equal(userId, "tech-user-7");
        return { id: 77, user_id: "tech-user-7", name: "Field Technician", zone: "riyadh" };
      },
      mapTechnician: () => ({
        id: "77",
        userId: "tech-user-7",
        name: "Field Technician",
        region: "الرياض",
        zone: "riyadh",
        teamRole: "manager",
      }),
    });

    const response = await service.getAuthSession(
      new Request("https://api.example.test/api/auth/session"),
      { name: "test-env" }
    );
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.user.technicianId, "77");
    assert.equal(body.user.region, "الرياض");
    assert.equal(body.user.zone, "riyadh");
    assert.equal(body.user.technicianName, "Field Technician");
    assert.deepEqual(body.user.technician, {
      id: "77",
      userId: "tech-user-7",
      name: "Field Technician",
      region: "الرياض",
      zone: "riyadh",
      teamRole: "manager",
    });
  });

  it("restores top-level manager navigation fields without changing their technician role", async () => {
    let reads = 0;
    const service = createAuthSessionService({
      readActiveUser: async () => ({
        sub: "manager-user-8",
        email: "manager@example.com",
        name: "Regional Manager",
        role: "technician",
        workspaceRoles: ["technician"],
        status: "active",
      }),
      readTechnicianForUser: async () => {
        reads += 1;
        return {
          id: 88,
          user_id: "manager-user-8",
          name: "Regional Manager",
          zone: "riyadh",
          team_role: "manager",
          manager_technician_id: null,
        };
      },
      mapTechnician: (row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        name: row.name,
        email: row.email,
        region: "الرياض",
        zone: row.zone,
        teamRole: row.team_role,
        managerTechnicianId: row.manager_technician_id,
      }),
    });

    const response = await service.getAuthSession(
      new Request("https://api.example.test/api/auth/session"),
      {}
    );
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(reads, 1);
    assert.equal(body.user.role, "technician");
    assert.equal(body.user.technician.teamRole, "manager");
    assert.equal(body.user.technician.managerTechnicianId, null);
    assert.equal(body.user.technician.email, "manager@example.com");
  });

  it("rejects an invalid session and expires the stale cookie", async () => {
    let authorityReads = 0;
    const service = createAuthSessionService({
      readActiveUser: async () => null,
      readSystemAuthoritiesForUser: async () => {
        authorityReads += 1;
        return ["system_owner"];
      },
    });
    const request = new Request("https://api.example.test/api/auth/session", {
      headers: { Cookie: `${AUTH_COOKIE_NAME}=expired-token` },
    });

    const response = await service.getAuthSession(request, {});

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: "Authentication required" });
    assert.match(response.headers.get("Set-Cookie") || "", /^tarkeeb_session=;/);
    assert.match(response.headers.get("Set-Cookie") || "", /Max-Age=0/);
    assert.equal(response.headers.get("X-Auth-Invalidated"), "true");
    assert.equal(authorityReads, 0);
  });
  it("reads system authorities and the technician profile in parallel", async () => {
    const started = [];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const service = createAuthSessionService({
      readActiveUser: async () => ({ sub: "44", email: "tech@example.com", role: "technician", workspaceRoles: ["technician"] }),
      readSystemAuthoritiesForUser: async () => { started.push("authorities"); await gate; return []; },
      readTechnicianForUser: async () => { started.push("technician"); await gate; return { id: 7, user_id: 44, name: "Tech" }; },
    });

    const pending = service.getAuthSession(new Request("https://api.example.test/api/auth/session"), {});
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(started.sort(), ["authorities", "technician"]);
    release();
    const response = await pending;

    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.technicianId, 7);
  });
});
