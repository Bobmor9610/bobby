import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDailyOperationsReport,
  createDailyOperationsReportEndpointService,
  dailyReportToSnapshotStorage,
  fingerprintDailyReport,
} from "../src/services/dailyOperationsReportService.js";
import { OPERATIONAL_DATE, performanceOrders } from "./fixtures/dailyPerformanceReportFixtures.js";

const openOrder = (id, extra = {}) => ({ id: `ORD-${id}`, numericId: id, status: "pending", technicianId: "T-1", technicianName: "Ali", taskDate: "2026-08-10", acCount: 1, ...extra });

describe("daily operations report", () => {
  it("reports all 41 open blockers and paginates them 40 then 1", () => {
    const orders = [openOrder(1, { status: "completed", externalStatus: "Completed" }), openOrder(2, { status: "completed", externalStatus: "Completed" }), ...Array.from({ length: 41 }, (_, index) => openOrder(index + 3))];
    const first = buildDailyOperationsReport({ operationalDate: "2026-08-10", orders, limit: 40 });
    const second = buildDailyOperationsReport({ operationalDate: "2026-08-10", orders, limit: 40, cursor: first.issues.nextCursor });
    assert.deepEqual({ total: first.summary.total, completed: first.summary.completed, open: first.summary.open }, { total: 43, completed: 2, open: 41 });
    assert.equal(first.issues.total, 41);
    assert.equal(first.issues.items.length, 40);
    assert.equal(first.issues.hasMore, true);
    assert.equal(second.issues.items.length, 1);
    assert.equal(second.issues.hasMore, false);
  });

  it("keeps monitoring focused on actual risk while end-of-day includes every open order", () => {
    const orders = [openOrder(1), openOrder(2, { technicianId: "", technicianName: "" }), openOrder(3, { exceedSLA: "Yes" })];
    const monitoring = buildDailyOperationsReport({ operationalDate: "2026-08-10", orders, mode: "monitoring" });
    const endOfDay = buildDailyOperationsReport({ operationalDate: "2026-08-10", orders, mode: "end_of_day" });
    assert.equal(monitoring.issues.total, 2);
    assert.equal(endOfDay.issues.total, 3);
    assert.equal(monitoring.issues.items.some((item) => item.id === "ORD-1"), false);
  });

  it("stores the complete issue set without the former 100-row cap", () => {
    const orders = Array.from({ length: 125 }, (_, index) => openOrder(index + 1));
    const report = buildDailyOperationsReport({ operationalDate: "2026-08-10", orders, includeOrders: true, limit: 40 });
    const snapshot = dailyReportToSnapshotStorage({ report, title: "Report", user: { id: "1", role: "admin" } });
    assert.equal(JSON.parse(snapshot.attentionOrdersJson).length, 125);
    assert.equal(JSON.parse(snapshot.ordersJson).length, 125);
  });

  it("rejects malformed and stale cursors instead of duplicating page one", () => {
    const args = { operationalDate: "2026-08-10", orders: [openOrder(1)] };
    assert.throws(() => buildDailyOperationsReport({ ...args, cursor: "not-a-cursor" }), (error) => error?.status === 400);
    const stale = btoa(encodeURIComponent(JSON.stringify([1, "missing-order"])));
    assert.throws(() => buildDailyOperationsReport({ ...args, cursor: stale }), (error) => error?.status === 409 && error?.code === "DAILY_REPORT_CURSOR_STALE");
  });

  it("keeps canceled and customer-deferred commitments as non-completed evidence", () => {
    const commitments = performanceOrders.filter((order) => order.expectedCohort === "today_commitment");
    const report = buildDailyOperationsReport({ operationalDate: OPERATIONAL_DATE, orders: commitments, includeOrders: true });
    assert.equal(report.summary.total, 5);
    assert.equal(report.summary.completed, 1);
    assert.equal(report.summary.canceled, 1);
    assert.equal(report.summary.completionRate, 20);
    assert.equal(report.orders.some((order) => order.id === "ORD-2"), true);
    assert.equal(report.orders.some((order) => order.id === "ORD-3"), true);
  });

  it("fingerprints only authoritative report facts", async () => {
    const base = { operationalDate: OPERATIONAL_DATE, summary: { total: 2 }, workload: { total: 2 }, managerPerformance: [], policy: { version: 1 }, dataQuality: { totalOrders: 2 } };
    assert.equal(await fingerprintDailyReport({ ...base, generatedAt: "first", issues: { items: [1] } }), await fingerprintDailyReport({ ...base, generatedAt: "second", issues: { items: [2] } }));
    assert.notEqual(await fingerprintDailyReport(base), await fingerprintDailyReport({ ...base, workload: { total: 3 } }));
  });
});

describe("daily operations report endpoint", () => {
  const json = (data, status) => ({ data, status });
  const createEndpoint = (overrides = {}) => createDailyOperationsReportEndpointService({
    json,
    requireRoles: overrides.requireRoles || (async () => ({ id: 1, role: "operations_manager" })),
    readActiveUser: overrides.readActiveUser || (async () => null),
    readOrdersForDate: overrides.readOrdersForDate || (async () => [openOrder(1)]),
    readPerformanceInput: overrides.readPerformanceInput,
  }).getDailyOperationsReport;

  it("returns a complete report through the authenticated API contract", async () => {
    let requestedDate = "";
    const endpoint = createEndpoint({ readOrdersForDate: async (_env, date) => {
      requestedDate = date;
      return [openOrder(1), openOrder(2, { status: "completed" })];
    } });
    const request = new Request("https://api.example.test/api/operations/daily-report?date=2026-08-10&mode=end_of_day&limit=40&includeOrders=true");
    const response = await endpoint(request, new URL(request.url), {});
    assert.equal(response.status, 200);
    assert.equal(requestedDate, "2026-08-10");
    assert.equal(response.data.summary.total, 2);
    assert.equal(response.data.orders.length, 2);
  });

  it("adds executive and manager layers without changing legacy totals", async () => {
    const endpoint = createEndpoint({
      readOrdersForDate: async () => [openOrder(1), openOrder(2, { status: "completed" })],
      readPerformanceInput: async (_env, operationalDate) => ({
        operationalDate,
        candidateCount: performanceOrders.length,
        ownershipMode: "current_hierarchy_reconstruction",
        orders: performanceOrders,
        history: [],
      }),
    });
    const request = new Request(`https://api.example.test/api/operations/daily-report?date=${OPERATIONAL_DATE}&limit=2`);
    const response = await endpoint(request, new URL(request.url), {});
    assert.equal(response.status, 200);
    assert.equal(response.data.summary.total, 2);
    assert.equal(response.data.workload.total, performanceOrders.length);
    assert.equal(response.data.managerPerformance.length, 3);
    assert.equal(response.data.executive.carryForwardTotal, response.data.workload.carryForward);
    assert.equal(response.data.policy.version, 1);
    assert.equal(response.data.dataQuality.ownershipMode, "current_hierarchy_reconstruction");
  });

  it("keeps complete performance totals while cursor-paginating carry-forward evidence", async () => {
    const largeInput = Array.from({ length: 17 }, (_, index) => ({
      ...openOrder(index + 1, { taskDate: OPERATIONAL_DATE }),
      managerTechnicianId: 10,
      managerName: "Manager Alpha",
      expectedCohort: "today_commitment",
    }));
    const endpoint = createEndpoint({
      readPerformanceInput: async () => ({ orders: largeInput, candidateCount: largeInput.length }),
    });
    const firstRequest = new Request(`https://api.example.test/api/operations/daily-report?date=${OPERATIONAL_DATE}&limit=10`);
    const first = await endpoint(firstRequest, new URL(firstRequest.url), {});
    const secondRequest = new Request(`https://api.example.test/api/operations/daily-report?date=${OPERATIONAL_DATE}&limit=10&carryForwardCursor=${encodeURIComponent(first.data.carryForward.nextCursor)}`);
    const second = await endpoint(secondRequest, new URL(secondRequest.url), {});
    assert.equal(first.data.workload.total, 17);
    assert.equal(first.data.carryForward.total, 17);
    assert.equal(first.data.carryForward.items.length, 10);
    assert.equal(first.data.carryForward.hasMore, true);
    assert.equal(second.data.workload.total, 17);
    assert.equal(second.data.carryForward.items.length, 7);
    assert.equal(second.data.carryForward.hasMore, false);
  });

  it("distinguishes a missing session from an unauthorized workspace role", async () => {
    const request = new Request("https://api.example.test/api/operations/daily-report?date=2026-08-10");
    const missing = createEndpoint({ requireRoles: async () => null, readActiveUser: async () => null });
    const forbidden = createEndpoint({ requireRoles: async () => null, readActiveUser: async () => ({ role: "technician" }) });
    assert.deepEqual(await missing(request, new URL(request.url), {}), { status: 401, data: { message: "Authentication required" } });
    assert.deepEqual(await forbidden(request, new URL(request.url), {}), { status: 403, data: { message: "Operations access required" } });
  });

  it("rejects invalid dates, modes, limits, booleans, and unknown query keys", async () => {
    const endpoint = createEndpoint();
    for (const query of [
      "date=2026-02-30",
      "date=2026-08-10&mode=weekly",
      "date=2026-08-10&limit=101",
      "date=2026-08-10&includeOrders=yes",
      "date=2026-08-10&debug=true",
    ]) {
      const request = new Request(`https://api.example.test/api/operations/daily-report?${query}`);
      assert.equal((await endpoint(request, new URL(request.url), {})).status, 400);
    }
  });

  it("preserves stale-cursor conflicts and report-capacity failures", async () => {
    const request = new Request("https://api.example.test/api/operations/daily-report?date=2026-08-10&cursor=ZmFrZQ");
    const stale = createEndpoint();
    assert.equal((await stale(request, new URL(request.url), {})).status, 400);

    const capacity = createEndpoint({ readOrdersForDate: async () => {
      const error = new Error("Daily report exceeds the supported 5000-order limit");
      error.status = 503;
      error.code = "DAILY_REPORT_ORDER_LIMIT_EXCEEDED";
      throw error;
    } });
    const cleanRequest = new Request("https://api.example.test/api/operations/daily-report?date=2026-08-10");
    const response = await capacity(cleanRequest, new URL(cleanRequest.url), {});
    assert.equal(response.status, 503);
    assert.equal(response.data.code, "DAILY_REPORT_ORDER_LIMIT_EXCEEDED");
  });
});
