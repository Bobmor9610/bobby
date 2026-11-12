import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createOrderSiteIssuesService, normalizeReportBody, SITE_ISSUE_CATEGORIES } from "../src/services/orderSiteIssuesService.js";
import { matchRoute } from "../src/routeMatcher.js";

const KEY = "0b7c3a1e-5d2f-4c6a-9e1b-2f3a4b5c6d7e";

function harness({ role = "technician", store = {} } = {}) {
  const calls = { report: [], resolve: [], notify: [] };
  const service = createOrderSiteIssuesService({
    json: (body, status) => ({ body, status }),
    requireRoles: async (_request, _env, roles) => (roles.includes(role) ? { sub: "41", role } : null),
    getDatabase: () => ({
      siteIssues: {
        report: async (input) => { calls.report.push(input); return store.report ? store.report(input) : { id: 9, category: input.category, note: input.note, status: "open", replayed: false }; },
        resolve: async (input) => { calls.resolve.push(input); return store.resolve ? store.resolve(input) : { id: input.issueId, status: "resolved" }; },
        readForOrder: async () => [{ id: 9 }],
        readOpen: async ({ limit }) => [{ id: 9, limit }],
      },
    }),
    notifyUsersByRoles: async (...args) => { calls.notify.push(args); },
  });
  return { service, calls };
}

const post = (url, body, headers = {}) => new Request(url, {
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

// Owner decision 2026-11-12: technicians report site problems; they never reschedule.
describe("order site issues service", () => {
  it("accepts only the eight agreed categories and requires a note for other", () => {
    assert.deepEqual(SITE_ISSUE_CATEGORIES, ["customer_unreachable", "site_not_ready", "access_refused", "missing_parts", "customer_refused", "wrong_address", "safety_hazard", "other"]);
    assert.deepEqual(normalizeReportBody({ category: "site_not_ready", note: "  Wall not finished " }), { category: "site_not_ready", note: "Wall not finished" });
    assert.throws(() => normalizeReportBody({ category: "reschedule" }), /SITE_ISSUE_CATEGORY_INVALID/);
    assert.throws(() => normalizeReportBody({ category: "other", note: " " }), /SITE_ISSUE_NOTE_REQUIRED/);
    assert.throws(() => normalizeReportBody({ category: "site_not_ready", note: "x".repeat(1001) }), /SITE_ISSUE_NOTE_TOO_LONG/);
    assert.throws(() => normalizeReportBody({ category: "site_not_ready", status: "suspended" }), /SITE_ISSUE_CATEGORY_INVALID/);
  });

  it("lets a technician report with an idempotency key and notifies operations and customer service once", async () => {
    const { service, calls } = harness();
    const response = await service.report(post("https://api.test/api/technician/orders/77/site-issues", { category: "customer_unreachable", note: "No answer" }, { "Idempotency-Key": KEY }), { id: "77" }, {});
    assert.equal(response.status, 201);
    assert.deepEqual(calls.report[0], { orderId: 77, actorUserId: 41, category: "customer_unreachable", note: "No answer", idempotencyKey: KEY, workerRequestId: "" });
    assert.equal(calls.notify.length, 1);
    assert.deepEqual(calls.notify[0][1], ["admin", "operations_manager", "customer_service"]);
    assert.equal(calls.notify[0][4], 77);
  });

  it("does not notify again for a replayed report", async () => {
    const { service, calls } = harness({ store: { report: (input) => ({ id: 9, category: input.category, note: "", replayed: true }) } });
    const response = await service.report(post("https://api.test/x", { category: "site_not_ready" }, { "Idempotency-Key": KEY }), { id: "77" }, {});
    assert.equal(response.status, 200);
    assert.equal(calls.notify.length, 0);
  });

  it("refuses non-technicians, a missing key and a malformed order id before the database", async () => {
    for (const role of ["operations_manager", "customer_service", "admin", "customer"]) {
      const { service, calls } = harness({ role });
      const response = await service.report(post("https://api.test/x", { category: "site_not_ready" }, { "Idempotency-Key": KEY }), { id: "77" }, {});
      assert.equal(response.status, 403, role);
      assert.equal(calls.report.length, 0);
    }
    const { service, calls } = harness();
    assert.equal((await service.report(post("https://api.test/x", { category: "site_not_ready" }), { id: "77" }, {})).body.code, "SITE_ISSUE_IDEMPOTENCY_INVALID");
    assert.equal((await service.report(post("https://api.test/x", { category: "site_not_ready" }, { "Idempotency-Key": KEY }), { id: "0" }, {})).status, 404);
    assert.equal(calls.report.length, 0);
  });

  it("maps database refusals to stable statuses and hides unknown failures", async () => {
    for (const [code, status] of [["SITE_ISSUE_ORDER_CLOSED", 409], ["SITE_ISSUE_ORDER_NOT_FOUND", 404], ["SITE_ISSUE_IDEMPOTENCY_KEY_REUSED", 409], ["SITE_ISSUE_ACTOR_INVALID", 403]]) {
      const { service } = harness({ store: { report: () => { throw new Error(`Supabase rpc failed: ${code}`); } } });
      const response = await service.report(post("https://api.test/x", { category: "site_not_ready" }, { "Idempotency-Key": KEY }), { id: "77" }, {});
      assert.deepEqual([response.status, response.body.code], [status, code]);
    }
    const { service } = harness({ store: { report: () => { throw new Error("connection reset with secret details"); } } });
    const response = await service.report(post("https://api.test/x", { category: "site_not_ready" }, { "Idempotency-Key": KEY }), { id: "77" }, {});
    assert.deepEqual([response.status, response.body.code], [503, "SITE_ISSUES_UNAVAILABLE"]);
  });

  it("lets operations, admin and customer service resolve with a note, passing their role; never technicians", async () => {
    for (const role of ["operations_manager", "admin", "customer_service"]) {
      const { service, calls } = harness({ role });
      const response = await service.resolve(post("https://api.test/x", { resolutionNote: "Called the customer" }), { id: "9" }, {});
      assert.equal(response.status, 200, role);
      assert.equal(calls.resolve[0].actorRole, role);
      assert.equal(calls.resolve[0].issueId, 9);
    }
    const technician = harness({ role: "technician" });
    assert.equal((await technician.service.resolve(post("https://api.test/x", { resolutionNote: "x" }), { id: "9" }, {})).status, 403);
    const ops = harness({ role: "operations_manager" });
    assert.equal((await ops.service.resolve(post("https://api.test/x", { resolutionNote: "  " }), { id: "9" }, {})).body.code, "SITE_ISSUE_NOTE_REQUIRED");
    assert.equal(ops.calls.resolve.length, 0);
  });

  it("lists issues for an order and the bounded open queue for managers only", async () => {
    const { service } = harness({ role: "customer_service" });
    assert.equal((await service.listForOrder(new Request("https://api.test/x"), { id: "77" }, {})).body.issues.length, 1);
    assert.equal((await service.listOpen(new Request("https://api.test/api/operations/site-issues?limit=500"), {}, {})).body.issues[0].limit, 200);
    assert.equal((await service.listOpen(new Request("https://api.test/api/operations/site-issues?limit=abc"), {}, {})).status, 400);
    assert.equal((await harness({ role: "technician" }).service.listOpen(new Request("https://api.test/x"), {}, {})).status, 403);
  });

  it("routes the four endpoints", () => {
    assert.deepEqual(matchRoute("/api/technician/orders/77/site-issues", "POST"), { id: "technicianSiteIssueReport", params: { id: "77" } });
    assert.deepEqual(matchRoute("/api/technician/orders/ORD-77/site-issues", "POST"), { id: "technicianSiteIssueReport", params: { id: "ORD-77" } });
    assert.deepEqual(matchRoute("/api/operations/orders/77/site-issues", "GET"), { id: "orderSiteIssuesList", params: { id: "77" } });
    assert.deepEqual(matchRoute("/api/operations/site-issues", "GET"), { id: "openSiteIssuesList", params: {} });
    assert.deepEqual(matchRoute("/api/operations/site-issues/9/resolve", "POST"), { id: "siteIssueResolve", params: { id: "9" } });
  });
});
