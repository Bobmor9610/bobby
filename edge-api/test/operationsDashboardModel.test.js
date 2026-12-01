import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addDays,
  buildActionQueue,
  buildCommand,
  buildCounters,
  buildDayCloseSection,
  buildExecutive,
  buildFlow,
  buildTeams,
  buildTrends,
  DASHBOARD_POLICY,
  classifyDashboardOrders,
  createTeamResolver,
  points,
  rankCandidates,
  resolveDashboardAsOf,
  selectCategoryOrderIds,
  teamScoreFromManagers,
} from "../src/services/operationsDashboardModel.js";

const D = "2026-12-01";
// Riyadh is UTC+3 with no daylight saving time.
const at = (clock, date = D) => new Date(Date.parse(`${date}T${clock}:00+03:00`)).toISOString();
const daysBefore = (days, clock = "09:00") => at(clock, addDays(D, -days));

const technicians = [
  { id: "10", name: "Manager Ali", teamRole: "manager", managerTechnicianId: null },
  { id: "11", name: "Member Omar", teamRole: "member", managerTechnicianId: "10" },
  { id: "12", name: "Member Sami", teamRole: "member", managerTechnicianId: "11" },
  { id: "20", name: "Manager Huda", teamRole: "manager", managerTechnicianId: null },
];

let nextId = 1;
function order(fields = {}) {
  const id = fields.id ?? nextId++;
  return {
    id,
    external_order_id: `SO-${id}`,
    status: "scheduled",
    priority: "normal",
    source: "manual",
    scheduled_date: D,
    scheduled_time: "09:00",
    created_at: daysBefore(1),
    updated_at: at("08:00"),
    technician_id: 11,
    zamil_status: "",
    return_phase: "none",
    return_deadline: "",
    ...fields,
  };
}

function model(orders, clock) {
  const asOf = at(clock);
  const classified = classifyDashboardOrders({ operationalDate: D, asOf, orders, teamOf: createTeamResolver(technicians) });
  const context = { operationalDate: D, asOf };
  const ranked = rankCandidates(classified);
  return {
    asOf,
    classified,
    ranked,
    counters: Object.fromEntries(buildCounters(classified, context).map((counter) => [counter.key, counter])),
    queue: buildActionQueue(ranked, context),
    teams: buildTeams(classified, context),
    flow: buildFlow(classified, context),
    ids: (category, options = {}) => selectCategoryOrderIds(classified, { category, ...options }),
  };
}

describe("operations dashboard model: pickup milestone (13:00)", () => {
  const rows = () => [
    order({ id: 1 }), // non-Zamil, no signal
    order({ id: 2, provider_id: "zamil", closure_policy: "provider_otp", zamil_status: "Ready To Pickup" }),
    order({ id: 3, provider_id: "zamil", zamil_status: "Shipped" }),
    order({ id: 4, warehouse_received_at: at("08:30") }),
    order({ id: 5, work_started_at: at("10:00") }),
    order({ id: 6, status: "completed", completed_at: at("11:00") }),
  ];

  it("at 12:59 the orders are awaiting pickup (amber) and stay out of the queue", () => {
    const view = model(rows(), "12:59");
    assert.equal(view.counters.at_risk.phase, "awaiting_pickup");
    assert.equal(view.counters.at_risk.value, 2);
    assert.equal(view.counters.at_risk.severity, "warning");
    assert.equal(view.counters.at_risk.target.category, "awaiting_pickup");
    assert.deepEqual(view.ids("awaiting_pickup"), [1, 2]);
    assert.deepEqual(view.ids("at_risk"), []);
    assert.equal(view.queue.items.some((item) => item.category === "at_risk"), false);
  });

  it("at 13:00 the same orders are at risk, with the no-pickup-signal wording for non-Zamil", () => {
    const view = model(rows(), "13:00");
    assert.equal(view.counters.at_risk.phase, "at_risk");
    assert.equal(view.counters.at_risk.value, 2);
    assert.equal(view.counters.at_risk.severity, "critical");
    assert.deepEqual(view.counters.at_risk.breakdown, { zamilNotShipped: 1, noPickupSignal: 1 });
    assert.deepEqual(view.ids("at_risk"), [1, 2]);
    const nonZamil = view.queue.items.find((item) => item.orderId === 1);
    assert.equal(nonZamil.category, "at_risk");
    assert.equal(nonZamil.messageKey, "at_risk_no_pickup_signal");
    assert.match(nonZamil.textAr, /بلا إشارة استلام/);
    assert.doesNotMatch(nonZamil.textAr, /لم يُستلم/);
    assert.equal(nonZamil.ageUnits, 0);
    assert.equal(nonZamil.points, 3);
    assert.equal(view.queue.items.find((item) => item.orderId === 2).messageKey, "at_risk_zamil");
  });

  it("counts hours since 13:00 as the at-risk age", () => {
    const view = model([order({ id: 1 })], "15:30");
    assert.equal(view.queue.items[0].ageUnits, 2);
    assert.equal(view.queue.items[0].points, 9);
  });
});

describe("operations dashboard model: completion milestone (17:00)", () => {
  it("is not late at 16:59 and late at 17:00", () => {
    const rows = [order({ id: 1, work_started_at: at("10:00") }), order({ id: 2, status: "completed", completed_at: at("16:00") })];
    assert.equal(model(rows, "16:59").counters.late_execution.value, 0);
    const late = model(rows, "17:00");
    assert.equal(late.counters.late_execution.value, 1);
    assert.equal(late.counters.late_execution.severity, "critical");
    assert.deepEqual(late.ids("late_execution"), [1]);
  });

  it("does not count canceled or other-date orders", () => {
    const rows = [order({ id: 1, status: "canceled" }), order({ id: 2, scheduled_date: addDays(D, 1), work_started_at: at("10:00") })];
    assert.equal(model(rows, "18:00").counters.late_execution.value, 0);
  });
});

describe("operations dashboard model: Zamil returns", () => {
  const returnOrder = (id, deadline) => order({ id, scheduled_date: addDays(D, -10), updated_at: at("08:00"), work_started_at: at("08:00", addDays(D, -10)), status: "return_request", return_phase: "open", return_deadline: deadline });

  it("deadline yesterday is overdue, today and tomorrow are due soon, later is not counted", () => {
    const rows = [returnOrder(1, addDays(D, -1)), returnOrder(2, D), returnOrder(3, addDays(D, 1)), returnOrder(4, addDays(D, 2)), returnOrder(5, "")];
    const view = model(rows, "10:00");
    assert.equal(view.counters.zamil_return.value, 3);
    assert.equal(view.counters.zamil_return.breakdown.overdue.value, 1);
    assert.equal(view.counters.zamil_return.breakdown.dueSoon.value, 2);
    assert.equal(view.counters.zamil_return.breakdown.unknownDeadline, 1);
    assert.equal(view.counters.zamil_return.severity, "critical");
    assert.deepEqual(view.ids("return_overdue"), [1]);
    assert.deepEqual(view.ids("return_due_soon"), [2, 3]);
    const severities = Object.fromEntries(view.ranked.filter((item) => item.category === "zamil_return").map((item) => [item.orderId, [item.severity, item.units]]));
    // Overdue since the start of today: 10 hours, no full day yet.
    assert.deepEqual(severities, { 1: [3, 0], 2: [2, 0], 3: [1, 0] });
  });

  it("a Zamil return status without a local return phase is still an open return", () => {
    const view = model([order({ id: 1, zamil_status: "Return Request", return_deadline: addDays(D, -2) })], "10:00");
    assert.deepEqual(view.ids("return_overdue"), [1]);
  });

  it("a completed order is never an open return", () => {
    const view = model([order({ id: 1, status: "completed", completed_at: at("09:00"), return_phase: "open", return_deadline: addDays(D, -2) })], "10:00");
    assert.equal(view.counters.zamil_return.value, 0);
  });
});

describe("operations dashboard model: forgotten orders", () => {
  it("open with no change for 3 days, or scheduled before today and open", () => {
    const rows = [
      order({ id: 1, scheduled_date: addDays(D, 2), created_at: daysBefore(10), updated_at: daysBefore(3, "09:00") }),
      order({ id: 2, scheduled_date: addDays(D, 2), created_at: daysBefore(10), updated_at: daysBefore(2, "09:00") }),
      order({ id: 3, scheduled_date: addDays(D, -1), updated_at: at("08:00") }),
      order({ id: 4, scheduled_date: addDays(D, -1), status: "completed", completed_at: at("08:00") }),
      // An internal message 1 day ago keeps the order out of the inactivity rule.
      order({ id: 5, scheduled_date: addDays(D, 2), created_at: daysBefore(10), updated_at: daysBefore(5), last_message_at: daysBefore(1) }),
    ];
    const view = model(rows, "10:00");
    assert.deepEqual(view.ids("forgotten"), [1, 3]);
    const inactive = view.ranked.find((item) => item.orderId === 1 && item.category === "forgotten");
    assert.equal(inactive.detail.basis, "inactive");
    assert.equal(inactive.detail.inactiveDays, 3);
    const pastSchedule = view.ranked.find((item) => item.orderId === 3 && item.category === "forgotten");
    assert.equal(pastSchedule.detail.basis, "past_schedule");
    assert.equal(pastSchedule.detail.daysPastSchedule, 1);
    assert.match(view.queue.items.find((item) => item.orderId === 3).textAr, /ما زال مفتوحاً/);
  });

  it("an order with no appointment is worded by its creation, never as scheduled", () => {
    const view = model([order({ id: 1, scheduled_date: null, preferred_date: null, created_at: at("23:00", addDays(D, -1)), updated_at: at("23:00", addDays(D, -1)) })], "00:00");
    const item = view.queue.items.find((row) => row.category === "forgotten");
    assert.equal(item.messageKey, "forgotten_unscheduled");
    assert.match(item.textAr, /بلا موعد/);
    assert.doesNotMatch(item.textEn, /scheduled/);
  });

  it("an order both late and forgotten appears once, under its highest-ranked reason", () => {
    // Scheduled today, untouched for 5 days: at 19:00 late = 3 x (1 + 2 h) = 9 and
    // forgotten = 3 x (1 + 2 days since the 3-day mark) = 9. Equal points: category order wins.
    const rows = [order({ id: 7, created_at: daysBefore(6, "19:00"), updated_at: daysBefore(5, "19:00"), technician_id: 11 })];
    const view = model(rows, "19:00");
    assert.equal(view.counters.late_execution.value, 1);
    assert.equal(view.counters.forgotten.value, 1);
    assert.equal(view.queue.items.length, 1);
    assert.equal(view.queue.total, 1);
    assert.equal(view.queue.items[0].category, "late_execution");
    assert.equal(view.queue.items[0].points, 9);
    assert.deepEqual(view.queue.items[0].reasons, ["late_execution", "forgotten", "at_risk"]);
  });

  it("a longer-forgotten order takes the order's single row when it outranks lateness", () => {
    const rows = [order({ id: 8, created_at: daysBefore(20), updated_at: daysBefore(10, "19:00") })];
    const view = model(rows, "19:00");
    assert.equal(view.queue.items.length, 1);
    assert.equal(view.queue.items[0].category, "forgotten");
    assert.equal(view.queue.items[0].points, 21);
  });
});

describe("operations dashboard model: emergencies and unassigned", () => {
  it("counts a same-day emergency with no technician in both categories", () => {
    const rows = [
      order({ id: 1, priority: "urgent", scheduled_date: null, created_at: at("09:00"), technician_id: null }),
      order({ id: 2, priority: "urgent", scheduled_date: null, created_at: daysBefore(1), technician_id: 11, updated_at: at("08:00") }),
      order({ id: 3, technician_id: null }),
    ];
    const view = model(rows, "11:30");
    assert.deepEqual(view.ids("open_emergency"), [1]);
    assert.deepEqual(view.ids("unassigned_today"), [1, 3]);
    const emergency = view.ranked.find((item) => item.orderId === 1 && item.category === "open_emergency");
    assert.equal(emergency.units, 2);
    // Order 3 was created yesterday: it entered today's unassigned scope at 00:00.
    const unassigned = view.ranked.find((item) => item.orderId === 3 && item.category === "unassigned_today");
    assert.equal(unassigned.units, 11);
    assert.equal(points(unassigned), 2 * 7);
  });
});

describe("operations dashboard model: ranking", () => {
  it("owner problems first; points = severity x (1 + age units capped at 6)", () => {
    const rows = [
      // late with 2 units = 9
      order({ id: 1, work_started_at: at("09:00") }),
      // overdue return with 1 unit = 6 (deadline two days ago: overdue since yesterday 00:00)
      order({ id: 2, scheduled_date: addDays(D, 5), created_at: daysBefore(1), updated_at: at("08:00"), status: "return_request", return_phase: "open", return_deadline: addDays(D, -2) }),
      // forgotten for longer: 3 x (1 + 4) = 15
      order({ id: 3, scheduled_date: addDays(D, -5), updated_at: at("08:00"), work_started_at: at("08:00", addDays(D, -5)) }),
      // group 1: unassigned today for 19 h -> 2 x 7 = 14 but ranks after every owner problem
      order({ id: 4, technician_id: null, work_started_at: at("09:00") }),
    ];
    const view = model(rows, "19:00");
    const summary = view.queue.items.map((item) => [item.orderId, item.category, item.points]);
    assert.deepEqual(summary, [
      [3, "forgotten", 15],
      // Same points, category and event time: the lower order id first.
      [1, "late_execution", 9],
      [4, "late_execution", 9],
      [2, "zamil_return", 6],
    ]);
  });

  it("breaks ties by category order, then the oldest event, then the order id", () => {
    const rows = [
      order({ id: 31, scheduled_date: addDays(D, -1), updated_at: at("08:00") }),
      order({ id: 30, scheduled_date: addDays(D, -1), updated_at: at("08:00") }),
      order({ id: 29, scheduled_date: addDays(D, 3), created_at: daysBefore(9), updated_at: daysBefore(3, "07:00") }),
    ];
    // All forgotten with 0 full days of age (3 points). Events: 29 became inactive at 07:00 today
    // (+3 days), 30/31 passed their schedule at 00:00 today: the older event first, then id.
    const view = model(rows, "09:00");
    assert.deepEqual(view.queue.items.map((item) => item.orderId), [30, 31, 29]);
  });

  it("every queue row carries the exact reference its sentence starts with", () => {
    const rows = [
      order({ id: 31, scheduled_date: addDays(D, -5) }),
      order({ id: 32, external_order_id: "", request_number: "REQ-32", scheduled_date: addDays(D, -5) }),
      order({ id: 33, external_order_id: "", external_work_order_id: "WO-33", scheduled_date: addDays(D, -5) }),
      order({ id: 34, external_order_id: "", scheduled_date: addDays(D, -5) }),
    ];
    const view = model(rows, "18:00");
    const byId = new Map(view.queue.items.map((item) => [item.orderId, item]));
    assert.deepEqual([31, 32, 33, 34].map((id) => byId.get(id).reference), ["SO-31", "REQ-32", "WO-33", "#34"]);
    for (const item of view.queue.items) {
      assert.ok(item.textAr.startsWith(`${item.reference}:`), item.textAr);
      assert.ok(item.textEn.startsWith(`${item.reference}:`), item.textEn);
    }
    assert.equal(byId.get(33).woId, "WO-33");
  });

  it("returns the full ranked queue, one row per order, with the total", () => {
    const rows = Array.from({ length: 14 }, (_, index) => order({ id: 100 + index, technician_id: null }));
    const view = model(rows, "18:00");
    assert.equal(view.queue.items.length, 14);
    assert.equal(view.queue.total, 14);
    assert.equal(new Set(view.queue.items.map((item) => item.orderId)).size, 14);
    assert.deepEqual(view.queue.items.map((item) => item.rank), Array.from({ length: 14 }, (_, index) => index + 1));
  });

  it("caps the queue at the safety limit while the total stays complete", () => {
    const rows = Array.from({ length: 205 }, (_, index) => order({ id: 1000 + index, technician_id: null }));
    const view = model(rows, "18:00");
    assert.equal(DASHBOARD_POLICY.actionQueueLimit, 200);
    assert.equal(view.queue.items.length, 200);
    assert.equal(view.queue.total, 205);
  });

  it("action_needed lists exactly the orders of the queue", () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, index) => order({ id: 200 + index, technician_id: null })),
      order({ id: 300, technician_id: 10, status: "completed", completed_at: at("12:00") }),
      order({ id: 301, technician_id: 10, archived_at: at("07:00") }),
    ];
    const view = model(rows, "18:00");
    const ids = view.ids("action_needed");
    assert.deepEqual(ids, [...view.queue.items.map((item) => item.orderId)].sort((a, b) => a - b));
    assert.equal(ids.length, view.queue.total);
    assert.ok(!ids.includes(300) && !ids.includes(301));
  });
});

describe("operations dashboard model: teams, archive and flow", () => {
  it("maps each order to the technician's manager or to the top-level manager himself", () => {
    const teamOf = createTeamResolver(technicians);
    assert.equal(teamOf("10").teamKey, "10");
    assert.equal(teamOf("11").teamKey, "10");
    assert.equal(teamOf("11").managerName, "Manager Ali");
    // A manager that is not a top-level manager: the stored manager id, no verified name.
    assert.deepEqual(teamOf("12"), { teamKey: "11", managerTechnicianId: 11, managerName: "Manager 11" });
    assert.equal(teamOf("").teamKey, "unowned");
    assert.equal(teamOf("999").teamKey, "unowned");
  });

  it("builds team cards including the manager's own orders, unowned last", () => {
    const rows = [
      order({ id: 1, technician_id: 10 }),
      order({ id: 2, technician_id: 11, status: "completed", completed_at: at("12:00") }),
      order({ id: 3, technician_id: 20, warehouse_received_at: at("09:00") }),
      order({ id: 4, technician_id: null }),
    ];
    const view = model(rows, "17:30");
    assert.deepEqual(view.teams.map((team) => [team.teamKey, team.orders, team.completed, team.atRisk, team.noPickupSignal, team.late]), [
      ["10", 2, 1, 1, 1, 1],
      ["20", 1, 0, 0, 0, 1],
      ["unowned", 1, 0, 1, 1, 1],
    ]);
    assert.deepEqual(view.teams[0].targets.late, { kind: "orders", category: "late_execution", date: D, asOf: view.asOf, team: "10" });
    assert.deepEqual(view.ids("day_orders", { team: "10" }), [1, 2]);
    for (const team of view.teams) assert.equal(view.ids("day_orders", { team: team.teamKey }).length, team.orders, `team ${team.teamKey} day_orders`);
    assert.deepEqual(view.ids("late_execution", { team: "unowned" }), [4]);
  });

  it("skips archived orders in every count", () => {
    const rows = [order({ id: 1, archived_at: at("07:00"), technician_id: null, priority: "urgent", created_at: at("06:00") })];
    const view = model(rows, "18:00");
    assert.ok(Object.values(view.counters).every((counter) => counter.value === 0));
    assert.equal(view.queue.items.length, 0);
    assert.equal(view.teams.length, 0);
    assert.equal(view.flow.hours.reduce((sum, hour) => sum + hour.planned, 0), 0);
  });

  it("counts planned, started and completed orders by Riyadh hour", () => {
    const rows = [
      order({ id: 1, scheduled_time: "09:00", work_started_at: at("09:40"), status: "completed", completed_at: at("11:05") }),
      order({ id: 2, scheduled_time: "14:30" }),
      order({ id: 3, scheduled_time: "" }),
      order({ id: 4, scheduled_time: "10:00", status: "canceled" }),
    ];
    const view = model(rows, "12:00");
    assert.equal(view.flow.hours[9].planned, 1);
    assert.equal(view.flow.hours[9].started, 1);
    assert.equal(view.flow.hours[11].completed, 1);
    assert.equal(view.flow.hours[14].planned, 1);
    assert.equal(view.flow.hours[10].planned, 0);
    assert.equal(view.flow.unscheduledTime.planned, 1);
    assert.equal(view.flow.currentHour, 12);
    assert.deepEqual(view.ids("planned_hour", { hour: 14 }), [2]);
    assert.deepEqual(view.flow.hours[14].targets.planned, { kind: "orders", category: "planned_hour", date: D, asOf: view.asOf, hour: 14 });
  });

  it("every counter carries a target with the category, date and asOf", () => {
    const view = model([order({ id: 1 })], "10:00");
    for (const counter of Object.values(view.counters)) {
      assert.equal(counter.target.kind, "orders");
      assert.equal(counter.target.date, D);
      assert.equal(counter.target.asOf, view.asOf);
      assert.ok(counter.target.category);
    }
  });
});

describe("operations dashboard model: command, close, trends, executive", () => {
  it("rates sync freshness at 30 and 90 minutes", () => {
    const state = (minutesAgo) => buildCommand({ operationalDate: D, asOf: at("12:00"), lastSuccessfulSyncAt: new Date(Date.parse(at("12:00")) - minutesAgo * 60000).toISOString() }).syncState;
    assert.equal(state(29), "fresh");
    assert.equal(state(30), "late");
    assert.equal(state(89), "late");
    assert.equal(state(90), "needs_review");
    assert.equal(buildCommand({ operationalDate: D, asOf: at("12:00") }).syncState, "unknown");
  });

  it("counts down to 22:00 and turns to close-due until the day is closed", () => {
    assert.equal(buildCommand({ operationalDate: D, asOf: at("21:00") }).minutesToClose, 60);
    assert.equal(buildCommand({ operationalDate: D, asOf: at("22:00") }).closeState, "close_due");
    const closed = buildCommand({ operationalDate: D, asOf: at("22:30"), dayClose: { status: "on_time", closedAt: at("21:50") } });
    assert.equal(closed.closeState, "closed");
    assert.equal(closed.closedAt, at("21:50"));
  });

  it("reports awaiting reason, open follow-ups and the close state", () => {
    const section = buildDayCloseSection({ operationalDate: D, dayClose: { status: "late", closedAt: at("22:10") }, awaitingReason: 2, actionItems: [{ status: "open" }, { status: "done" }, { status: "open" }] });
    assert.equal(section.state, "closed_late");
    assert.equal(section.awaitingReason, 2);
    assert.equal(section.openFollowUps, 2);
    assert.equal(buildDayCloseSection({ operationalDate: D }).openFollowUps, null);
  });

  it("builds 7/30-day trends from snapshots, the live day, and unavailable days", () => {
    const snapshots = [
      { id: 5, operational_date: addDays(D, -1), workload: { total: 10, carryForward: 2, outcomes: { completed: 8 }, reasons: { awaitingReason: 1, customerDeferred: 1 } }, summary_json: { returnOpen: 3, returnOverdue: 1 } },
      { id: 4, operational_date: addDays(D, -1), workload: { total: 99, carryForward: 0, outcomes: { completed: 99 } } },
      { id: 3, operational_date: addDays(D, -2), summary_json: { total: 4, completed: 3, open: 1 } },
    ];
    const trendOrders = [
      // Riyadh: one order carried three days counts once; one completed a day late.
      { id: 1, city: "Riyadh", status: "scheduled", scheduled_date: addDays(D, -3) },
      { id: 2, city: "Riyadh", status: "completed", scheduled_date: addDays(D, -2), completed_at: at("10:00", addDays(D, -1)) },
      // Not late: completed on its day, canceled, today's open order, archived.
      { id: 3, city: "Riyadh", status: "completed", scheduled_date: addDays(D, -2), completed_at: at("21:00", addDays(D, -2)) },
      { id: 4, city: "Jeddah", status: "canceled", scheduled_date: addDays(D, -2) },
      { id: 5, city: "Jeddah", status: "scheduled", scheduled_date: D },
      { id: 6, city: "Jeddah", status: "scheduled", scheduled_date: addDays(D, -1), archived_at: at("08:00") },
      { id: 7, city: "Jeddah", status: "scheduled", scheduled_date: addDays(D, -1) },
      // Outside the 7-day window, inside the 30-day one.
      { id: 8, city: "Dammam", status: "scheduled", scheduled_date: addDays(D, -20) },
    ];
    const trends = buildTrends({ operationalDate: D, snapshots, trendOrders, liveWorkload: { total: 5, carryForward: 1, outcomes: { completed: 4 }, reasons: {} } });
    assert.equal(trends.points.length, 30);
    assert.equal(trends.points.at(-1).source, "live");
    assert.equal(trends.points.at(-2).source, "snapshot");
    assert.equal(trends.points.at(-3).source, "snapshot_summary");
    assert.equal(trends.points.at(-4).source, "unavailable");
    assert.equal(trends.points.at(-4).total, null);
    const week = trends.windows[7];
    assert.equal(week.daysAvailable, 3);
    assert.deepEqual(week.completion, { numerator: 15, denominator: 19, value: 78.9 });
    assert.deepEqual(week.carryForward, { numerator: 4, denominator: 19, value: 21.1 });
    assert.deepEqual(week.carryForwardReasons, [{ key: "awaiting_reason", value: 1 }, { key: "customer_deferred", value: 1 }]);
    assert.deepEqual(week.delayedCities, [{ city: "Riyadh", lateOrders: 2 }, { city: "Jeddah", lateOrders: 1 }]);
    assert.deepEqual(trends.windows[30].delayedCities, [{ city: "Riyadh", lateOrders: 2 }, { city: "Dammam", lateOrders: 1 }, { city: "Jeddah", lateOrders: 1 }]);
    assert.deepEqual(week.returns.at(-2), { date: addDays(D, -1), open: 3, overdue: 1 });
    assert.deepEqual(buildTrends({ operationalDate: D, snapshots: [] }).windows[30].completion, { numerator: 0, denominator: 0, value: null });
    assert.equal(buildTrends({ operationalDate: D, snapshots: [] }).windows[7].delayedCities, null);
  });

  it("weights the team score by each scored team manager's workload, without unowned or insufficient data", () => {
    assert.deepEqual(teamScoreFromManagers([
      { managerKey: "10", score: 80, label: "on_track", workload: { total: 30 } },
      { managerKey: "20", score: 60, label: "watch", workload: { total: 10 } },
      { managerKey: "30", score: null, label: "insufficient_data", workload: { total: 50 } },
      { managerKey: "unowned", score: 10, label: "intervention_required", workload: { total: 100 } },
      { managerKey: "40", score: 20, label: "insufficient_data", workload: { total: 3 } },
    ]), { score: 75, sample: 40, managersScored: 2, rule: "workload_weighted_team_managers" });
    assert.deepEqual(teamScoreFromManagers([{ managerKey: "unowned", score: 50, label: "watch", workload: { total: 9 } }]),
      { score: null, sample: 0, managersScored: 0, rule: "workload_weighted_team_managers" });
  });

  it("the executive card shows the first three distinct categories and the worst live state", () => {
    const rows = [
      order({ id: 1, work_started_at: at("09:00") }),
      order({ id: 2, scheduled_date: addDays(D, -4), updated_at: at("08:00"), work_started_at: at("08:00", addDays(D, -4)) }),
      order({ id: 3, technician_id: null }),
      order({ id: 4, priority: "urgent", scheduled_date: null, created_at: at("10:00"), work_started_at: at("10:10") }),
    ];
    const view = model(rows, "18:00");
    const executive = buildExecutive({ operationalDate: D, asOf: view.asOf, ranked: view.ranked, counters: Object.values(view.counters) });
    assert.equal(executive.status, "needs_intervention");
    assert.deepEqual(executive.topCategories.map((item) => [item.key, item.value]), [["forgotten", 1], ["late_execution", 3], ["at_risk", 1]]);
    assert.equal(executive.topCategories.find((item) => item.key === "at_risk").phase, "at_risk");
    assert.equal(buildExecutive({ operationalDate: D, asOf: view.asOf, ranked: [], counters: [] }).status, "stable");
    assert.equal(buildExecutive({ operationalDate: D, asOf: view.asOf, ranked: [], counters: [], ordersAvailable: false }).status, "incomplete");
  });

  it("measures a past date at the end of that day and today at the request instant", () => {
    assert.equal(resolveDashboardAsOf(addDays(D, -1), Date.parse(at("10:00"))), new Date(Date.parse(at("00:00")) - 1).toISOString());
    assert.equal(resolveDashboardAsOf(D, Date.parse(at("10:00"))), at("10:00"));
  });
});

describe("operations dashboard model: every number equals the list behind it", () => {
  const rows = [
    order({ id: 1, technician_id: 10 }),
    order({ id: 2, technician_id: 11, status: "completed", completed_at: at("12:00"), work_started_at: at("10:00") }),
    // Carried from yesterday and completed today: in completed_today, not in the card's "done".
    order({ id: 3, technician_id: 11, scheduled_date: addDays(D, -1), status: "completed", completed_at: at("11:00") }),
    order({ id: 4, technician_id: null, priority: "urgent", scheduled_date: null, created_at: at("09:00") }),
    order({ id: 5, technician_id: 20, provider_id: "zamil", zamil_status: "Ready To Pickup", scheduled_time: "" }),
    order({ id: 6, technician_id: 12, scheduled_date: addDays(D, -3), updated_at: daysBefore(4) }),
    order({ id: 7, status: "return_request", return_phase: "open", return_deadline: addDays(D, -1), scheduled_date: addDays(D, 4) }),
    order({ id: 8, status: "return_request", return_phase: "open", return_deadline: D, scheduled_date: addDays(D, 4) }),
    order({ id: 9, technician_id: 11, scheduled_time: "14:00", work_started_at: at("14:20") }),
    order({ id: 10, archived_at: at("07:00") }),
  ];

  for (const clock of ["12:59", "13:00", "17:00", "21:00"]) {
    it(`counters, team cards and flow cells match their targets at ${clock}`, () => {
      const view = model(rows, clock);
      const listed = (target) => selectCategoryOrderIds(view.classified, { category: target.category, team: target.team ?? null, hour: target.hour ?? null }).length;
      let checked = 0;
      for (const counter of Object.values(view.counters)) {
        assert.equal(counter.value, listed(counter.target), `counter ${counter.key}`);
        for (const [name, part] of Object.entries(counter.breakdown || {})) {
          if (part?.target) { assert.equal(part.value, listed(part.target), `${counter.key}.${name}`); checked += 1; }
        }
        checked += 1;
      }
      const cardFields = { orders: "orders", completed: "completed", atRisk: "atRisk", noPickupSignal: "noPickupSignal", late: "late" };
      for (const team of view.teams) {
        for (const [field, key] of Object.entries(cardFields)) {
          assert.equal(team[field], listed(team.targets[key]), `team ${team.teamKey}.${field}`);
          checked += 1;
        }
      }
      for (const cell of view.flow.hours) {
        for (const field of ["planned", "started", "completed"]) {
          assert.equal(cell[field], listed(cell.targets[field]), `hour ${cell.hour}.${field}`);
          checked += 1;
        }
      }
      assert.equal(view.flow.unscheduledTime.planned, listed(view.flow.unscheduledTime.target));
      // The "do now" queue and its list: same order set, same count.
      assert.equal(view.queue.total, listed({ category: "action_needed" }));
      assert.equal(view.queue.items.length, view.queue.total);
      assert.ok(checked > 80);
    });
  }

  it("the team card's done excludes a carried order completed today", () => {
    const view = model(rows, "13:00");
    assert.equal(view.teams.find((team) => team.teamKey === "10").completed, 1);
    assert.deepEqual(view.ids("completed_today", { team: "10" }), [2, 3]);
    assert.deepEqual(view.ids("day_completed", { team: "10" }), [2]);
  });
});
