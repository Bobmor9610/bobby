import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SUPABASE_AUTH_MANAGED_PASSWORD_HASH,
  createSupabaseAdminAuthService,
  isRollingAuthMigrationEnabled,
} from "../src/services/supabaseAdminAuthService.js";

describe("Supabase admin auth service", () => {
  const env = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_SECRET_KEY: "secret-key",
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
    assert.equal(captured.init.headers.apikey, "secret-key");
    assert.equal(captured.body.email_confirm, true);
    assert.deepEqual(captured.body.app_metadata.workspace_roles, ["technician"]);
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
    assert.equal(SUPABASE_AUTH_MANAGED_PASSWORD_HASH, "supabase-auth-managed");
  });
});
