import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { createKumeeltechAppStatusService } from "../src/services/kumeeltechAppStatusService.js";
import { isTrustedApiRequest } from "../src/modules/securityGateway.js";
import { matchRoute } from "../src/routeMatcher.js";

const INSTALLATION = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const control = (overrides = {}) => ({ enabled: true, message: "disabled by admin", minVersionCode: 0, weeklyCheckIntervalDays: 7, ...overrides });

function harness({ ctrl = control(), allowed = true, user = null, appEnabled = true, failControl = false, failDevice = false } = {}) {
  const writes = [];
  const service = createKumeeltechAppStatusService({
    json: (data, status) => ({ data, status }),
    readJson: async (request) => request.json(),
    readActiveUser: async (request) => (request.headers.get("Authorization") === "Bearer valid" ? user : null),
    isApplicationEnabled: () => appEnabled,
    readControl: async () => { if (failControl) throw new Error("db down"); return ctrl; },
    upsertDevice: async (device) => { if (failDevice) throw new Error("db down"); writes.push(device); return { ...device, allowed }; },
    defaultDisabledMessage: "default",
    now: () => new Date("2026-11-09T08:00:00.000Z"),
  });
  const post = (body, headers = {}) => service.post(new Request("https://api.example.test/api/kumeeltech/app-status", {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
  }), {});
  return { post, writes };
}
const identity = (overrides = {}) => ({ installationId: INSTALLATION, packageName: "com.example.kumeeltech.staging", appVersionCode: 3, appVersionName: "1.0", model: "test", androidSdk: 34, ...overrides });

describe("KumeelTech app status (POST)", () => {
  it("allows a known installation and states how long the allow lasts", async () => {
    const h = harness();
    const r = await h.post(identity());
    assert.equal(r.status, 200);
    assert.deepEqual({ decision: r.data.decision, reason: r.data.reason, allowForSeconds: r.data.allowForSeconds, recheckAfterSeconds: r.data.recheckAfterSeconds },
      { decision: "allowed", reason: null, allowForSeconds: 7 * 86400, recheckAfterSeconds: 900 });
    assert.equal(r.data.boundToAccount, false);
    assert.equal(h.writes[0].deviceId, INSTALLATION);
  });

  it("blocks with a reason: device, app, version", async () => {
    assert.equal((await harness({ allowed: false }).post(identity())).data.reason, "device_blocked");
    assert.equal((await harness({ ctrl: control({ enabled: false }) }).post(identity())).data.reason, "app_disabled");
    assert.equal((await harness({ appEnabled: false }).post(identity())).data.reason, "app_disabled");
    const old = await harness({ ctrl: control({ minVersionCode: 5 }) }).post(identity({ appVersionCode: 4 }));
    assert.deepEqual([old.data.decision, old.data.reason], ["blocked", "update_required"]);
    const current = await harness({ ctrl: control({ minVersionCode: 5 }) }).post(identity({ appVersionCode: 5 }));
    assert.equal(current.data.decision, "allowed");
  });

  it("fails closed when the decision cannot be read or recorded", async () => {
    for (const options of [{ failControl: true }, { failDevice: true }]) {
      const r = await harness(options).post(identity());
      assert.equal(r.status, 503);
      assert.equal(r.data.decision, "unknown");
      assert.equal(r.data.retryable, true);
    }
  });

  it("refuses an identity that is not a v4 installation id of a KumeelTech package", async () => {
    const h = harness();
    for (const bad of [{ installationId: "" }, { installationId: "device-1" }, { installationId: "6f1c2a3b-4d5e-1f60-8a7b-9c0d1e2f3a4b" }, { packageName: "com.other.app" }]) {
      const r = await h.post(identity(bad));
      assert.equal(r.status, 400);
      assert.equal(r.data.code, "INVALID_INSTALLATION");
    }
    assert.equal(h.writes.length, 0);
  });

  it("accepts the renamed app.trkeebpro.technician packages and the pre-rename names", async () => {
    for (const packageName of ["app.trkeebpro.technician", "app.trkeebpro.technician.staging", "com.example.kumeeltech", "com.example.kumeeltech.staging"]) {
      const h = harness();
      const r = await h.post(identity({ packageName }));
      assert.equal(r.status, 200, packageName);
      assert.equal(h.writes[0].packageName, packageName);
    }
    assert.equal((await harness().post(identity({ packageName: "app.trkeebpro.technician.evil" }))).status, 400);
  });

  it("binds only the account of a session the server accepts, never one named in the body", async () => {
    const h = harness({ user: { sub: "76" } });
    await h.post(identity({ lastUserId: 1, userId: 1 }));
    assert.equal(h.writes[0].lastUserId, undefined);
    await h.post(identity(), { Authorization: "Bearer stale" });
    assert.equal(h.writes[1].lastUserId, undefined);
    const bound = await h.post(identity({ lastUserId: 1 }), { Authorization: "Bearer valid" });
    assert.equal(h.writes[2].lastUserId, 76);
    assert.equal(bound.data.boundToAccount, true);
  });
});

describe("app status gateway and route", () => {
  const env = { ENVIRONMENT: "production", INTERNAL_PROXY_SECRET: "proxy-secret", TECHNICIAN_APP_API_KEY: "app-secret" };
  it("accepts the POST check without any shared secret", () => {
    assert.equal(isTrustedApiRequest(new Request("https://api.example.test/api/kumeeltech/app-status", { method: "POST" }), env), true);
  });
  it("keeps the legacy GET behind its token", () => {
    assert.equal(isTrustedApiRequest(new Request("https://api.example.test/api/kumeeltech/app-status"), env), false);
  });
  it("routes POST to the new handler and GET to the legacy one", () => {
    assert.equal(matchRoute("/api/kumeeltech/app-status", "POST").id, "kumeeltechAppStatusPost");
    assert.equal(matchRoute("/api/kumeeltech/app-status", "GET").id, "kumeeltechAppStatus");
  });
  it("binding migration only adds nullable columns tied to users", () => {
    const sql = fs.readFileSync(new URL("../../supabase/migrations/20261109090000_kumeeltech_device_account_binding.sql", import.meta.url), "utf8");
    assert.match(sql, /add column if not exists last_user_id bigint references public\.users\(id\) on delete set null/);
    assert.match(sql, /add column if not exists last_bound_at timestamptz/);
    assert.doesNotMatch(sql, /\bdrop\b|\bdelete\s+from\b|\bupdate\s+public\b|bigint not null|set not null/i);
  });
});
