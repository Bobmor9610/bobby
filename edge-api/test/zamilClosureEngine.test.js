import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  countZamilStatusHistory,
  decideZamilClosureRequest,
  decideZamilClosureVerify,
  readZamilLiveStatus,
} from "../src/services/zamilClosureEngine.js";
import { createServiceOrdersService } from "../src/services/ordersService.js";

const TODAY = "2026-10-02";
const FIXED_NOW = () => new Date(`${TODAY}T09:00:00.000Z`);

function harness({ order: orderOverrides = {}, liveStatus = "", verifyError = null, claimLost = false } = {}) {
  const order = {
    id: 12,
    status: "in_transit",
    technician_user_id: 42,
    external_work_order_id: "80766326945",
    closure_policy: "provider_otp",
    zamil_closure_status: "idle",
    scheduled_date: TODAY,
    audit_log_json: "[]",
    ...orderOverrides,
  };
  const posts = [];
  const writes = [];
  let status = liveStatus;
  let reads = 0;
  const service = createServiceOrdersService({
    requireRoles: async () => ({ role: "technician", sub: "42" }),
    readJson: async () => ({ otpCode: "123456" }),
    readInternalAreaClusters: async () => [],
    parseJsonArray: (value) => (Array.isArray(value) ? value : JSON.parse(value || "[]")),
    normalizeAuditLogEntries: (entries) => entries.filter(Boolean),
    json: (data, code) => ({ data, status: code }),
    now: FIXED_NOW,
    requestProvider: async (_env, path, options) => {
      if (options.method === "GET") {
        return { body: { workOrder: { selectedInstallationDate: TODAY, ...(status ? { status } : {}) } } };
      }
      posts.push({ path, body: options.body });
      if (path.endsWith("/verify-installation-otp") && verifyError) {
        status = verifyError.completeAnyway ? "completed" : status;
        throw verifyError;
      }
      if (path.endsWith("/change-status")) status = "installed";
      return {};
    },
    getDatabase: () => ({
      serviceOrders: {
        // Odd reads load the order; the closing re-read maps it, which these tests skip.
        getById: async () => (++reads % 2 === 1 ? order : null),
        updateById: async (_id, values, options = {}) => {
          if (options.closureClaim && claimLost) return null;
          writes.push({ values, options });
          Object.assign(order, values);
          return order;
        },
      },
    }),
  });
  const request = () => new Request("https://api.example.test/orders/12", { method: "POST", body: "{}" });
  return { service, order, posts, writes, request };
}

describe("zamil closure engine decisions", () => {
  it("classifies live Zamil statuses", () => {
    assert.equal(readZamilLiveStatus(null).phase, "unknown");
    assert.equal(readZamilLiveStatus({ status: "Installed" }).phase, "installed");
    assert.equal(readZamilLiveStatus({ status: "completed" }).phase, "completed");
    assert.equal(readZamilLiveStatus({ status: "Cancelled" }).phase, "canceled");
    assert.equal(readZamilLiveStatus({ status: "scheduled" }).phase, "open");
  });

  it("never re-sends installed when Zamil is already installed", () => {
    const live = readZamilLiveStatus({ status: "installed" });
    assert.equal(decideZamilClosureRequest({ localClosureStatus: "idle", live }).action, "mark_requested");
    assert.equal(decideZamilClosureRequest({ localClosureStatus: "requested", live }).action, "already_requested");
    assert.equal(decideZamilClosureRequest({ localClosureStatus: "closed", live }).action, "already_closed");
  });

  it("keeps a local request when Zamil cannot be read", () => {
    assert.equal(decideZamilClosureRequest({ localClosureStatus: "requested" }).action, "already_requested");
    assert.equal(decideZamilClosureRequest({ localClosureStatus: "idle" }).action, "send_installed");
  });

  it("reconciles instead of verifying again when Zamil already completed", () => {
    assert.equal(decideZamilClosureVerify({ live: readZamilLiveStatus({ status: "completed" }) }).action, "reconcile_closed");
    assert.equal(decideZamilClosureVerify({ live: readZamilLiveStatus({ status: "scheduled" }) }).action, "reset_request");
    assert.equal(decideZamilClosureVerify({}).action, "send_otp");
  });

  it("counts duplicate statuses in the Zamil history", () => {
    const record = { statuses: [{ status: "scheduled" }, { status: "installed" }, { statusText: "Installed" }] };
    assert.equal(countZamilStatusHistory(record, "installed"), 2);
  });
});

describe("zamil closure request idempotency", () => {
  it("sends installed once and skips it on a retry after Zamil accepted it", async () => {
    const h = harness();
    assert.equal((await h.service.requestServiceOrderClosure(h.request(), "12", {})).status, 200);
    h.order.zamil_closure_status = "idle";
    assert.equal((await h.service.requestServiceOrderClosure(h.request(), "12", {})).status, 200);
    assert.equal(h.posts.filter((post) => post.path.endsWith("/change-status")).length, 1);
    assert.equal(h.order.zamil_closure_status, "requested");
  });

  it("rejects a concurrent request that lost the closure claim without calling Zamil", async () => {
    const h = harness({ claimLost: true });
    const response = await h.service.requestServiceOrderClosure(h.request(), "12", {});
    assert.equal(response.status, 409);
    assert.equal(response.data.code, "ZAMIL_CLOSURE_IN_PROGRESS");
    assert.equal(h.posts.length, 0);
  });

  it("closes locally without a provider write when Zamil already completed", async () => {
    const h = harness({ liveStatus: "completed" });
    const response = await h.service.requestServiceOrderClosure(h.request(), "12", {});
    assert.equal(response.status, 200);
    assert.equal(h.posts.length, 0);
    assert.equal(h.order.zamil_closure_status, "closed");
  });

  it("finalizes when the OTP response is lost but Zamil completed the order", async () => {
    const lost = Object.assign(new Error("network"), { retryable: true, completeAnyway: true });
    const h = harness({ order: { zamil_closure_status: "requested" }, liveStatus: "installed", verifyError: lost });
    const response = await h.service.submitServiceOrderClosureOtp(h.request(), "12", {});
    assert.equal(response.status, 200);
    assert.equal(h.order.zamil_closure_status, "closed");
    assert.equal(h.posts.filter((post) => post.path.endsWith("/verify-installation-otp")).length, 1);
  });

  it("does not re-verify an OTP for an order Zamil already completed", async () => {
    const h = harness({ order: { zamil_closure_status: "requested" }, liveStatus: "completed" });
    const response = await h.service.submitServiceOrderClosureOtp(h.request(), "12", {});
    assert.equal(response.status, 200);
    assert.equal(h.posts.length, 0);
    assert.equal(h.order.status, "completed");
  });
});

describe("zamil installed status mapping", () => {
  it("treats Zamil installed as awaiting OTP, never as completed", async () => {
    const { isZamilAwaitingOtpStatus } = await import("../src/services/zamilClosureEngine.js");
    assert.equal(isZamilAwaitingOtpStatus("Installed"), true);
    assert.equal(isZamilAwaitingOtpStatus("completed"), false);
  });

  it("does not append a second request entry when the technician taps again", async () => {
    const h = harness({ order: { zamil_closure_status: "requested" }, liveStatus: "installed" });
    const response = await h.service.requestServiceOrderClosure(h.request(), "12", {});
    assert.equal(response.status, 200);
    assert.equal(response.data.alreadyRequested, true);
    assert.equal(h.posts.length, 0);
    assert.equal(h.writes.length, 0);
  });
});

describe("zamil closure reconciliation", () => {
  it("aligns local state with the live Zamil status", async () => {
    const { decideZamilClosureReconcile } = await import("../src/services/zamilClosureEngine.js");
    const live = (status) => readZamilLiveStatus(status ? { status } : null);
    assert.equal(decideZamilClosureReconcile({ live: live("") }).action, "unavailable");
    assert.equal(decideZamilClosureReconcile({ localStatus: "in_transit", localClosureStatus: "requested", live: live("completed") }).action, "close");
    assert.equal(decideZamilClosureReconcile({ localStatus: "completed", localClosureStatus: "closed", live: live("completed") }).action, "in_sync");
    assert.equal(decideZamilClosureReconcile({ localStatus: "completed", localClosureStatus: "requested", live: live("installed") }).action, "reopen_awaiting_otp");
    assert.equal(decideZamilClosureReconcile({ localStatus: "in_transit", localClosureStatus: "requested", live: live("installed") }).action, "in_sync");
    assert.equal(decideZamilClosureReconcile({ localStatus: "in_transit", localClosureStatus: "requested", live: live("scheduled") }).action, "reset_request");
    assert.equal(decideZamilClosureReconcile({ localStatus: "in_transit", localClosureStatus: "requested", live: live("cancelled") }).action, "report_canceled");
  });

  it("reopens an order the old sync marked completed while Zamil still waits for the OTP", async () => {
    const h = harness({ order: { status: "completed", zamil_closure_status: "requested", completed_at: "2026-10-01T10:00:00Z" }, liveStatus: "installed" });
    const response = await h.service.reconcileServiceOrderClosure(h.request(), "12", {});
    assert.equal(response.status, 200);
    assert.equal(response.data.outcome, "reopen_awaiting_otp");
    assert.equal(h.order.status, "in_transit");
    assert.equal(h.order.completed_at, null);
    assert.equal(h.order.zamil_closure_status, "requested");
    assert.equal(h.posts.length, 0);
  });

  it("does not write anything when the order already matches Zamil", async () => {
    const h = harness({ order: { zamil_closure_status: "requested" }, liveStatus: "installed" });
    const response = await h.service.reconcileServiceOrderClosure(h.request(), "12", {});
    assert.equal(response.data.outcome, "in_sync");
    assert.equal(h.writes.length, 0);
  });
});
