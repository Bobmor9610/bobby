import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPasswordChangeService } from "../src/services/passwordChangeService.js";

function createHarness({ user, providerResult = { ok: true }, persistError = null } = {}) {
  const calls = [];
  const service = createPasswordChangeService({
    fetchImpl: async (url) => { calls.push(["logout", String(url)]); return new Response(null, { status: 204 }); },
    getDatabase: () => ({ identity: { completePasswordChange: async (input) => { calls.push(["complete", input]); if (persistError) throw persistError; return { mustChangePassword: false }; } } }),
    readAuthUser: async () => user,
    readJson: async (request) => request.json(),
    supabaseAdminAuth: { updatePassword: async (_env, id, password) => { calls.push(["password", id, password]); return providerResult; } },
    writeAuditLog: async (_env, _request, entry) => calls.push(["audit", entry]),
  });
  return { calls, service };
}

const request = (body) => new Request("https://example.test/api/auth/password", {
  method: "POST",
  headers: { "Content-Type": "application/json", Cookie: "tarkeeb_session=access-token" },
  body: JSON.stringify(body),
});

describe("forced password change", () => {
  it("updates Supabase first, persists completion, audits, revokes sessions, and clears cookies", async () => {
    const { calls, service } = createHarness({ user: { sub: "42", supabaseUserId: "auth-42", email: "user@example.com", mustChangePassword: true } });
    const response = await service.changePassword(request({ newPassword: "StrongPassword1!", confirmPassword: "StrongPassword1!" }), {
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "publishable",
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { passwordChanged: true, mustChangePassword: false });
    assert.deepEqual(calls[0], ["password", "auth-42", "StrongPassword1!"]);
    assert.deepEqual(calls[1], ["complete", { userId: 42, authUserId: "auth-42" }]);
    assert.equal(calls.some(([type]) => type === "audit"), true);
    assert.equal(calls.some(([type]) => type === "logout"), true);
    assert.match(response.headers.get("Set-Cookie") || "", /Max-Age=0/);
  });

  it("does not clear the persistent requirement when provider or database finalization fails", async () => {
    const provider = createHarness({ user: { sub: "42", supabaseUserId: "auth-42", mustChangePassword: true }, providerResult: { ok: false, kind: "password_policy" } });
    assert.equal((await provider.service.changePassword(request({ newPassword: "StrongPassword1!", confirmPassword: "StrongPassword1!" }), {})).status, 422);
    assert.equal(provider.calls.some(([type]) => type === "complete"), false);

    const persistence = createHarness({ user: { sub: "42", supabaseUserId: "auth-42", mustChangePassword: true }, persistError: new Error("offline") });
    const response = await persistence.service.changePassword(request({ newPassword: "StrongPassword1!", confirmPassword: "StrongPassword1!" }), {});
    assert.equal(response.status, 503);
    assert.equal(persistence.calls.some(([type]) => type === "audit"), false);
  });

  it("rejects mismatch and weak passwords before touching Supabase", async () => {
    const { calls, service } = createHarness({ user: { sub: "42", supabaseUserId: "auth-42", mustChangePassword: true } });
    assert.equal((await service.changePassword(request({ newPassword: "StrongPassword1!", confirmPassword: "different" }), {})).status, 422);
    assert.equal((await service.changePassword(request({ newPassword: "weak", confirmPassword: "weak" }), {})).status, 422);
    assert.equal(calls.length, 0);
  });
});
