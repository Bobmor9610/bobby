import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDayCloseReport, riyadhToday } from "../src/services/dailyDayClose.js";

// Policy v3, section 4: the first end-of-day snapshot of D, on time before 22:00 Riyadh.
const row = (date, createdAt, id, name, role = "operations_manager") => ({ operational_date: date, created_at: createdAt, created_by_user_id: id, created_by_name: name, created_by_role: role });

describe("day close", () => {
  it("reports on_time before 22:00 Riyadh and late from 22:00", () => {
    const onTime = buildDayCloseReport({ operationalDate: "2026-11-29", today: "2026-11-29", closes: [row("2026-11-29", "2026-11-29T18:59:59Z", 5, "Sara")] });
    assert.equal(onTime.dayClose.status, "on_time");
    assert.deepEqual(onTime.dayClose.closedAtRiyadh, { date: "2026-11-29", time: "21:59" });
    assert.deepEqual(onTime.dayClose.closedBy, { id: 5, name: "Sara", role: "operations_manager" });
    const late = buildDayCloseReport({ operationalDate: "2026-11-29", today: "2026-11-29", closes: [row("2026-11-29", "2026-11-29T19:30:00Z", 5, "Sara")] });
    assert.equal(late.dayClose.status, "late");
    assert.equal(late.dayClose.closedAtRiyadh.time, "22:30");
  });

  it("uses the first snapshot of the day, not a later re-close", () => {
    const report = buildDayCloseReport({ operationalDate: "2026-11-29", today: "2026-11-29", closes: [
      row("2026-11-29", "2026-11-29T20:00:00Z", 6, "Omar"),
      row("2026-11-29", "2026-11-29T15:00:00Z", 5, "Sara"),
    ] });
    assert.equal(report.dayClose.status, "on_time");
    assert.equal(report.dayClose.closedBy.id, 5);
  });

  it("reports not_closed for a past day and pending for today without a snapshot", () => {
    assert.equal(buildDayCloseReport({ operationalDate: "2026-11-29", today: "2026-11-30", closes: [] }).dayClose.status, "not_closed");
    const today = buildDayCloseReport({ operationalDate: "2026-11-29", today: "2026-11-29", closes: [] });
    assert.equal(today.dayClose.status, "pending");
    assert.equal(today.dayClose.closedBy, null);
  });

  it("scores seven days of punctuality for two closers and keeps not-closed days apart", () => {
    const { closePunctuality } = buildDayCloseReport({ operationalDate: "2026-11-29", today: "2026-11-29", closes: [
      row("2026-11-23", "2026-11-23T18:30:00Z", 5, "Sara"), // 21:30 on time
      row("2026-11-23", "2026-11-23T20:00:00Z", 6, "Omar"), // later re-close, ignored
      row("2026-11-24", "2026-11-24T19:00:00Z", 6, "Omar"), // 22:00 late
      // 2026-11-25: no snapshot -> not_closed
      row("2026-11-26", "2026-11-26T10:00:00Z", 5, "Sara"), // 13:00 on time
      row("2026-11-27", "2026-11-28T06:15:00Z", 5, "Sara"), // next day 09:15 late
      row("2026-11-28", "2026-11-28T18:59:59Z", 6, "Omar"), // 21:59 on time
      // 2026-11-29 (today): no snapshot -> pending, not counted
    ] });
    assert.equal(closePunctuality.fromDate, "2026-11-23");
    assert.equal(closePunctuality.toDate, "2026-11-29");
    assert.deepEqual(closePunctuality.days.map((day) => day.status), ["on_time", "late", "not_closed", "on_time", "late", "on_time", "pending"]);
    assert.deepEqual(closePunctuality.days[4].closedAtRiyadh, { date: "2026-11-28", time: "09:15" });
    // Sara: 2 on time / 3 = 66.7; Omar: 1 on time / 2 = 50
    assert.deepEqual(closePunctuality.closers.map(({ userId, name, onTime, late, score }) => ({ userId, name, onTime, late, score })), [
      { userId: 5, name: "Sara", onTime: 2, late: 1, score: 66.7 },
      { userId: 6, name: "Omar", onTime: 1, late: 1, score: 50 },
    ]);
    assert.equal(closePunctuality.notClosedDays, 1);
    assert.equal(closePunctuality.pendingDays, 1);
  });

  it("scores only operations managers; an admin close keeps its badge but counts for no one", () => {
    const closes = [
      row("2026-11-23", "2026-11-23T15:00:00Z", 5, "Sara"), // on time
      row("2026-11-24", "2026-11-24T19:10:00Z", 6, "Omar"), // 22:10 late
      row("2026-11-25", "2026-11-25T16:00:00Z", 1, "Admin", "admin"), // on time, admin: not scored
      row("2026-11-26", "2026-11-26T20:00:00Z", 1, "Admin", "admin"), // 23:00 late, admin: not scored
      row("2026-11-27", "2026-11-27T17:00:00Z", 6, "Omar"), // on time
      // 2026-11-28: not closed
      row("2026-11-29", "2026-11-29T19:45:00Z", 1, "Admin", "admin"), // D: late 22:45 by admin
    ];
    const report = buildDayCloseReport({ operationalDate: "2026-11-29", today: "2026-11-30", closes });
    assert.equal(report.dayClose.status, "late");
    assert.equal(report.dayClose.closedAtRiyadh.time, "22:45");
    assert.deepEqual(report.dayClose.closedBy, { id: 1, name: "Admin", role: "admin" });
    const { closePunctuality } = report;
    // Sara 1/1 = 100; Omar 1 on time / 2 = 50; Admin absent.
    assert.deepEqual(closePunctuality.closers.map(({ userId, onTime, late, score }) => ({ userId, onTime, late, score })), [
      { userId: 5, onTime: 1, late: 0, score: 100 },
      { userId: 6, onTime: 1, late: 1, score: 50 },
    ]);
    assert.equal(closePunctuality.otherClosedDays, 3);
    assert.equal(closePunctuality.notClosedDays, 1);
    assert.equal(closePunctuality.pendingDays, 0);
  });

  it("derives today in Riyadh", () => {
    assert.equal(riyadhToday(new Date("2026-11-29T20:59:00Z")), "2026-11-29");
    assert.equal(riyadhToday(new Date("2026-11-29T21:00:00Z")), "2026-11-30");
  });
});
