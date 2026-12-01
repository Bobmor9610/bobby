import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildPerformancePeriodReport,
  latestSnapshotByDate,
  previousPeriod,
  resolvePeriod,
  snapToPeriodStart,
} from "../src/services/performancePeriods.js";
import { buildDailyManagerPerformance } from "../src/services/dailyPerformanceEngine.js";
import { OPERATIONAL_DATE, performanceOrders } from "./fixtures/dailyPerformanceReportFixtures.js";

// Hand-computed fixtures (2026-12-01 weekly/monthly design, section 4). Every expected number
// below is worked out in the comment next to it, not produced by the code under test.
const V3_WEIGHTS = { daily_commitment_execution: 30, backlog_recovery: 20, emergency_response: 15, carry_forward_discipline: 20, closure_quality: 15 };
const V2_WEIGHTS = { daily_commitment_execution: 35, backlog_recovery: 25, emergency_response: 20, closure_quality: 20 };

// One manager-day as the engine stores it in performance_json.managerPerformance.
function managerDay({
  key = "10", name = "Ali", score, total, completed = 0,
  commit = [0, 0], backlog = [0, 0], emergency = [0, 0],
  carryPoints = 0, carryEvidence = [], penalties = [], lateClosures = 0, awaiting = 0, v2 = false, carryForward = [],
}) {
  const components = [
    { key: "daily_commitment_execution", baseWeight: v2 ? 35 : 30, numerator: commit[0], denominator: commit[1], status: commit[1] ? "scored" : "not_applicable" },
    { key: "backlog_recovery", baseWeight: v2 ? 25 : 20, numerator: backlog[0], denominator: backlog[1], status: backlog[1] ? "scored" : "not_applicable" },
    { key: "emergency_response", baseWeight: v2 ? 20 : 15, numerator: emergency[0], denominator: emergency[1], status: emergency[1] ? "scored" : "not_applicable" },
  ];
  if (!v2) components.push({ key: "carry_forward_discipline", baseWeight: 20, numerator: carryPoints, denominator: total, status: total ? "scored" : "not_applicable", evidence: carryEvidence });
  components.push({
    key: "closure_quality", baseWeight: v2 ? 20 : 15, numerator: total, denominator: total, status: total ? "scored" : "not_applicable",
    penalties,
    ...(v2 ? {} : { lateClosures: Array.from({ length: lateClosures }, (_, index) => ({ id: `L${index}` })) }),
  });
  return {
    managerKey: key,
    managerTechnicianId: key === "unowned" ? null : Number(key),
    managerName: name,
    score,
    workload: { total, outcomes: { completed, awaitingReason: awaiting } },
    components,
    carryForward,
  };
}

function snapshot(id, date, managers, { version = 3 } = {}) {
  const weights = version === 3 ? V3_WEIGHTS : V2_WEIGHTS;
  return {
    id,
    operational_date: date,
    report_version: 2,
    policy_json: { version, weights },
    performance_json: { policy: { version, weights, thresholds: { onTrack: 80, watch: 60 } }, managerPerformance: managers },
  };
}

const component = (report, managerKey, key) => report.managers.find((manager) => manager.managerKey === managerKey).components.find((item) => item.key === key);

describe("performance periods: period resolution", () => {
  it("weeks run Sunday to Saturday and months are calendar months", () => {
    assert.equal(snapToPeriodStart("week", "2026-12-03"), "2026-11-29"); // Thursday -> Sunday
    assert.equal(snapToPeriodStart("week", "2026-11-29"), "2026-11-29");
    assert.equal(snapToPeriodStart("month", "2026-12-17"), "2026-12-01");
    assert.deepEqual(resolvePeriod({ period: "week", start: "2026-11-29" }).dates, ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
    const february = resolvePeriod({ period: "month", start: "2028-02-01" });
    assert.equal(february.end, "2028-02-29");
    assert.equal(february.dates.length, 29);
    assert.equal(previousPeriod(resolvePeriod({ period: "month", start: "2027-01-01" })).start, "2026-12-01");
    assert.equal(previousPeriod(resolvePeriod({ period: "week", start: "2026-11-29" })).start, "2026-11-22");
  });

  it("rejects invalid input instead of guessing", () => {
    for (const query of [
      { period: "day", start: "2026-11-29" },
      { period: "week", start: "2026-11-30" }, // a Monday
      { period: "month", start: "2026-12-02" },
      { period: "week", start: "2026-02-30" },
      { period: "week", start: "29-11-2026" },
      { period: "week", start: "" },
      { period: "month", start: "1999-01-01" },
    ]) assert.equal(resolvePeriod(query), null, JSON.stringify(query));
  });

  it("keeps the latest snapshot (highest id) per date", () => {
    const days = latestSnapshotByDate([
      snapshot(10, "2026-12-01", [managerDay({ score: 50, total: 1 })]),
      snapshot(12, "2026-12-01", [managerDay({ score: 70, total: 1 })]),
      snapshot(11, "2026-12-01", [managerDay({ score: 60, total: 1 })]),
    ]);
    assert.equal(days.get("2026-12-01").snapshotId, 12);
    assert.equal(days.get("2026-12-01").managers[0].score, 70);
  });
});

describe("performance periods: aggregation", () => {
  // Week of 2026-12-06 (Sunday). Manager 10, two closed days.
  // Day 1: commitments 1/2 (50), carry 1 point over 2 orders (50), quality 2 orders no penalty (100).
  //   Scored weights 30+20+15 = 65 -> applied 46.15 / 30.77 / 23.08.
  //   Daily score = 50*0.4615 + 50*0.3077 + 100*0.2308 = 61.54 -> 61.5.
  // Day 2: commitments 10/10 (100), carry 0/10 (100), quality 100 -> daily score 100.
  // Average of daily scores = (61.5 + 100) / 2 = 80.75.
  // Summed: commitments 11/12 = 91.67; carry 1 point / 12 orders = 100*(1 - 1/12) = 91.67; quality 100.
  //   Score = 91.67*0.4615 + 91.67*0.3077 + 100*0.2308 = 42.3057 + 28.2069 + 23.08 = 93.59 -> 93.6.
  const twoDays = [
    snapshot(1, "2026-12-06", [managerDay({ score: 61.5, total: 2, completed: 1, commit: [1, 2], carryPoints: 1, carryEvidence: [{ reasonClass: "awaiting_reason", points: 1 }], awaiting: 1 })]),
    snapshot(2, "2026-12-07", [managerDay({ score: 100, total: 10, completed: 10, commit: [10, 10] })]),
  ];

  it("sums numerators and denominators instead of averaging daily scores (2-day example)", () => {
    const report = buildPerformancePeriodReport({ period: "week", start: "2026-12-06", snapshots: twoDays, today: "2026-12-13" });
    const manager = report.managers[0];
    assert.equal(manager.score, 93.6);
    assert.notEqual(manager.score, 80.8); // the average of 61.5 and 100, rounded
    assert.deepEqual(
      manager.components.map((item) => [item.key, item.numerator, item.denominator, item.score, item.appliedWeight, item.status]),
      [
        ["daily_commitment_execution", 11, 12, 91.67, 46.15, "scored"],
        ["backlog_recovery", 0, 0, null, 0, "not_applicable"],
        ["emergency_response", 0, 0, null, 0, "not_applicable"],
        ["carry_forward_discipline", 1, 12, 91.67, 30.77, "scored"],
        ["closure_quality", 12, 12, 100, 23.08, "scored"],
      ],
    );
    assert.equal(manager.orders, 12);
    assert.equal(manager.completed, 11);
    assert.equal(manager.completionRate, 91.7); // 11 / 12 = 91.67 -> 91.7
    assert.deepEqual(manager.carried, { customer: 0, operational: 0, noReason: 1, total: 1 });
    assert.equal(manager.awaitingReason, 1);
    assert.deepEqual(manager.bestDay, { date: "2026-12-07", score: 100 });
    assert.deepEqual(manager.worstDay, { date: "2026-12-06", score: 61.5 });
    // Two scored days is below the weekly minimum of 3: listed, not ranked, no delta.
    assert.equal(manager.scoredDays, 2);
    assert.equal(manager.sufficient, false);
    assert.equal(manager.rank, null);
    assert.equal(manager.label, "insufficient_data");
    assert.equal(manager.delta, null);
    // The team is the one manager here: same sums, same score.
    assert.equal(report.team.score, 93.6);
    assert.equal(report.team.orders, 12);
    assert.equal(report.team.completionRate, 91.7);
    assert.equal(report.team.closedDays, 2);
    assert.equal(report.team.totalDays, 7);
    assert.equal(report.team.sufficient, false);
  });

  it("sums closure-quality penalty points over the period's orders", () => {
    // Day 1: 4 orders, one sla_exceeded (rate 25): daily quality = 100 - 25/4 = 93.75.
    // Day 2: 1 order, one unassigned (rate 15): daily quality = 100 - 15/1 = 85.
    // Average 89.375; summed: 100 - (25 + 15) / 5 = 92.
    const report = buildPerformancePeriodReport({
      period: "week",
      start: "2026-12-06",
      today: "2026-12-13",
      snapshots: [
        snapshot(1, "2026-12-06", [managerDay({ score: 98.1, total: 4, completed: 4, commit: [4, 4], penalties: [{ key: "sla_exceeded", count: 1, rate: 25 }] })]),
        snapshot(2, "2026-12-07", [managerDay({ score: 95.4, total: 1, completed: 1, commit: [1, 1], penalties: [{ key: "unassigned", count: 1, rate: 15 }] })]),
      ],
    });
    const quality = component(report, "10", "closure_quality");
    assert.equal(quality.score, 92);
    assert.equal(quality.penaltyPoints, 40);
  });

  it("ranks only managers with enough scored days and gives a delta against the previous week", () => {
    // Manager 10: 3 days, commitments 8/10 each day, carry 2 points / 10 orders each day, quality 100.
    //   Summed: 24/30 = 80; carry 100*(1 - 6/30) = 80; quality 100.
    //   Score = 80*0.4615 + 80*0.3077 + 100*0.2308 = 36.92 + 24.616 + 23.08 = 84.616 -> 84.6.
    // Manager 20: 2 days only -> "insufficient data", not ranked.
    // Previous week (2026-11-29..12-05), v3 days 12-01..12-03, manager 10 commitments 6/10, carry
    //   4/10, quality 100 each day: 60 / 60 / 100 -> 60*0.4615 + 60*0.3077 + 23.08 = 69.232 -> 69.2.
    //   Delta = 84.6 - 69.2 = 15.4 (up).
    const day = (id, date, commitDone, points) => managerDay({ score: 70, total: 10, completed: commitDone, commit: [commitDone, 10], carryPoints: points });
    const snapshots = [
      snapshot(1, "2026-12-01", [day(1, "2026-12-01", 6, 4)]),
      snapshot(2, "2026-12-02", [day(2, "2026-12-02", 6, 4)]),
      snapshot(3, "2026-12-03", [day(3, "2026-12-03", 6, 4)]),
      snapshot(4, "2026-12-06", [day(4, "2026-12-06", 8, 2), managerDay({ key: "20", name: "Badr", score: 90, total: 5, completed: 5, commit: [5, 5] })]),
      snapshot(5, "2026-12-07", [day(5, "2026-12-07", 8, 2), managerDay({ key: "20", name: "Badr", score: 90, total: 5, completed: 5, commit: [5, 5] })]),
      snapshot(6, "2026-12-08", [day(6, "2026-12-08", 8, 2)]),
    ];
    const report = buildPerformancePeriodReport({ period: "week", start: "2026-12-06", snapshots, today: "2026-12-09" });
    const [first, second] = report.managers;
    assert.equal(first.managerKey, "10");
    assert.equal(first.score, 84.6);
    assert.equal(first.rank, 1);
    assert.equal(first.label, "on_track");
    assert.equal(first.previousScore, 69.2);
    assert.equal(first.delta, 15.4);
    assert.equal(first.deltaDirection, "up");
    assert.equal(second.managerKey, "20");
    assert.equal(second.sufficient, false);
    assert.equal(second.rank, null);
    assert.equal(second.label, "insufficient_data");
    assert.equal(second.delta, null);
    assert.equal(report.previous.start, "2026-11-29");
    assert.equal(report.previous.sufficient, true);
    // Days: 06-08 closed, 09 is today (pending), 10-12 in the future (pending).
    assert.deepEqual(report.days.map((item) => item.status), ["closed", "closed", "closed", "pending", "pending", "pending", "pending"]);
  });

  it("a month needs at least 10 scored days to rank", () => {
    const snapshots = Array.from({ length: 10 }, (_, index) => snapshot(index + 1, `2026-12-${String(index + 1).padStart(2, "0")}`, [
      managerDay({ score: 80, total: 1, completed: 1, commit: [1, 1] }),
      ...(index < 9 ? [managerDay({ key: "20", name: "Badr", score: 80, total: 1, completed: 1, commit: [1, 1] })] : []),
    ]));
    const report = buildPerformancePeriodReport({ period: "month", start: "2026-12-01", snapshots, today: "2026-12-20" });
    assert.equal(report.minScoredDays, 10);
    assert.equal(report.managers.find((item) => item.managerKey === "10").rank, 1);
    assert.equal(report.managers.find((item) => item.managerKey === "20").rank, null); // 9 days
    assert.equal(report.team.sufficient, true);
  });

  it("never mixes policy versions: a week spanning v2 and v3 aggregates v3 and lists the v2 days apart", () => {
    // Week 2026-11-29..12-05. 11-29 and 11-30 are v2; 12-01..12-03 are v3; today is 12-04.
    // v3 days: commitments 1/1, 0/1, 1/1 -> 2/3 = 66.67; carry 0, 1, 0 points over 3 orders -> 66.67;
    //   quality 100. Score = 66.67*0.4615 + 66.67*0.3077 + 100*0.2308 = 30.7682 + 20.5144 + 23.08 = 74.36 -> 74.4.
    // Mixing in the v2 days (each 1/1) would give commitments 4/5 instead: a different number.
    const v2Day = managerDay({ score: 100, total: 1, completed: 1, commit: [1, 1], v2: true });
    const snapshots = [
      snapshot(1, "2026-11-29", [v2Day], { version: 2 }),
      snapshot(2, "2026-11-30", [v2Day], { version: 2 }),
      snapshot(3, "2026-12-01", [managerDay({ score: 100, total: 1, completed: 1, commit: [1, 1] })]),
      snapshot(4, "2026-12-02", [managerDay({ score: 0, total: 1, completed: 0, commit: [0, 1], carryPoints: 1, carryEvidence: [{ reasonClass: "operational_reason", points: 1 }] })]),
      snapshot(5, "2026-12-03", [managerDay({ score: 100, total: 1, completed: 1, commit: [1, 1] })]),
    ];
    const report = buildPerformancePeriodReport({ period: "week", start: "2026-11-29", snapshots, today: "2026-12-04" });
    assert.equal(report.policyVersion, 3);
    assert.deepEqual(report.otherPolicyDays.map((item) => [item.date, item.policyVersion, item.managers[0].score]), [["2026-11-29", 2, 100], ["2026-11-30", 2, 100]]);
    const manager = report.managers[0];
    assert.equal(component(report, "10", "daily_commitment_execution").numerator, 2);
    assert.equal(component(report, "10", "daily_commitment_execution").denominator, 3);
    assert.equal(manager.score, 74.4);
    assert.equal(manager.scoredDays, 3);
    assert.equal(manager.rank, 1);
    assert.deepEqual(manager.carried, { customer: 0, operational: 1, noReason: 0, total: 1 });
    // The sparkline series keeps every date: v2 days carry their version and no v3 score.
    assert.deepEqual(manager.daily.map((point) => [point.date, point.policyVersion, point.score]), [
      ["2026-11-29", 2, null], ["2026-11-30", 2, null], ["2026-12-01", 3, 100], ["2026-12-02", 3, 0], ["2026-12-03", 3, 100], ["2026-12-04", null, null], ["2026-12-05", null, null],
    ]);
    // The previous week has no v3 day: no previous score and no delta.
    assert.equal(report.previous.teamScore, null);
    assert.equal(manager.delta, null);
    assert.equal(report.team.closedDays, 5);
  });

  it("reports gaps: a past day without a snapshot is not_closed, today and later are pending", () => {
    const snapshots = [snapshot(1, "2026-12-06", [managerDay({ score: 100, total: 1, completed: 1, commit: [1, 1] })])];
    const report = buildPerformancePeriodReport({ period: "week", start: "2026-12-06", snapshots, today: "2026-12-08" });
    assert.deepEqual(report.days.map((item) => [item.date, item.status, item.snapshotId]), [
      ["2026-12-06", "closed", 1], ["2026-12-07", "not_closed", null], ["2026-12-08", "pending", null],
      ["2026-12-09", "pending", null], ["2026-12-10", "pending", null], ["2026-12-11", "pending", null], ["2026-12-12", "pending", null],
    ]);
    assert.deepEqual(report.managers[0].daily.slice(0, 3).map((point) => [point.status, point.score]), [["closed", 100], ["not_closed", null], ["pending", null]]);
    assert.equal(report.team.closedDays, 1);
  });

  it("an empty period has no policy version, no managers and no score", () => {
    const report = buildPerformancePeriodReport({ period: "week", start: "2026-12-06", snapshots: [], today: "2026-12-20" });
    assert.equal(report.policyVersion, null);
    assert.deepEqual(report.managers, []);
    assert.equal(report.team.score, null);
    assert.equal(report.team.closedDays, 0);
    assert.equal(report.dayClose.notClosedDays, 7);
  });

  it("splits carried orders of v2 snapshots from the carry-forward list", () => {
    const v2 = managerDay({
      score: 50, total: 4, completed: 0, commit: [0, 4], v2: true,
      carryForward: [
        { outcome: "deferred", reasonCategory: "customer_deferred" },
        { outcome: "open", reasonCategory: "operational_reason" },
        { outcome: "awaiting_reason", reasonCategory: "awaiting_reason" },
        { outcome: "returned", reasonCategory: "" },
      ],
    });
    const report = buildPerformancePeriodReport({ period: "week", start: "2026-11-22", snapshots: [snapshot(1, "2026-11-22", [v2], { version: 2 })], today: "2026-12-01" });
    assert.equal(report.policyVersion, 2);
    assert.deepEqual(report.managers[0].carried, { customer: 1, operational: 1, noReason: 1, total: 3 });
    assert.equal(report.managers[0].components.some((item) => item.key === "carry_forward_discipline"), false);
  });

  it("a period of one real engine day reproduces that day's scores exactly", () => {
    const performance = buildDailyManagerPerformance({ operationalDate: OPERATIONAL_DATE, orders: performanceOrders });
    const row = { id: 1, operational_date: OPERATIONAL_DATE, report_version: 2, policy_json: performance.policy, performance_json: performance };
    const start = snapToPeriodStart("week", OPERATIONAL_DATE);
    const report = buildPerformancePeriodReport({ period: "week", start, snapshots: [row], today: "2099-01-01" });
    for (const manager of performance.managerPerformance) {
      const period = report.managers.find((item) => item.managerKey === manager.managerKey);
      assert.equal(period.score, manager.score, manager.managerKey);
      assert.deepEqual(
        period.components.map((item) => [item.key, item.score, item.appliedWeight, item.status]),
        manager.components.map((item) => [item.key, item.score, item.appliedWeight, item.status]),
        manager.managerKey,
      );
    }
  });

  it("never ranks the unowned bucket", () => {
    const days = ["2026-12-06", "2026-12-07", "2026-12-08"].map((date, index) => snapshot(index + 1, date, [
      managerDay({ key: "unowned", name: "Unowned", score: 100, total: 1, completed: 1, commit: [1, 1] }),
      managerDay({ score: 50, total: 2, completed: 1, commit: [1, 2] }),
    ]));
    const report = buildPerformancePeriodReport({ period: "week", start: "2026-12-06", snapshots: days, today: "2026-12-13" });
    assert.deepEqual(report.managers.map((item) => [item.managerKey, item.rank]), [["10", 1], ["unowned", null]]);
  });
});

describe("performance periods: day-close punctuality", () => {
  it("scores operations managers only; admin closes are counted apart", () => {
    // Week 2026-11-29..12-05, today 12-04. Deadline 22:00 Riyadh = 19:00Z.
    //   11-29 closed 17:00Z by Sara (ops) -> on time.
    //   11-30 no close -> not_closed.
    //   12-01 closed 18:30Z by Omar (ops) -> on time; a later close (20:00Z) does not count.
    //   12-02 closed 19:15Z by Omar -> late (22:15).
    //   12-03 closed 18:00Z by an admin -> on time, counted for nobody (otherClosedDays).
    //   12-04 today, 12-05 future -> pending.
    // Omar: 1 on time, 1 late -> 50. Sara: 1 on time -> 100.
    // Team: on-time days 3, late 1, not closed 1 -> 3 / 5 = 60.
    const closes = [
      { operational_date: "2026-11-29", created_at: "2026-11-29T17:00:00Z", created_by_user_id: 5, created_by_role: "operations_manager", created_by_name: "Sara" },
      { operational_date: "2026-12-01", created_at: "2026-12-01T18:30:00Z", created_by_user_id: 6, created_by_role: "operations_manager", created_by_name: "Omar" },
      { operational_date: "2026-12-01", created_at: "2026-12-01T20:00:00Z", created_by_user_id: 5, created_by_role: "operations_manager", created_by_name: "Sara" },
      { operational_date: "2026-12-02", created_at: "2026-12-02T19:15:00Z", created_by_user_id: 6, created_by_role: "operations_manager", created_by_name: "Omar" },
      { operational_date: "2026-12-03", created_at: "2026-12-03T18:00:00Z", created_by_user_id: 1, created_by_role: "admin", created_by_name: "Admin" },
    ];
    const report = buildPerformancePeriodReport({ period: "week", start: "2026-11-29", snapshots: [], closes, today: "2026-12-04" });
    const punctuality = report.dayClose;
    assert.deepEqual(punctuality.closers.map((row) => [row.name, row.onTime, row.late, row.score]), [["Sara", 1, 0, 100], ["Omar", 1, 1, 50]]);
    assert.equal(punctuality.onTimeDays, 3);
    assert.equal(punctuality.lateDays, 1);
    assert.equal(punctuality.notClosedDays, 1);
    assert.equal(punctuality.pendingDays, 2);
    assert.equal(punctuality.otherClosedDays, 1);
    assert.equal(punctuality.teamScore, 60);
    assert.deepEqual(punctuality.days.map((day) => day.status), ["on_time", "not_closed", "on_time", "late", "on_time", "pending", "pending"]);
    assert.equal(punctuality.days[3].closedAtRiyadh.time, "22:15");
  });
});
