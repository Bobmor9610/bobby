import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDailyOperationsReport,
  buildEndOfDaySnapshotPerformance,
  createDailyOperationsReportEndpointService,
  dailyReportToSnapshotStorage,
  fingerprintDailyReport,
} from "../src/services/dailyOperationsReportService.js";
import { OPERATIONAL_DATE, performanceOrders } from "./fixtures/dailyPerformanceReportFixtures.js";

const openOrder = (id, extra = {}) => ({ id: `ORD-${id}`, numericId: id, status: "pending", technicianId: "T-1", technicianName: "Ali", taskDate: "2026-08-10", acCount: 1, ...extra });

describe("daily operations report", () => {
  it("preserves explicit export fields without leaking internal or future fields", () => {
    const order = openOrder(9, { scheduledDate: "2026-11-14", scheduledTime: "09:00", preferredDate: "2026-11-15", preferredTime: "10:00", closurePolicy: "internal_direct", taskDateBasis: "installation", sourceChannel: "customer_service", addressText: "Synthetic street", address: "Synthetic street", region: "Eastern", acType: "split", acDetails: [{ type: "split", count: 2 }], serviceSummary: "Installation", serviceType: "installation", notes: "Public operational note", createdAt: "2026-11-13T09:00:00Z", zamilOtpCode: "SECRET", internalFutureSecret: "SECRET" });
    const report = buildDailyOperationsReport({ operationalDate: "2026-11-14", orders: [order], includeOrders: true });
    for (const key of ["closurePolicy", "taskDateBasis", "scheduledDate", "scheduledTime", "preferredDate", "preferredTime", "sourceChannel", "addressText", "address", "region", "acType", "acDetails", "serviceSummary", "serviceType", "notes", "createdAt"]) assert.deepEqual(report.orders[0][key], order[key], key);
    assert.equal("zamilOtpCode" in report.orders[0], false);
    assert.equal("internalFutureSecret" in report.orders[0], false);
  });

  it("uses the analytics SLA-risk definition, separately from actual SLA-exceeded issues", () => {
    const report = buildDailyOperationsReport({ operationalDate: "2026-11-14", orders: [openOrder(1, { status: "suspended" }), openOrder(2, { status: "delayed" }), openOrder(3, { status: "completed", notes: "Completed exceed SLA: Yes" }), openOrder(4, { notes: "Completed exceed SLA: No" })] });
    assert.equal(report.summary.slaRisk, 3);
    assert.equal(report.issues.items.find(x => x.numericId === 1).reasons.includes("sla_exceeded"), false);
  });

  it("keeps technicians with identical names separate by identity", () => {
    const report = buildDailyOperationsReport({ operationalDate: "2026-08-10", orders: [
      openOrder(1, { technicianId: "T-1", technicianName: "Ali" }),
      openOrder(2, { technicianId: "T-2", technicianName: "Ali" }),
    ] });
    assert.equal(report.technicianRows.length, 2);
    assert.deepEqual(report.technicianRows.map((row) => row.total), [1, 1]);
    assert.ok(report.technicianRows.every((row) => row.label === "Ali"));
  });

  it("uses consistent finite nonnegative device counts in summaries, groups and exports", () => {
    const report = buildDailyOperationsReport({ operationalDate: "2026-08-10", includeOrders: true, orders: [
      openOrder(1, { acCount: 0, devices: 9 }),
      openOrder(2, { acCount: undefined, devices: 3 }),
      openOrder(3, { acCount: -2 }),
      openOrder(4, { acCount: Infinity }),
    ] });
    assert.equal(report.summary.devices, 3);
    assert.equal(report.cityRows.reduce((sum, row) => sum + row.devices, 0), 3);
    assert.equal(report.orders.reduce((sum, order) => sum + order.devices, 0), 3);
  });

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
    const base = { operationalDate: OPERATIONAL_DATE, summary: { total: 2 }, workload: { total: 2 }, managerPerformance: [], policy: { version: 2 }, dataQuality: { totalOrders: 2 } };
    assert.equal(await fingerprintDailyReport({ ...base, generatedAt: "first", issues: { items: [1] } }), await fingerprintDailyReport({ ...base, generatedAt: "second", issues: { items: [2] } }));
    assert.notEqual(await fingerprintDailyReport(base), await fingerprintDailyReport({ ...base, workload: { total: 3 } }));
    const withManagers = (managerPerformance, extra = {}) => ({ ...base, managerPerformance, ...extra });
    const m = (score, direction) => [{ managerTechnicianId: 1, score, direction }];
    assert.equal(
      await fingerprintDailyReport(withManagers(m(80, { direction: "improving", delta: 6 }), { history: { points: [1] }, actionItems: [1] })),
      await fingerprintDailyReport(withManagers(m(80, { direction: "insufficient_history", delta: null }), { history: { points: [] }, actionItems: [] }))
    );
    assert.notEqual(await fingerprintDailyReport(withManagers(m(80, null))), await fingerprintDailyReport(withManagers(m(81, null))));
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
    assert.equal(response.data.policy.version, 3);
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

describe("daily report history and action items", () => {
  const makeSvc = (overrides = {}) => createDailyOperationsReportEndpointService({
    requireRoles: async () => ({ sub: "1", role: "operations_manager" }),
    json: (data, status) => new Response(JSON.stringify(data), { status }),
    readActiveUser: async () => ({ id: 1 }),
    readOrdersForDate: async () => [],
    readPerformanceInput: async () => ({ orders: [] }),
    readHistory: async () => ({ points: [{ operationalDate: "2026-11-28", source: "snapshot", policyVersion: 2, managers: {} }], flat: [] }),
    readActionItems: async () => [{ id: 1, managerKey: "10", status: "open" }],
    ...overrides,
  });
  const call = async (svc) => {
    const url = "https://x/api/operations/daily-report?date=2026-11-29&mode=end_of_day";
    const response = await svc.getDailyOperationsReport(new Request(url), new URL(url), {});
    return response.json();
  };

  it("returns history points and action items with the report", async () => {
    const report = await call(makeSvc());
    assert.equal(report.history.points[0].source, "snapshot");
    assert.equal(report.history.boundary, false);
    assert.equal(report.actionItems[0].id, 1);
    assert.equal(report.actionItemsError, false);
  });

  it("marks prior days unavailable when history fails, never empty", async () => {
    const original = console.error;
    console.error = () => {};
    try {
      const report = await call(makeSvc({ readHistory: async () => { throw new Error("boom"); } }));
      assert.equal(report.history.points.length, 6);
      assert.ok(report.history.points.every((point) => point.source === "unavailable"));
    } finally {
      console.error = original;
    }
  });

  it("flags action item read failure instead of an empty list", async () => {
    const original = console.error;
    console.error = () => {};
    try {
      const report = await call(makeSvc({ readActionItems: async () => { throw new Error("denied"); } }));
      assert.deepEqual(report.actionItems, []);
      assert.equal(report.actionItemsError, true);
    } finally {
      console.error = original;
    }
  });

  it("does not read history in monitoring mode and reads it for end of day", async () => {
    let historyCalls = 0;
    const svc = makeSvc({ readHistory: async () => { historyCalls += 1; return { points: [], flat: [] }; } });
    const monitoringUrl = "https://x/api/operations/daily-report?date=2026-11-29&mode=monitoring";
    const monitoringResponse = await svc.getDailyOperationsReport(new Request(monitoringUrl), new URL(monitoringUrl), {});
    assert.equal(monitoringResponse.status, 200);
    const monitoring = await monitoringResponse.json();
    assert.equal(historyCalls, 0);
    assert.equal(monitoring.history, null);
    assert.equal(monitoring.mode, "monitoring");
    assert.equal(typeof monitoring.workload.total, "number");
    await call(svc);
    assert.equal(historyCalls, 1);
  });

  it("returns dayClose and closePunctuality in end-of-day mode, outside the fingerprint", async () => {
    const ranges = [];
    const closes = [{ operational_date: "2026-11-29", created_at: "2026-11-29T18:00:00Z", created_by_user_id: 5, created_by_name: "Sara", created_by_role: "operations_manager" }];
    const withClose = await call(makeSvc({ now: () => new Date("2026-11-29T20:00:00Z"), readDayCloses: async (_env, range) => { ranges.push(range); return closes; } }));
    assert.deepEqual(ranges, [{ fromDate: "2026-11-23", toDate: "2026-11-29" }]);
    assert.equal(withClose.dayClose.status, "on_time");
    assert.equal(withClose.dayClose.closedBy.name, "Sara");
    assert.equal(withClose.closePunctuality.closers[0].score, 100);
    assert.equal(withClose.dayCloseError, false);
    const without = await call(makeSvc({ now: () => new Date("2026-11-29T20:00:00Z"), readDayCloses: async () => [] }));
    assert.equal(without.dayClose.status, "pending");
    assert.equal(withClose.reportFingerprint, without.reportFingerprint);
  });

  it("reports a failed day-close read as dayCloseError, never as not closed", async () => {
    const report = await call(makeSvc({ readDayCloses: async () => { throw new Error("down"); } }));
    assert.equal(report.dayClose, null);
    assert.equal(report.closePunctuality, null);
    assert.equal(report.dayCloseError, true);
  });

  it("skips the day-close read in monitoring mode", async () => {
    let reads = 0;
    const svc = makeSvc({ readDayCloses: async () => { reads += 1; return []; } });
    const url = "https://x/api/operations/daily-report?date=2026-11-29&mode=monitoring";
    const report = await (await svc.getDailyOperationsReport(new Request(url), new URL(url), {})).json();
    assert.equal(reads, 0);
    assert.equal(report.dayClose, null);
    assert.equal(report.dayCloseError, false);
  });

  it("keeps history and action items out of the fingerprint", async () => {
    const a = await call(makeSvc());
    const b = await call(makeSvc({ readActionItems: async () => [], readHistory: async () => ({ points: [], flat: [] }) }));
    assert.equal(a.reportFingerprint, b.reportFingerprint);
  });
});

describe("end-of-day snapshot performance", () => {
  const history = ["2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09", "2026-10-10", "2026-10-11"]
    .map((operationalDate, index) => ({ operationalDate, managerTechnicianId: 10, policyVersion: 3, score: 40 + index * 8 }));

  it("stores the direction from the same history read the screen used", async () => {
    const calls = [];
    const performance = await buildEndOfDaySnapshotPerformance({
      env: { marker: true },
      operationalDate: OPERATIONAL_DATE,
      performanceInput: { orders: performanceOrders },
      readHistory: async (env, date) => { calls.push([env.marker, date]); return { points: [], flat: history }; },
    });
    assert.deepEqual(calls, [[true, OPERATIONAL_DATE]]);
    const manager = performance.managerPerformance.find((item) => item.managerTechnicianId === 10);
    assert.equal(manager.direction.direction, "improving");
  });

  it("falls back to insufficient_history and warns when the history read fails, with the same fingerprint", async () => {
    const warnings = [];
    const failed = await buildEndOfDaySnapshotPerformance({
      operationalDate: OPERATIONAL_DATE,
      performanceInput: { orders: performanceOrders },
      readHistory: async () => { throw new Error("history down"); },
      warn: (...args) => warnings.push(args),
    });
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0][0], "end_of_day_snapshot_history_unavailable");
    assert.ok(failed.managerPerformance.every((item) => item.direction.direction === "insufficient_history"));
    const succeeded = await buildEndOfDaySnapshotPerformance({
      operationalDate: OPERATIONAL_DATE,
      performanceInput: { orders: performanceOrders },
      readHistory: async () => ({ points: [], flat: history }),
    });
    assert.equal(
      await fingerprintDailyReport({ operationalDate: OPERATIONAL_DATE, ...failed }),
      await fingerprintDailyReport({ operationalDate: OPERATIONAL_DATE, ...succeeded }),
    );
  });
});
