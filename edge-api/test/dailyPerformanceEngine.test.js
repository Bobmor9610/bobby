import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDailyManagerPerformance,
  DAILY_PERFORMANCE_POLICY,
  classifyOrderCohort,
  classifyOrderOutcome,
  derivePerformanceDirection,
} from "../src/services/dailyPerformanceEngine.js";
import { OPERATIONAL_DATE, performanceOrders, sevenDayHistory } from "./fixtures/dailyPerformanceReportFixtures.js";

describe("daily manager performance engine", () => {
  it("assigns exactly one expected cohort and outcome to every fixture", () => {
    for (const order of performanceOrders) {
      assert.equal(classifyOrderCohort(order, OPERATIONAL_DATE), order.expectedCohort, order.id);
      assert.equal(classifyOrderOutcome(order, OPERATIONAL_DATE).key, order.expectedOutcome, order.id);
    }
  });

  it("gives same-day emergencies precedence over today's commitments", () => {
    const emergency = performanceOrders.find((order) => order.id === "ORD-6");
    assert.equal(classifyOrderCohort(emergency, OPERATIONAL_DATE), "same_day_emergency");
  });

  it("counts cancellation and customer deferral as non-completion with separate reasons", () => {
    const canceled = classifyOrderOutcome(performanceOrders.find((order) => order.id === "ORD-2"), OPERATIONAL_DATE);
    const deferred = classifyOrderOutcome(performanceOrders.find((order) => order.id === "ORD-3"), OPERATIONAL_DATE);
    assert.deepEqual(canceled, { key: "canceled", completed: false, reasonCategory: "customer_canceled" });
    assert.deepEqual(deferred, { key: "deferred", completed: false, reasonCategory: "customer_deferred" });
  });

  it("builds manager and unowned evidence without double counting", () => {
    const report = buildDailyManagerPerformance({
      operationalDate: OPERATIONAL_DATE,
      orders: performanceOrders,
      history: sevenDayHistory,
    });
    assert.equal(report.workload.total, performanceOrders.length);
    assert.deepEqual(report.workload.cohorts, {
      todayCommitments: 5,
      priorBacklog: 2,
      sameDayEmergencies: 1,
      unclassified: 0,
    });
    assert.equal(report.managerPerformance.length, 3);
    assert.equal(report.managerPerformance.reduce((sum, manager) => sum + manager.workload.total, 0), performanceOrders.length);
    assert.equal(report.managerPerformance.find((manager) => manager.managerKey === "unowned").workload.total, 1);
  });

  it("scores emergency response from the fixture and exposes every denominator", () => {
    const report = buildDailyManagerPerformance({ operationalDate: OPERATIONAL_DATE, orders: performanceOrders });
    const manager = report.managerPerformance.find((item) => item.managerKey === "10");
    const emergency = manager.components.find((component) => component.key === "emergency_response");
    // ORD-6 is manager 10's one same-day emergency, completed the same Riyadh day.
    assert.equal(emergency.status, "scored");
    assert.equal(emergency.numerator, 1);
    assert.equal(emergency.denominator, 1);
    assert.equal(emergency.score, 100);
    assert.equal(manager.components.filter((component) => component.status === "scored").reduce((sum, component) => sum + component.appliedWeight, 0), 100);
    assert.equal(Number.isFinite(manager.score), true);
    assert.equal(manager.score >= 0 && manager.score <= 100, true);
    assert.equal(report.policy.emergencyRule, "completed_same_riyadh_day");
    assert.equal(report.policy.emergencyResponseTargetMinutes, undefined);
  });

  it("derives a seven-day improving direction only from a compatible policy", () => {
    assert.equal(derivePerformanceDirection(sevenDayHistory, { managerTechnicianId: 10, policyVersion: 1 }).direction, "improving");
    assert.equal(derivePerformanceDirection(sevenDayHistory, { managerTechnicianId: 10, policyVersion: 2 }).direction, "insufficient_history");
  });

  it("keeps generated scores bounded across representative workload combinations", () => {
    for (let count = 1; count <= 30; count += 1) {
      const orders = Array.from({ length: count }, (_, index) => ({
        ...performanceOrders[index % performanceOrders.length],
        id: `PROP-${count}-${index}`,
        numericId: count * 100 + index,
      }));
      const report = buildDailyManagerPerformance({ operationalDate: OPERATIONAL_DATE, orders });
      for (const manager of report.managerPerformance) {
        assert.equal(manager.score === null || (manager.score >= 0 && manager.score <= 100), true);
      }
      assert.equal(report.managerPerformance.reduce((sum, manager) => sum + manager.workload.total, 0), count);
    }
  });
});

describe("policy version 2", () => {
  const DATE = "2026-11-29";
  const manager = { managerTechnicianId: 10, managerName: "M", technicianId: "7" };
  it("scores emergency response as completed the same Riyadh day", () => {
    const report = buildDailyManagerPerformance({ operationalDate: DATE, orders: [
      { ...manager, id: "e1", priority: "urgent", createdAt: `${DATE}T08:00:00+03:00`, scheduledDate: DATE, status: "completed", completedOnDate: true },
      { ...manager, id: "e2", priority: "urgent", createdAt: `${DATE}T09:00:00+03:00`, scheduledDate: DATE, status: "scheduled", suspensionReason: "parts" },
    ] });
    const component = report.managerPerformance[0].components.find((item) => item.key === "emergency_response");
    assert.equal(DAILY_PERFORMANCE_POLICY.version, 2);
    assert.equal(component.status, "scored");
    assert.equal(component.numerator, 1);
    assert.equal(component.denominator, 2);
    assert.equal(component.score, 50);
  });
  it("marks emergency response not_applicable when there were none", () => {
    const report = buildDailyManagerPerformance({ operationalDate: DATE, orders: [{ ...manager, id: "c1", scheduledDate: DATE, status: "completed", completedOnDate: true }] });
    const component = report.managerPerformance[0].components.find((item) => item.key === "emergency_response");
    assert.equal(component.status, "not_applicable");
    assert.equal(component.reason, "no_same_day_emergencies");
  });
  it("counts awaiting-reason orders and penalizes them under their own name", () => {
    const report = buildDailyManagerPerformance({ operationalDate: DATE, orders: [{ ...manager, id: "o1", scheduledDate: DATE, status: "scheduled" }] });
    assert.equal(report.workload.outcomes.awaitingReason, 1);
    assert.equal(report.workload.reasons.awaitingReason, 1);
    const quality = report.managerPerformance[0].components.find((item) => item.key === "closure_quality");
    assert.equal(quality.penalties.find((item) => item.key === "awaiting_reason").count, 1);
  });
});
