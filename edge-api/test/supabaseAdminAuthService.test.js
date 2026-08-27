import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SUPABASE_AUTH_MANAGED_PASSWORD_HASH,
  createSupabaseAdminAuthService,
  isManagedAuthLifecycleEnabled,
  isRollingAuthMigrationEnabled,
} from "../src/services/supabaseAdminAuthService.js";

describe("Supabase admin auth service", () => {
  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_SECRET_KEY: "sb_secret_test",
  };

  it("creates an email-confirmed identity with server-owned role metadata", async () => {
    let captured;
    const service = createSupabaseAdminAuthService({
      fetchImpl: async (url, init) => {
        captured = { url, init, body: JSON.parse(init.body) };
        return Response.json({ id: "auth-user-1", email: "tech@example.com" });
      },
    });

    const result = await service.createIdentity(env, {
      email: "tech@example.com",
      password: "StrongPass1!",
      role: "technician",
      workspaceRoles: ["technician"],
    });

    assert.equal(result.ok, true);
    assert.equal(result.user.id, "auth-user-1");
    assert.equal(captured.url, "https://project.supabase.co/auth/v1/admin/users");
    assert.equal(captured.init.method, "POST");
    assert.equal(captured.init.headers.apikey, "sb_secret_test");
    assert.equal(captured.init.headers.Authorization, undefined);
    assert.equal(captured.body.email_confirm, true);
    assert.equal(captured.body.ban_duration, "none");
    assert.deepEqual(captured.body.app_metadata.workspace_roles, ["technician"]);
  });

  it("updates credentials, roles, and inactive state through the admin endpoint", async () => {
    let captured;
    const service = createSupabaseAdminAuthService({
      fetchImpl: async (url, init) => {
        captured = { url, init, body: JSON.parse(init.body) };
        return Response.json({ id: "auth-user-1" });
      },
    });

    const result = await service.updateIdentity(env, "auth-user-1", {
      email: "new@example.com",
      password: "ChangedPass1!",
      role: "operations_manager",
      workspaceRoles: ["operations_manager", "technician"],
      status: "inactive",
    });

    assert.equal(result.ok, true);
    assert.equal(captured.url, "https://project.supabase.co/auth/v1/admin/users/auth-user-1");
    assert.equal(captured.init.method, "PUT");
    assert.equal(captured.body.email_confirm, true);
    assert.equal(captured.body.ban_duration, "876000h");
    assert.deepEqual(captured.body.app_metadata.workspace_roles, ["operations_manager", "technician"]);
  });

  it("hard deletes an Auth identity through the admin endpoint", async () => {
    let captured;
    const service = createSupabaseAdminAuthService({
      fetchImpl: async (url, init) => {
        captured = { url, init };
        return Response.json({ id: "auth-user-1" });
      },
    });

    assert.equal((await service.deleteIdentity(env, "auth-user-1")).ok, true);
    assert.equal(captured.url, "https://project.supabase.co/auth/v1/admin/users/auth-user-1");
    assert.equal(captured.init.method, "DELETE");
  });

  it("classifies password-policy and duplicate failures without returning provider details", async () => {
    const responses = [
      Response.json({ msg: "Password should contain a symbol" }, { status: 422 }),
      Response.json({ message: "User already registered" }, { status: 422 }),
    ];
    const service = createSupabaseAdminAuthService({ fetchImpl: async () => responses.shift() });

    assert.deepEqual(
      await service.createIdentity(env, { email: "a@example.com", password: "weak" }),
      { ok: false, kind: "password_policy", status: 422 },
    );
    assert.deepEqual(
      await service.createIdentity(env, { email: "a@example.com", password: "StrongPass1!" }),
      { ok: false, kind: "duplicate", status: 422 },
    );
  });

  it("keeps rolling migration opt-in and uses a non-password marker after migration", () => {
    assert.equal(isRollingAuthMigrationEnabled({ AUTH_ROLLING_MIGRATION_ENABLED: "true" }), true);
    assert.equal(isRollingAuthMigrationEnabled({}), false);
    assert.equal(isManagedAuthLifecycleEnabled({ AUTH_ACCOUNT_LIFECYCLE_ENABLED: "true" }), true);
    assert.equal(isManagedAuthLifecycleEnabled({}), false);
    assert.equal(SUPABASE_AUTH_MANAGED_PASSWORD_HASH, "supabase-auth-managed");
  });
});
