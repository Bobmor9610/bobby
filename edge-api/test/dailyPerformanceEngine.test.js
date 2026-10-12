import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDailyManagerPerformance,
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

  it("redistributes an unscored emergency weight and exposes every denominator", () => {
    const report = buildDailyManagerPerformance({ operationalDate: OPERATIONAL_DATE, orders: performanceOrders });
    const manager = report.managerPerformance.find((item) => item.managerKey === "10");
    const emergency = manager.components.find((component) => component.key === "emergency_response");
    assert.equal(emergency.status, "not_scored");
    assert.equal(emergency.appliedWeight, 0);
    assert.equal(manager.components.filter((component) => component.status === "scored").reduce((sum, component) => sum + component.appliedWeight, 0), 100);
    assert.equal(Number.isFinite(manager.score), true);
    assert.equal(manager.score >= 0 && manager.score <= 100, true);
  });

  it("scores emergency response only when an approved target is supplied", () => {
    const report = buildDailyManagerPerformance({
      operationalDate: OPERATIONAL_DATE,
      orders: performanceOrders,
      policy: { emergencyResponseTargetMinutes: 30 },
    });
    const manager = report.managerPerformance.find((item) => item.managerKey === "10");
    const emergency = manager.components.find((component) => component.key === "emergency_response");
    assert.equal(emergency.status, "scored");
    assert.deepEqual({ numerator: emergency.numerator, denominator: emergency.denominator, score: emergency.score }, { numerator: 1, denominator: 1, score: 100 });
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
