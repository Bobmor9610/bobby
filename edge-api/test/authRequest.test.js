import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AUTH_COOKIE_NAME, signJwt } from "../src/services/authService.js";
import { createAuthRequestHelpers } from "../src/middleware/authRequest.js";

function createHelpers() {
  const normalizeServerRole = (role) => String(role || "").trim();
  const normalizeRoleList = (roles = []) =>
    Array.from(
      new Set(
        (Array.isArray(roles) ? roles : [roles])
          .map(normalizeServerRole)
          .filter((role) => Boolean(role) && role !== "customer_service")
      )
    );
  const resolveRequestedWorkspaceRole = (requestedRole, availableRoles = []) => {
    const roles = normalizeRoleList(availableRoles);
    const requested = normalizeServerRole(requestedRole);
    if (requested && roles.includes(requested)) return requested;
    if (roles.includes("admin")) return "admin";
    if (roles.includes("operations_manager")) return "operations_manager";
    if (roles.includes("excel_uploader")) return "excel_uploader";
    if (roles.includes("technician")) return "technician";
    if (roles.includes("customer")) return "customer";
    return roles[0] || "";
  };

  return createAuthRequestHelpers({
    getPrivilegedWorkspaceRolesForEmail: (email) => (email === "owner@example.com" ? ["admin"] : []),
    normalizeRoleList,
    normalizeServerRole,
    resolveRequestedWorkspaceRole,
  });
}

async function authRequest(payload, headers = {}) {
  const token = await signJwt(payload, "test-secret");
  return new Request("https://api.example.test/api/protected", {
    headers: {
      Authorization: `Bearer ${token}`,
      ...headers,
    },
  });
}

async function cookieAuthRequest(payload, headers = {}) {
  const token = await signJwt(payload, "test-secret");
  return new Request("https://api.example.test/api/protected", {
    headers: {
      Cookie: `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`,
      ...headers,
    },
  });
}

function dbWithSessionUser(row) {
  return {
    prepare: () => ({
      bind: () => ({
        first: async () => row,
      }),
    }),
  };
}

describe("auth request helpers", () => {
  it("reads active users and honors requested workspace role", async () => {
    const helpers = createHelpers();
    const request = await authRequest(
      {
        sub: 10,
        email: "ops@example.com",
        role: "operations_manager",
        workspaceRoles: ["operations_manager", "technician"],
      },
      { "X-Workspace-Role": "technician" }
    );

    const user = await helpers.readActiveUser(request, { JWT_SECRET: "test-secret" });

    assert.equal(user.role, "technician");
    assert.deepEqual(user.workspaceRoles, ["operations_manager", "technician"]);
  });

  it("reads active users from the httpOnly session cookie", async () => {
    const helpers = createHelpers();
    const request = await cookieAuthRequest({
      sub: 20,
      email: "cookie@example.com",
      role: "operations_manager",
      workspaceRoles: ["operations_manager"],
    });

    const user = await helpers.readActiveUser(request, { JWT_SECRET: "test-secret" });

    assert.equal(user.email, "cookie@example.com");
    assert.equal(user.role, "operations_manager");
  });

  it("rejects inactive or missing auth users", async () => {
    const helpers = createHelpers();
    const inactiveRequest = await authRequest({ sub: 11, email: "x@example.com", role: "admin", status: "inactive" });
    const missingRequest = new Request("https://api.example.test/api/protected");

    assert.equal(await helpers.readActiveUser(inactiveRequest, { JWT_SECRET: "test-secret" }), null);
    assert.equal(await helpers.readActiveUser(missingRequest, { JWT_SECRET: "test-secret" }), null);
  });

  it("rejects legacy sessions when the stored user is inactive", async () => {
    const helpers = createHelpers();
    const request = await authRequest({ sub: 30, email: "inactive@example.com", role: "admin", status: "active" });

    const user = await helpers.readActiveUser(request, {
      JWT_SECRET: "test-secret",
      DB: dbWithSessionUser({
        id: 30,
        email: "inactive@example.com",
        name: "Inactive User",
        role: "admin",
        status: "inactive",
        session_version: 1,
      }),
    });

    assert.equal(user, null);
  });

  it("rejects legacy sessions after the user's session version changes", async () => {
    const helpers = createHelpers();
    const request = await authRequest({
      sub: 31,
      email: "admin@example.com",
      role: "admin",
      status: "active",
      sessionVersion: 1,
    });

    const user = await helpers.readActiveUser(request, {
      JWT_SECRET: "test-secret",
      DB: dbWithSessionUser({
        id: 31,
        email: "admin@example.com",
        name: "Admin User",
        role: "admin",
        status: "active",
        session_version: 2,
      }),
    });

    assert.equal(user, null);
  });

  it("refreshes legacy sessions through Supabase REST without the SQL compatibility RPC", async () => {
    const requestedUrls = [];
    const helpers = createAuthRequestHelpers({
      fetchImpl: async (url) => {
        requestedUrls.push(String(url));
        return new Response(JSON.stringify([{
          id: 32,
          email: "admin@example.com",
          name: "Admin User",
          role: "admin",
          status: "active",
          session_version: 1,
        }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    const request = await authRequest({
      sub: 32,
      email: "admin@example.com",
      role: "admin",
      status: "active",
      sessionVersion: 1,
    });

    const user = await helpers.readActiveUser(request, {
      JWT_SECRET: "test-secret",
      DB_PROVIDER: "supabase",
      SUPABASE_URL: "https://staging-project.supabase.co",
      SUPABASE_SECRET_KEY: "staging-secret",
      DB: {
        prepare() {
          throw new Error("SQL compatibility binding must not be used");
        },
      },
    });

    assert.equal(user.role, "admin");
    assert.equal(requestedUrls.length, 1);
    assert.match(requestedUrls[0], /\/rest\/v1\/users/);
  });

  it("allows admin access to operations manager routes but blocks unrelated roles", async () => {
    const helpers = createHelpers();
    const adminRequest = await authRequest({ sub: 12, email: "owner@example.com", role: "customer" });
    const technicianRequest = await authRequest({ sub: 13, email: "tech@example.com", role: "technician" });

    assert.equal((await helpers.requireAdmin(adminRequest, { JWT_SECRET: "test-secret" })).role, "admin");
    assert.equal((await helpers.requireRoles(adminRequest, { JWT_SECRET: "test-secret" }, ["operations_manager"])).role, "admin");
    assert.equal(await helpers.requireRoles(technicianRequest, { JWT_SECRET: "test-secret" }, ["operations_manager"]), null);
  });
});
