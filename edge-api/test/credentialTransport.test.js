import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isAdminRequestAuthorized,
  readAdminToken,
  readAppPassword,
  timingSafeEqual,
} from "../src/services/credentialTransport.js";

function collectingLogger(entries) {
  return { warn: (value) => entries.push(value) };
}

describe("credential transport", () => {
  it("prefers authorization headers over legacy query credentials", () => {
    const entries = [];
    const request = new Request("https://api.example.test/admin/api/state?token=query-secret", {
      headers: { authorization: "Bearer header-secret" },
    });

    assert.deepEqual(readAdminToken(request, { OBSERVABILITY_HTTP_LOGS: "true" }, collectingLogger(entries)), {
      value: "header-secret",
      transport: "authorization",
    });
    assert.deepEqual(entries, []);
  });

  it("keeps query compatibility while emitting metadata without the secret", () => {
    const entries = [];
    const secret = "legacy-secret-must-not-be-logged";
    const request = new Request(`https://api.example.test/app-status?password=${secret}`, {
      headers: { "X-Request-ID": "desktop-check:1" },
    });

    assert.deepEqual(readAppPassword(request, { OBSERVABILITY_HTTP_LOGS: "true" }, collectingLogger(entries)), {
      value: secret,
      transport: "query",
    });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].includes(secret), false);
    assert.deepEqual(
      (({ event, credential, path, requestId }) => ({ event, credential, path, requestId }))(JSON.parse(entries[0])),
      {
        event: "legacy_query_credential_transport",
        credential: "app_password",
        path: "/app-status",
        requestId: "desktop-check:1",
      }
    );
  });

  it("uses the app password header without deprecation telemetry", () => {
    const entries = [];
    const request = new Request("https://api.example.test/app-status?password=legacy", {
      headers: { "X-App-Password": "current" },
    });

    assert.deepEqual(readAppPassword(request, { OBSERVABILITY_HTTP_LOGS: "true" }, collectingLogger(entries)), {
      value: "current",
      transport: "header",
    });
    assert.deepEqual(entries, []);
  });

  it("compares configured admin tokens without direct string equality", async () => {
    assert.equal(await timingSafeEqual("same-token", "same-token"), true);
    assert.equal(await timingSafeEqual("same-token", "different-token"), false);

    const authorized = new Request("https://api.example.test/admin/api/apps", {
      headers: { "X-Admin-Token": "configured-token" },
    });
    const rejected = new Request("https://api.example.test/admin/api/apps?token=configured-token", {
      headers: { authorization: "Bearer wrong-header-token" },
    });
    const env = { ADMIN_TOKEN: "configured-token" };

    assert.equal(await isAdminRequestAuthorized(authorized, env), true);
    assert.equal(await isAdminRequestAuthorized(rejected, env), false);
  });
});
