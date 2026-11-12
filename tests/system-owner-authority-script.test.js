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

const STAGING_REF = "vujcasxqmzltfmstijwu";
const OWNER_EMAIL = "bobmorgann1@gmail.com";
const BASE_ENV = {
  SUPABASE_STAGING_URL: `https://${STAGING_REF}.supabase.co`,
  SUPABASE_STAGING_SECRET_KEY: "sb_secret_test_only",
};

function applicationUser(overrides = {}) {
  return {
    id: 52,
    email: OWNER_EMAIL,
    role: "member",
    status: "active",
    auth_user_id: "34420fc5-543d-4d69-9bed-0fd9c025f7d1",
    ...overrides,
  };
}

function authorityGrant(overrides = {}) {
  return {
    id: 7,
    user_id: 52,
    authority: "system_owner",
    granted_at: "2026-08-29T10:00:00.000Z",
    granted_by_user_id: null,
    grant_reason: "Initial Staging system owner grant",
    revoked_at: null,
    revoked_by_user_id: null,
    revocation_reason: null,
    ...overrides,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createRestMock({
  users = [applicationUser()],
  roles = [{ user_id: 52, role: "admin" }],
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
    assert.throws(() => validateReason({ toString: () => "  padded operational reason  " }), /string/i);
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
    assert.throws(
      () => parseSystemOwnerArgs([
        "inspect",
        "--environment=staging",
        `--expected-ref=${STAGING_REF}`,
      ]),
      /email.*required/i,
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

  it("requires owner email and the exact linked ref before inspect performs REST reads", async () => {
    for (const args of [
      { command: "inspect", environment: "staging", expectedRef: STAGING_REF, reason: null },
      { command: "inspect", environment: "staging", expectedRef: STAGING_REF, email: OWNER_EMAIL, reason: null },
    ]) {
      const mock = createRestMock();
      await assert.rejects(
        executeSystemOwnerAuthority(args, {
          env: BASE_ENV,
          fetchImpl: mock.fetchImpl,
          readProjectRef: () => args.email ? "ebpdlfweiojtqwrragzc" : STAGING_REF,
        }),
        args.email ? /linked project ref mismatch/i : /email.*required/i,
      );
      assert.equal(mock.calls.length, 0);
    }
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
      roles: [{ user_id: 52, role: "operations_manager" }],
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
    const [usersCall, rolesCall, grantsCall, rpcCall] = mock.calls;
    for (const call of mock.calls) {
      assert.equal(call.url.origin, `https://${STAGING_REF}.supabase.co`);
    }
    assert.deepEqual(Object.fromEntries(usersCall.url.searchParams), {
      select: "id,email,role,status,auth_user_id",
      email: `eq.${OWNER_EMAIL}`,
      limit: "2",
    });
    assert.deepEqual(Object.fromEntries(rolesCall.url.searchParams), {
      select: "user_id,role",
      user_id: "eq.52",
      limit: "7",
    });
    assert.deepEqual(Object.fromEntries(grantsCall.url.searchParams), {
      select: "id,user_id,authority,granted_at,granted_by_user_id,grant_reason,revoked_at,revoked_by_user_id,revocation_reason",
      user_id: "eq.52",
      authority: "eq.system_owner",
      order: "granted_at.desc,id.desc",
      limit: "2",
    });
    assert.equal(rpcCall.url.search, "");
    assert.equal(rpcCall.url.searchParams.size, 0);
    for (const call of [usersCall, rolesCall, grantsCall]) {
      assert.equal(call.init.method, "GET");
    }
    for (const call of mock.calls) {
      const headers = new Headers(call.init.headers);
      assert.equal(headers.get("accept"), "application/json");
      assert.equal(headers.get("apikey"), BASE_ENV.SUPABASE_STAGING_SECRET_KEY);
      assert.equal(headers.has("authorization"), false);
    }
    assert.equal(new Headers(rpcCall.init.headers).get("content-type"), "application/json");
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

  it("preserves backend authorization headers for legacy service JWT transport", async () => {
    const mock = createRestMock();
    await executeSystemOwnerAuthority(grantArgs(), {
      env: {
        SUPABASE_STAGING_URL: BASE_ENV.SUPABASE_STAGING_URL,
        SUPABASE_SERVICE_ROLE_KEY: "eyJhbGciOi.test-only.signature",
      },
      fetchImpl: mock.fetchImpl,
      readProjectRef: () => STAGING_REF,
    });
    for (const call of mock.calls) {
      const headers = new Headers(call.init.headers);
      assert.equal(headers.has("apikey"), true);
      assert.equal(headers.has("authorization"), true);
      assert.match(headers.get("authorization"), /^Bearer /);
    }
  });

  it("rejects non-scalar or wrong-type application user fields before role lookup", async () => {
    const malformedUsers = [
      applicationUser({ id: [52] }),
      applicationUser({ id: true }),
      applicationUser({ email: [OWNER_EMAIL] }),
      applicationUser({ role: ["member"] }),
      applicationUser({ status: ["active"] }),
      applicationUser({ auth_user_id: ["34420fc5-543d-4d69-9bed-0fd9c025f7d1"] }),
      applicationUser({ auth_user_id: true }),
    ];
    for (const user of malformedUsers) {
      const mock = createRestMock({ users: [user] });
      await assert.rejects(
        executeSystemOwnerAuthority(grantArgs(), {
          env: BASE_ENV,
          fetchImpl: mock.fetchImpl,
          readProjectRef: () => STAGING_REF,
        }),
        /application identity/i,
      );
      assert.equal(mock.calls.length, 1);
    }
  });

  it("fails closed on malformed role inspection and mismatched RPC results", async () => {
    const malformedRoles = createRestMock({
      users: [{ id: 52, email: OWNER_EMAIL, role: "admin", status: "active", auth_user_id: "34420fc5-543d-4d69-9bed-0fd9c025f7d1" }],
      roles: { user_id: 52, role: "admin" },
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

  it("rejects unbounded, foreign, or unrecognized workspace role rows before RPC", async () => {
    const invalidRoleSets = [
      [{ user_id: 99, role: "admin" }],
      [{ user_id: [52], role: "admin" }],
      [{ user_id: 52, role: ["admin"] }],
      [{ user_id: 52, role: "root" }],
      Array.from({ length: 7 }, (_, index) => ({ user_id: 52, role: index === 0 ? "admin" : "customer" })),
    ];
    for (const roles of invalidRoleSets) {
      const mock = createRestMock({ roles });
      await assert.rejects(
        executeSystemOwnerAuthority(grantArgs(), {
          env: BASE_ENV,
          fetchImpl: mock.fetchImpl,
          readProjectRef: () => STAGING_REF,
        }),
        /role inspection/i,
      );
      assert.equal(mock.calls.some(({ url }) => url.pathname.includes("/rpc/")), false);
    }
  });

  it("rejects malformed authority grant row shapes before RPC or summary", async () => {
    const invalidGrantSets = [
      [authorityGrant({ id: 0 })],
      [authorityGrant({ id: [7] })],
      [authorityGrant({ user_id: 99 })],
      [authorityGrant({ user_id: [52] })],
      [authorityGrant({ authority: "root" })],
      [authorityGrant({ authority: ["system_owner"] })],
      [authorityGrant({ granted_at: ["2026-08-29T10:00:00.000Z"] })],
      [authorityGrant({ granted_by_user_id: true })],
      [authorityGrant({ grant_reason: {} })],
      [authorityGrant({ revoked_at: null, revocation_reason: "unexpected revocation" })],
      [authorityGrant({
        revoked_at: ["2026-08-29T11:00:00.000Z"],
        revocation_reason: "Staging immediate revocation verification",
      })],
      [authorityGrant({ revoked_at: "2026-08-29T11:00:00.000Z", revocation_reason: null })],
      [authorityGrant({
        revoked_at: "2026-08-29T11:00:00.000Z",
        revoked_by_user_id: true,
        revocation_reason: "Staging immediate revocation verification",
      })],
      [authorityGrant({
        revoked_at: "2026-08-29T11:00:00.000Z",
        revocation_reason: {},
      })],
      [authorityGrant(), authorityGrant({ id: 8 }), authorityGrant({ id: 9 })],
    ];
    for (const grants of invalidGrantSets) {
      const mock = createRestMock({ grants });
      await assert.rejects(
        executeSystemOwnerAuthority(grantArgs(), {
          env: BASE_ENV,
          fetchImpl: mock.fetchImpl,
          readProjectRef: () => STAGING_REF,
        }),
        /grant inspection/i,
      );
      assert.equal(mock.calls.some(({ url }) => url.pathname.includes("/rpc/")), false);
    }
  });

  it("rejects non-scalar or wrong-type RPC fields", async () => {
    const malformedRpcResults = [
      { outcome: "granted", userId: [52], authority: "system_owner", active: true, grantId: 9 },
      { outcome: ["granted"], userId: 52, authority: "system_owner", active: true, grantId: 9 },
      { outcome: "granted", userId: 52, authority: ["system_owner"], active: true, grantId: 9 },
      { outcome: "granted", userId: 52, authority: "system_owner", active: 1, grantId: 9 },
      { outcome: "granted", userId: 52, authority: "system_owner", active: true, grantId: true },
    ];
    for (const rpc of malformedRpcResults) {
      const mock = createRestMock({ rpc });
      await assert.rejects(
        executeSystemOwnerAuthority(grantArgs(), {
          env: BASE_ENV,
          fetchImpl: mock.fetchImpl,
          readProjectRef: () => STAGING_REF,
        }),
        /RPC result mismatch/i,
      );
    }
  });

  it("fails closed on non-2xx and invalid JSON REST responses", async () => {
    for (const response of [
      new Response(JSON.stringify({ message: "denied" }), { status: 403 }),
      new Response("{", { status: 200, headers: { "content-type": "application/json" } }),
    ]) {
      const calls = [];
      await assert.rejects(
        executeSystemOwnerAuthority(grantArgs(), {
          env: BASE_ENV,
          readProjectRef: () => STAGING_REF,
          fetchImpl: async (input, init) => {
            calls.push({ input, init });
            return response.clone();
          },
        }),
        /REST request failed|invalid JSON/i,
      );
      assert.equal(calls.length, 1);
    }
  });

  it("revoke sends the false authority transition and validates the revoked result", async () => {
    const mock = createRestMock({
      grants: [authorityGrant()],
      rpc: { outcome: "revoked", userId: 52, authority: "system_owner", active: false, grantId: 7 },
    });
    const summary = await executeSystemOwnerAuthority(grantArgs({
      command: "revoke",
      reason: "Staging immediate revocation verification",
    }), {
      env: BASE_ENV,
      fetchImpl: mock.fetchImpl,
      readProjectRef: () => STAGING_REF,
    });
    assert.deepEqual(JSON.parse(mock.calls.at(-1).init.body), {
      p_user_id: 52,
      p_active: false,
      p_actor_user_id: null,
      p_reason: "Staging immediate revocation verification",
    });
    assert.equal(summary.authorityState.active, false);
    assert.equal(summary.auditResult, "revoked");
  });

  it("keeps inspect read-only while returning current authority state", async () => {
    const mock = createRestMock({
      grants: [authorityGrant()],
    });
    const summary = await executeSystemOwnerAuthority({
      command: "inspect",
      environment: "staging",
      expectedRef: STAGING_REF,
      email: OWNER_EMAIL,
      reason: null,
    }, { env: BASE_ENV, fetchImpl: mock.fetchImpl, readProjectRef: () => STAGING_REF });

    assert.equal(mock.calls.some(({ init }) => (init.method || "GET") !== "GET"), false);
    assert.equal(summary.authorityState.active, true);
    assert.equal(summary.auditResult, null);
  });

  it("accepts stored grant and revocation reasons with surrounding whitespace when their trimmed length is valid", async () => {
    const inspectSummary = await executeSystemOwnerAuthority({
      command: "inspect",
      environment: "staging",
      expectedRef: STAGING_REF,
      email: OWNER_EMAIL,
      reason: null,
    }, {
      env: BASE_ENV,
      readProjectRef: () => STAGING_REF,
      fetchImpl: createRestMock({
        grants: [
          authorityGrant({
            grant_reason: "  Initial Staging system owner grant  ",
          }),
        ],
      }).fetchImpl,
    });
    assert.equal(inspectSummary.authorityState.active, true);

    const revokeSummary = await executeSystemOwnerAuthority(grantArgs({
      command: "revoke",
      reason: "Staging immediate revocation verification",
    }), {
      env: BASE_ENV,
      readProjectRef: () => STAGING_REF,
      fetchImpl: createRestMock({
        grants: [
          authorityGrant({
            revoked_at: "2026-08-29T11:00:00.000Z",
            revoked_by_user_id: 52,
            revocation_reason: "  Staging immediate revocation verification  ",
          }),
        ],
        rpc: { outcome: "revoked", userId: 52, authority: "system_owner", active: false, grantId: 7 },
      }).fetchImpl,
    });
    assert.equal(revokeSummary.authorityState.active, false);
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
