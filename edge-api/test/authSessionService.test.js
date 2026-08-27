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
    const service = createAuthSessionService({ readActiveUser: async () => null });
    const request = new Request("https://api.example.test/api/auth/session", {
      headers: { Cookie: `${AUTH_COOKIE_NAME}=expired-token` },
    });

    const response = await service.getAuthSession(request, {});

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: "Authentication required" });
    assert.match(response.headers.get("Set-Cookie") || "", /^tarkeeb_session=;/);
    assert.match(response.headers.get("Set-Cookie") || "", /Max-Age=0/);
    assert.equal(response.headers.get("X-Auth-Invalidated"), "true");
  });
});
