import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  assertSystemOwnerTarget,
  executeSystemOwnerAuthority,
  normalizeOwnerEmail,
  parseSystemOwnerArgs,
  sanitizeOutput,
  serializeSanitizedSummary,
  validateReason,
} from "../scripts/system-owner-authority.mjs";

const STAGING_REF = "dfxmvsydcjabmlkzmsru";
const OWNER_EMAIL = "bobmorgann1@gmail.com";
const BASE_ENV = {
  SUPABASE_STAGING_URL: `https://${STAGING_REF}.supabase.co`,
  SUPABASE_STAGING_SECRET_KEY: "sb_secret_test_only",
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createRestMock({
  users = [{ id: 52, email: OWNER_EMAIL, role: "member", status: "active", auth_user_id: "34420fc5-543d-4d69-9bed-0fd9c025f7d1" }],
  roles = [{ role: "admin" }],
  grants = [],
  rpc = { outcome: "granted", userId: 52, authority: "system_owner", active: true, grantId: 9 },
} = {}) {
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, init });
    if (url.pathname === "/rest/v1/users") return jsonResponse(users);
    if (url.pathname === "/rest/v1/user_workspace_roles") return jsonResponse(roles);
    if (url.pathname === "/rest/v1/system_authority_grants") return jsonResponse(grants);
    if (url.pathname === "/rest/v1/rpc/set_system_owner_authority") return jsonResponse(rpc);
    return jsonResponse({ message: "unexpected request" }, 500);
  };
  return { calls, fetchImpl };
}

function grantArgs(overrides = {}) {
  return {
    command: "grant",
    environment: "staging",
    expectedRef: STAGING_REF,
    email: OWNER_EMAIL,
    reason: "Initial Staging system owner grant",
    ...overrides,
  };
}

describe("system owner authority command guards", () => {
  it("rejects every non-Staging environment and every unexpected project ref", () => {
    assert.throws(
      () => assertSystemOwnerTarget({ environment: "production", expectedRef: "ebpdlfweiojtqwrragzc", email: OWNER_EMAIL }),
      /staging only/i,
    );
    assert.throws(
      () => assertSystemOwnerTarget({ environment: "staging", expectedRef: "ebpdlfweiojtqwrragzc", email: OWNER_EMAIL }),
      /ref mismatch/i,
    );
    assert.throws(
      () => assertSystemOwnerTarget({ environment: "staging", expectedRef: STAGING_REF, email: "other@example.com" }),
      /email mismatch/i,
    );
  });

  it("normalizes only the exact owner email and enforces a trimmed 10-500 character reason", () => {
    assert.equal(normalizeOwnerEmail(" BOBMORGANN1@GMAIL.COM "), OWNER_EMAIL);
    assert.throws(() => validateReason("short"), /10/);
    assert.throws(() => validateReason(` ${"x".repeat(501)} `), /500/);
    assert.equal(validateReason("  a valid operational reason  "), "a valid operational reason");
  });

  it("parses the supported interface and rejects credential CLI options", () => {
    assert.deepEqual(
      parseSystemOwnerArgs([
        "inspect",
        "--environment=staging",
        `--expected-ref=${STAGING_REF}`,
        `--email=${OWNER_EMAIL}`,
      ]),
      {
        command: "inspect",
        environment: "staging",
        expectedRef: STAGING_REF,
        email: OWNER_EMAIL,
        reason: null,
      },
    );
    assert.throws(
      () => parseSystemOwnerArgs([
        "grant",
        "--environment=staging",
        `--expected-ref=${STAGING_REF}`,
        `--email=${OWNER_EMAIL}`,
        "--reason=legitimate operational reason",
        "--token=must-not-be-accepted",
      ]),
      /unknown option|token/i,
    );
  });

  it("requires an exact locally linked Staging ref before grant performs REST reads", async () => {
    const mock = createRestMock();
    await assert.rejects(
      executeSystemOwnerAuthority(grantArgs(), {
        env: BASE_ENV,
        fetchImpl: mock.fetchImpl,
        readProjectRef: () => "ebpdlfweiojtqwrragzc",
      }),
      /linked project ref mismatch/i,
    );
    assert.equal(mock.calls.length, 0);
  });
});

describe("system owner REST validation", () => {
  for (const scenario of [
    { name: "missing", users: [], message: /not found/i },
    {
      name: "inactive",
      users: [{ id: 52, email: OWNER_EMAIL, role: "admin", status: "inactive", auth_user_id: "34420fc5-543d-4d69-9bed-0fd9c025f7d1" }],
      message: /active/i,
    },
    {
      name: "unlinked",
      users: [{ id: 52, email: OWNER_EMAIL, role: "admin", status: "active", auth_user_id: null }],
      message: /auth-linked/i,
    },
    {
      name: "non-admin",
      users: [{ id: 52, email: OWNER_EMAIL, role: "member", status: "active", auth_user_id: "34420fc5-543d-4d69-9bed-0fd9c025f7d1" }],
      roles: [{ role: "operations" }],
      message: /admin/i,
    },
  ]) {
    it(`refuses a ${scenario.name} identity without calling the authority RPC`, async () => {
      const mock = createRestMock(scenario);
      await assert.rejects(
        executeSystemOwnerAuthority(grantArgs(), {
          env: BASE_ENV,
          fetchImpl: mock.fetchImpl,
          readProjectRef: () => STAGING_REF,
        }),
        scenario.message,
      );
      assert.equal(
        mock.calls.some(({ url }) => url.pathname.includes("/rpc/")),
        false,
      );
    });
  }

  it("calls only set_system_owner_authority after all three REST inspections validate", async () => {
    const mock = createRestMock();
    const summary = await executeSystemOwnerAuthority(grantArgs(), {
      env: BASE_ENV,
      fetchImpl: mock.fetchImpl,
      readProjectRef: () => STAGING_REF,
    });

    assert.deepEqual(mock.calls.map(({ url }) => url.pathname), [
      "/rest/v1/users",
      "/rest/v1/user_workspace_roles",
      "/rest/v1/system_authority_grants",
      "/rest/v1/rpc/set_system_owner_authority",
    ]);
    const rpcCall = mock.calls.at(-1);
    assert.equal(rpcCall.init.method, "POST");
    assert.deepEqual(JSON.parse(rpcCall.init.body), {
      p_user_id: 52,
      p_active: true,
      p_actor_user_id: null,
      p_reason: "Initial Staging system owner grant",
    });
    assert.deepEqual(summary, {
      projectRef: STAGING_REF,
      applicationUserId: 52,
      active: true,
      authLinked: true,
      adminRole: true,
      authorityState: { authority: "system_owner", active: true, grantId: 9 },
      auditResult: "granted",
    });
  });

  it("fails closed on malformed role inspection and mismatched RPC results", async () => {
    const malformedRoles = createRestMock({
      users: [{ id: 52, email: OWNER_EMAIL, role: "admin", status: "active", auth_user_id: "34420fc5-543d-4d69-9bed-0fd9c025f7d1" }],
      roles: { role: "admin" },
    });
    await assert.rejects(
      executeSystemOwnerAuthority(grantArgs(), {
        env: BASE_ENV,
        fetchImpl: malformedRoles.fetchImpl,
        readProjectRef: () => STAGING_REF,
      }),
      /role inspection/i,
    );
    assert.equal(malformedRoles.calls.some(({ url }) => url.pathname.includes("/rpc/")), false);

    const mismatchedRpc = createRestMock({
      rpc: { outcome: "granted", userId: 99, authority: "system_owner", active: true, grantId: 9 },
    });
    await assert.rejects(
      executeSystemOwnerAuthority(grantArgs(), {
        env: BASE_ENV,
        fetchImpl: mismatchedRpc.fetchImpl,
        readProjectRef: () => STAGING_REF,
      }),
      /RPC result mismatch/i,
    );
  });

  it("keeps inspect read-only while returning current authority state", async () => {
    const mock = createRestMock({
      grants: [{ id: 7, user_id: 52, authority: "system_owner", revoked_at: null }],
    });
    const summary = await executeSystemOwnerAuthority({
      command: "inspect",
      environment: "staging",
      expectedRef: STAGING_REF,
      email: OWNER_EMAIL,
      reason: null,
    }, { env: BASE_ENV, fetchImpl: mock.fetchImpl });

    assert.equal(mock.calls.some(({ init }) => (init.method || "GET") !== "GET"), false);
    assert.equal(summary.authorityState.active, true);
    assert.equal(summary.auditResult, null);
  });
});

describe("sanitized output", () => {
  it("recursively redacts credential-like keys without mutating safe summary fields", () => {
    const source = {
      projectRef: STAGING_REF,
      applicationUserId: 52,
      nested: {
        password: "p",
        accessToken: "t",
        client_secret: "s",
        sessionCookie: "c",
        Authorization: "Bearer credential",
        safe: [{ API_KEY: "k", apiKey: "camel-k" }, { authority: "system_owner" }],
      },
    };
    const sanitized = sanitizeOutput(source);
    assert.equal(sanitized.projectRef, STAGING_REF);
    assert.equal(sanitized.nested.password, "[REDACTED]");
    assert.equal(sanitized.nested.accessToken, "[REDACTED]");
    assert.equal(sanitized.nested.client_secret, "[REDACTED]");
    assert.equal(sanitized.nested.sessionCookie, "[REDACTED]");
    assert.equal(sanitized.nested.Authorization, "[REDACTED]");
    assert.equal(sanitized.nested.safe[0].API_KEY, "[REDACTED]");
    assert.equal(sanitized.nested.safe[0].apiKey, "[REDACTED]");
    assert.equal(sanitized.nested.safe[1].authority, "system_owner");
    const serialized = serializeSanitizedSummary(source);
    assert.doesNotMatch(serialized, /Bearer credential|camel-k|"p"|"t"|"s"|"c"|"k"/);
  });
});
