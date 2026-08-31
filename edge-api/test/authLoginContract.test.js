import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildLoginResponsePayload } from "../src/services/authLoginContract.js";

describe("auth login response contract", () => {
  const providerPayload = {
    token: "access-token",
    refreshToken: "refresh-token",
    expiresAt: 1_800_000_000,
    user: {
      id: "user-12",
      email: "ops@example.com",
      role: "operations_manager",
      workspaceRoles: ["operations_manager"],
      systemAuthorities: ["system_owner"],
    },
  };

  it("returns only the safe user payload to browser sessions", () => {
    assert.deepEqual(
      buildLoginResponsePayload(providerPayload, { browserSessionOnly: true }),
      { user: providerPayload.user }
    );
  });

  it("preserves bearer fields for the transitional mobile contract", () => {
    assert.deepEqual(
      buildLoginResponsePayload(providerPayload, { browserSessionOnly: false }),
      providerPayload
    );
  });

  it("uses explicit access-token names for the native mobile contract", () => {
    assert.deepEqual(
      buildLoginResponsePayload(providerPayload, { nativeMobileSession: true }),
      {
        accessToken: "access-token",
        refreshToken: "refresh-token",
        expiresAt: 1_800_000_000,
        user: providerPayload.user,
      }
    );
  });

  it("keeps the server-sanitized authority hint inside the user payload", () => {
    const browserPayload = buildLoginResponsePayload(providerPayload, { browserSessionOnly: true });
    const nativePayload = buildLoginResponsePayload(providerPayload, { nativeMobileSession: true });

    assert.deepEqual(browserPayload.user.systemAuthorities, ["system_owner"]);
    assert.deepEqual(nativePayload.user.systemAuthorities, ["system_owner"]);
    assert.equal("systemAuthorities" in browserPayload, false);
    assert.equal("systemAuthorities" in nativePayload, false);
  });
});
