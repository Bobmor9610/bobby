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

describe("policy version 2 rules kept in version 3", () => {
  const DATE = "2026-11-29";
  const manager = { managerTechnicianId: 10, managerName: "M", technicianId: "7" };
  it("scores emergency response as completed the same Riyadh day", () => {
    const report = buildDailyManagerPerformance({ operationalDate: DATE, orders: [
      { ...manager, id: "e1", priority: "urgent", createdAt: `${DATE}T08:00:00+03:00`, scheduledDate: DATE, status: "completed", completedOnDate: true },
      { ...manager, id: "e2", priority: "urgent", createdAt: `${DATE}T09:00:00+03:00`, scheduledDate: DATE, status: "scheduled", suspensionReason: "parts" },
    ] });
    const component = report.managerPerformance[0].components.find((item) => item.key === "emergency_response");
    assert.equal(DAILY_PERFORMANCE_POLICY.version, 3);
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
  it("counts awaiting-reason orders and scores them in carry-forward, not closure quality (v3)", () => {
    const report = buildDailyManagerPerformance({ operationalDate: DATE, orders: [{ ...manager, id: "o1", scheduledDate: DATE, status: "scheduled" }] });
    assert.equal(report.workload.outcomes.awaitingReason, 1);
    assert.equal(report.workload.reasons.awaitingReason, 1);
    const quality = report.managerPerformance[0].components.find((item) => item.key === "closure_quality");
    assert.equal(quality.penalties.find((item) => item.key === "awaiting_reason"), undefined);
    assert.equal(quality.score, 100);
    const carry = report.managerPerformance[0].components.find((item) => item.key === "carry_forward_discipline");
    assert.deepEqual(carry.evidence.map((item) => [item.id, item.reasonClass, item.points]), [["o1", "awaiting_reason", 1]]);
    assert.equal(carry.score, 0);
  });
});

// Policy v3 fixtures (docs/superpowers/specs/2026-12-01-daily-scoring-policy-v3-design.md, section 6).
// Every expected number below is computed by hand in the comment beside it.
describe("policy version 3", () => {
  const D = "2026-11-29";
  const m = { managerTechnicianId: 20, managerName: "Manager V3", technicianId: "7" };
  const today = (id, extra = {}) => ({ ...m, id, scheduledDate: D, status: "scheduled", ...extra });
  const done = (id, completedAt, extra = {}) => today(id, { status: "completed", completedAt, ...extra });
  const component = (manager, key) => manager.components.find((item) => item.key === key);
  const run = (orders) => buildDailyManagerPerformance({ operationalDate: D, orders }).managerPerformance.find((item) => item.managerKey === "20");

  it("uses the owner-approved weights, summing to 100, and version 3", () => {
    assert.equal(DAILY_PERFORMANCE_POLICY.version, 3);
    assert.deepEqual({ ...DAILY_PERFORMANCE_POLICY.weights }, {
      daily_commitment_execution: 30, backlog_recovery: 20, emergency_response: 15, carry_forward_discipline: 20, closure_quality: 15,
    });
    assert.equal(Object.values(DAILY_PERFORMANCE_POLICY.weights).reduce((sum, value) => sum + value, 0), 100);
    assert.equal(DAILY_PERFORMANCE_POLICY.qualityPenaltyRates.late_closure, 30);
    assert.equal("awaiting_reason" in DAILY_PERFORMANCE_POLICY.qualityPenaltyRates, false);
  });

  it("gives carry 100 when every carry has a customer reason, and drops them from execution", () => {
    const manager = run([
      done("c1", "2026-11-29T07:00:00Z"), // 10:00 Riyadh
      today("c2", { customerAction: "defer_requested" }), // customer_deferred
      today("c3", { delayReason: "[unreachable]" }), // customer_unreachable
      today("c4", { status: "canceled", cancellationReason: "customer request" }), // customer_canceled
    ]);
    const carry = component(manager, "carry_forward_discipline");
    // points 0 + 0 + 0 = 0 over 4 orders -> 100 x (1 - 0/4) = 100
    assert.equal(carry.score, 100);
    assert.equal(carry.numerator, 0);
    assert.equal(carry.denominator, 4);
    assert.deepEqual(carry.evidence.map((item) => [item.id, item.reasonCategory, item.points, item.excludedFromExecution]), [
      ["c2", "customer_deferred", 0, true], ["c3", "customer_unreachable", 0, true], ["c4", "customer_canceled", 0, true],
    ]);
    const execution = component(manager, "daily_commitment_execution");
    // c2..c4 leave the denominator: 1 completed / 1 counted = 100
    assert.equal(execution.numerator, 1);
    assert.equal(execution.denominator, 1);
    assert.equal(execution.score, 100);
    // execution 30, carry 20, quality 15 scored (65): 46.15 + 30.77 + 23.08 = 100
    assert.deepEqual(manager.components.filter((item) => item.status === "scored").map((item) => item.appliedWeight), [46.15, 30.77, 23.08]);
    assert.equal(manager.score, 100);
  });

  it("scores 10 orders with 2 carried without a reason as carry 80", () => {
    const orders = [
      ...Array.from({ length: 8 }, (_, index) => done(`d${index}`, "2026-11-29T08:00:00Z")),
      today("n1"), today("n2"),
    ];
    const manager = run(orders);
    const carry = component(manager, "carry_forward_discipline");
    // 2 x 1 point over 10 orders -> 100 x (1 - 2/10) = 80
    assert.equal(carry.numerator, 2);
    assert.equal(carry.denominator, 10);
    assert.equal(carry.score, 80);
    // execution 8/10 = 80; quality 100 (no penalties); weights 46.15 / 30.77 / 23.08
    // 80 x 0.4615 + 80 x 0.3077 + 100 x 0.2308 = 36.92 + 24.616 + 23.08 = 84.616 -> 84.6
    assert.equal(component(manager, "daily_commitment_execution").score, 80);
    assert.equal(component(manager, "closure_quality").score, 100);
    assert.equal(manager.score, 84.6);
  });

  it("charges 0.5 for an operational reason and adds 0.5 for prior backlog", () => {
    const manager = run([
      today("op", { suspensionReason: "parts" }), // operational 0.5
      today("bk", { scheduledDate: "2026-11-27", delayReason: "spare parts" }), // operational 0.5 + backlog 0.5 = 1
      today("bn", { scheduledDate: "2026-11-27" }), // no reason 1 + backlog 0.5 = 1.5
      today("bc", { scheduledDate: "2026-11-27", customerAction: "reschedule_requested" }), // customer: 0, no surcharge
    ]);
    const carry = component(manager, "carry_forward_discipline");
    assert.deepEqual(carry.evidence.map((item) => [item.id, item.reasonClass, item.priorBacklog, item.points]), [
      ["op", "operational_reason", false, 0.5],
      ["bk", "operational_reason", true, 1],
      ["bn", "awaiting_reason", true, 1.5],
      ["bc", "customer_reason", true, 0],
    ]);
    // (0.5 + 1 + 1.5 + 0) = 3 over 4 orders -> 100 x (1 - 3/4) = 25
    assert.equal(carry.numerator, 3);
    assert.equal(carry.score, 25);
    // bc leaves the backlog denominator: 0 completed / 2 counted
    assert.equal(component(manager, "backlog_recovery").denominator, 2);
  });

  it("clamps the carry score at 0 when points exceed the order count", () => {
    const manager = run([today("x1", { scheduledDate: "2026-11-27" }), today("x2", { scheduledDate: "2026-11-27" })]);
    // 1.5 + 1.5 = 3 over 2 orders -> 100 x (1 - 1.5) = -50 -> 0
    assert.equal(component(manager, "carry_forward_discipline").score, 0);
  });

  it("flags a completion at 22:00 Riyadh as late closure, not at 21:59, and treats 00:01 the next day as not completed on D", () => {
    const onTime = run([done("a", "2026-11-29T18:59:00Z")]); // 21:59 Riyadh
    assert.equal(component(onTime, "closure_quality").lateClosures.length, 0);
    assert.equal(component(onTime, "closure_quality").score, 100);
    const late = run([done("b", "2026-11-29T19:00:00Z")]); // 22:00 Riyadh
    const quality = component(late, "closure_quality");
    assert.equal(component(late, "daily_commitment_execution").score, 100);
    assert.deepEqual(quality.lateClosures, [{ id: "b", requestNumber: "", completedAt: "2026-11-29T19:00:00Z", completedAtRiyadh: "22:00" }]);
    // 1 of 1 order x rate 30 -> 100 - 30 = 70
    assert.equal(quality.penalties.find((item) => item.key === "late_closure").count, 1);
    assert.equal(quality.score, 70);
    const nextDay = run([done("c", "2026-11-29T21:01:00Z")]); // 00:01 Riyadh on 2026-11-30
    assert.equal(component(nextDay, "daily_commitment_execution").numerator, 0);
    assert.deepEqual(component(nextDay, "carry_forward_discipline").evidence.map((item) => [item.id, item.points]), [["c", 1]]);
    assert.equal(component(nextDay, "closure_quality").lateClosures.length, 0);
    // The read model's own shape for the same order (status_at_end pending, completed_on_date false).
    const readModel = run([today("c", { status: "completed", statusAtEnd: "pending", completedOnDate: false, completedAt: "2026-11-29T21:01:00Z" })]);
    assert.equal(component(readModel, "carry_forward_discipline").score, 0);
  });

  it("computes a full five-component manager score by hand", () => {
    const manager = run([
      done("t1", "2026-11-29T07:00:00Z"), // today, completed 10:00
      done("t2", "2026-11-29T19:30:00Z"), // today, completed 22:30 -> late_closure
      today("t3", { suspensionReason: "parts" }), // today, operational 0.5
      today("t4"), // today, no reason 1
      done("b1", "2026-11-29T09:00:00Z", { scheduledDate: "2026-11-27" }), // backlog, completed
      today("b2", { scheduledDate: "2026-11-27" }), // backlog, no reason 1 + 0.5
      today("b3", { scheduledDate: "2026-11-27", customerAction: "reschedule_requested" }), // backlog, customer 0, excluded
      done("e1", "2026-11-29T12:00:00Z", { priority: "urgent", createdAt: "2026-11-29T08:00:00+03:00" }), // emergency handled
    ]);
    const scores = Object.fromEntries(manager.components.map((item) => [item.key, [item.numerator, item.denominator, item.score, item.appliedWeight]]));
    assert.deepEqual(scores, {
      daily_commitment_execution: [2, 4, 50, 30], // t1, t2 of t1..t4
      backlog_recovery: [1, 2, 50, 20], // b1 of b1, b2 (b3 excluded)
      emergency_response: [1, 1, 100, 15],
      carry_forward_discipline: [3, 8, 62.5, 20], // 0.5 + 1 + 1.5 + 0 = 3; 100 x (1 - 3/8) = 62.5
      closure_quality: [7, 8, 96.25, 15], // late_closure 1/8 x 30 = 3.75 -> 96.25
    });
    // 50 x .30 + 50 x .20 + 100 x .15 + 62.5 x .20 + 96.25 x .15
    // = 15 + 10 + 15 + 12.5 + 14.4375 = 66.9375 -> 66.9
    assert.equal(manager.score, 66.9);
    assert.equal(manager.label, "watch");
  });

  const emergency = (id, extra = {}) => today(id, { priority: "urgent", createdAt: "2026-11-29T08:00:00+03:00", ...extra });

  it("excludes customer-reason emergencies from the emergency_response denominator", () => {
    const manager = run([
      emergency("e1", { status: "completed", completedAt: "2026-11-29T12:00:00Z" }), // handled
      emergency("e2", { delayReason: "[unreachable]" }), // customer unreachable: excluded
      emergency("e3"), // no reason: unhandled
    ]);
    const response = component(manager, "emergency_response");
    // 1 handled / 2 counted (e1, e3) = 50
    assert.deepEqual([response.numerator, response.denominator, response.score, response.status], [1, 2, 50, "scored"]);
  });

  it("keeps an operational-reason emergency unhandled and excludes deferred and canceled-by-customer ones", () => {
    const manager = run([
      emergency("o1", { suspensionReason: "parts" }), // operational: unhandled
      emergency("d1", { customerAction: "defer_requested" }), // customer: excluded
      emergency("c1", { status: "canceled", cancellationReason: "customer request" }), // customer: excluded
    ]);
    // 0 handled / 1 counted (o1) = 0
    assert.deepEqual([component(manager, "emergency_response").numerator, component(manager, "emergency_response").denominator, component(manager, "emergency_response").score], [0, 1, 0]);
  });

  it("marks emergency_response not_applicable when every emergency had a customer reason", () => {
    const manager = run([
      emergency("u1", { delayReason: "[unreachable]" }),
      emergency("r1", { customerAction: "reschedule_requested" }),
    ]);
    const response = component(manager, "emergency_response");
    assert.equal(response.status, "not_applicable");
    assert.equal(response.denominator, 0);
    assert.equal(response.reason, "no_same_day_emergencies");
    // Only carry (20) and quality (15) are scored: 57.14 + 42.86 = 100
    assert.deepEqual(manager.components.filter((item) => item.status === "scored").map((item) => [item.key, item.appliedWeight]), [["carry_forward_discipline", 57.14], ["closure_quality", 42.86]]);
    // carry 0 points -> 100; quality 100 -> score 100
    assert.equal(manager.score, 100);
  });
});
