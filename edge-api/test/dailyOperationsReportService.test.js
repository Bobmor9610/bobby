import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDailyOperationsReport, dailyReportToSnapshotStorage } from "../src/services/dailyOperationsReportService.js";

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
});
