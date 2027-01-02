import test from "node:test";
import assert from "node:assert/strict";

import { haversineKm, parseWorkWindow, planDays, suggestWorkPlan } from "../src/services/workPlanSuggest.js";

const SAT = "2027-01-02";
const line = (unplanned, code = "split") => ({ code, unplanned });
const site = (id, lines, extra = {}) => ({
  id, areaId: 1, latitude: null, longitude: null, workWindow: null, ready: true, blocked: false, lines, ...extra,
});
const team = (id, extra = {}) => ({
  id, managerTechnicianId: 100 + id, capacities: { split: 4, window: 7 }, load: {}, ...extra,
});
const input = (sites, teams, extra = {}) => ({ today: SAT, targetDate: "2027-03-01", sites, teams, ...extra });
const run = (data, options = {}) => suggestWorkPlan(data, { fromDate: SAT, ...options });
const brief = (items) => items.map((i) => [i.siteId, i.teamId, i.equipmentTypeCode, i.workDate, i.qty]);
// About 0.009 degrees of latitude per kilometre.
const at = (km) => ({ latitude: 24.7 + km * 0.009, longitude: 46.7 });

test("work plan suggest: haversine distance, unknown coordinates give null", () => {
  assert.equal(haversineKm(at(0), at(0)), 0);
  assert.ok(Math.abs(haversineKm(at(0), at(3)) - 3) < 0.05);
  assert.equal(haversineKm(at(0), { latitude: null, longitude: null }), null);
  assert.equal(haversineKm(null, at(0)), null);
});

test("work plan suggest: work windows, Arabic-Indic digits and unreadable text", () => {
  assert.deepEqual(parseWorkWindow("14:00–20:00"), { fraction: 0.6 });
  assert.deepEqual(parseWorkWindow(" 14:00 - 20:00 "), { fraction: 0.6 });
  assert.deepEqual(parseWorkWindow("١٤:٠٠–٢٠:٠٠"), { fraction: 0.6 });
  assert.deepEqual(parseWorkWindow("06:00-22:00"), { fraction: 1 });
  for (const text of ["بعد الظهر", "", null, undefined, "20:00-14:00", "25:00-26:00", "14:00-14:00"]) {
    assert.deepEqual(parseWorkWindow(text), { fraction: 1 }, String(text));
  }
});

test("work plan suggest: plan days skip Friday unless included", () => {
  assert.deepEqual(planDays(SAT, 7, false),
    ["2027-01-02", "2027-01-03", "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07"]);
  assert.equal(planDays(SAT, 7, true).at(-1), "2027-01-08");
  assert.deepEqual(planDays("2027-01-08", 2, false), ["2027-01-09"]);
  assert.equal(planDays(SAT, undefined, false).length, 6);
});

test("work plan suggest: 12 units at 4 a day fill Saturday to Monday", () => {
  const data = input([site(1, [line(12)])], [team(1)]);
  const result = run(data, { days: 7 });
  assert.deepEqual(brief(result.items), [
    [1, 1, "split", "2027-01-02", 4],
    [1, 1, "split", "2027-01-03", 4],
    [1, 1, "split", "2027-01-04", 4],
  ]);
  assert.deepEqual(result.unplacedSiteIds, []);
  assert.equal(data.sites[0].lines[0].unplanned, 12, "the input is not mutated");
});

test("work plan suggest: Friday is used only with includeFriday", () => {
  const data = input([site(1, [line(8)])], [team(1)]);
  const options = { fromDate: "2027-01-07", days: 3 };
  assert.deepEqual(run(data, options).items.map((i) => i.workDate), ["2027-01-07", "2027-01-09"]);
  assert.deepEqual(run(data, { ...options, includeFriday: true }).items.map((i) => i.workDate),
    ["2027-01-07", "2027-01-08"]);
});

test("work plan suggest: existing load leaves only the rest of the day", () => {
  const data = input([site(1, [line(12)])], [team(1, { load: { [SAT]: 0.5 } }), team(2, { load: { [SAT]: 1.25 } })]);
  assert.deepEqual(brief(run(data, { days: 1 }).items), [[1, 1, "split", SAT, 2]]);
});

test("work plan suggest: not-ready sites come after ready ones and no site is added", () => {
  const data = input([site(1, [line(4)], { ready: false }), site(2, [line(4)], { areaId: 9 })], [team(1)]);
  assert.deepEqual(run(data, { days: 2 }).items.map((i) => [i.siteId, i.workDate]),
    [[2, "2027-01-02"], [1, "2027-01-03"]]);
});

test("work plan suggest: nearby sites share a team-day, far ones do not", () => {
  const data = input([
    site(1, [line(1)], at(0)),
    site(2, [line(1)], at(40)),
    site(3, [line(1)]),
    site(4, [line(1)], at(3)),
  ], [team(1)]);
  const firstDay = run(data, { days: 1 }).items.map((i) => i.siteId);
  assert.deepEqual(firstDay, [1, 4, 3]);
});

test("work plan suggest: a big site is split across two teams on one day", () => {
  const result = run(input([site(1, [line(35)])], [team(2), team(1)]), { days: 1 });
  assert.deepEqual(brief(result.items), [[1, 1, "split", SAT, 4], [1, 2, "split", SAT, 4]]);
  assert.deepEqual(result.unplacedSiteIds, [1]);
});

test("work plan suggest: the work window caps a site once per team-day", () => {
  const capped = run(input([site(1, [line(12)], { workWindow: "14:00–20:00" })], [team(1)]), { days: 1 });
  assert.deepEqual(brief(capped.items), [[1, 1, "split", SAT, 2]]);
  const unread = run(input([site(1, [line(12)], { workWindow: "بعد الظهر" })], [team(1)]), { days: 1 });
  assert.deepEqual(brief(unread.items), [[1, 1, "split", SAT, 4]]);
});

test("work plan suggest: mixed types share the day fraction", () => {
  const result = run(input([site(1, [line(2), line(10, "window")])], [team(1)]), { days: 1 });
  assert.deepEqual(brief(result.items), [[1, 1, "split", SAT, 2], [1, 1, "window", SAT, 3]]);
});

test("work plan suggest: a team without capacity for a type leaves it unplaced", () => {
  const result = run(input([site(1, [line(2, "window")])], [team(1, { capacities: { split: 4 } })]), { days: 1 });
  assert.deepEqual(result.items, []);
  assert.deepEqual(result.unplacedSiteIds, [1]);
  assert.equal(result.forecast.onTrack, false);
});

test("work plan suggest: forecast compares what is left with team work days to the target", () => {
  // One day planned (4 of 20 each team); 16 units = 4 team-days left.
  const sites = [site(1, [line(20)])];
  const off = run(input(sites, [team(1)], { targetDate: "2027-01-05" }), { days: 1 });
  assert.deepEqual(off.forecast, { remainingTeamDays: 4, workDaysToTarget: 3, onTrack: false });
  const on = run(input(sites, [team(1)], { targetDate: "2027-01-06" }), { days: 1 });
  assert.deepEqual(on.forecast, { remainingTeamDays: 4, workDaysToTarget: 4, onTrack: true });
});

test("work plan suggest: empty input and a capacity of 1", () => {
  assert.deepEqual(run(input([], [])).items, []);
  assert.equal(run(input([], [team(1)])).forecast.onTrack, true);
  const one = run(input([site(1, [line(2)])], [team(1, { capacities: { split: 1 } })]), { days: 1 });
  assert.deepEqual(brief(one.items), [[1, 1, "split", SAT, 1]]);
});

test("work plan suggest: a first site without coordinates is alone on its team-day", () => {
  const data = input([
    site(1, [line(1), line(1, "window")]),
    site(2, [line(1)], { ...at(0), areaId: 2 }),
    site(3, [line(1)], { ...at(40), areaId: 3 }),
  ], [team(1)]);
  assert.deepEqual(brief(run(data, { days: 1 }).items), [[1, 1, "split", SAT, 1], [1, 1, "window", SAT, 1]]);
});

test("work plan suggest: without a target date the forecast is neither on nor off track", () => {
  const result = run(input([site(1, [line(20)])], [team(1)], { targetDate: null }), { days: 1 });
  assert.deepEqual(result.forecast, { remainingTeamDays: 4, workDaysToTarget: null, onTrack: null });
});

test("work plan suggest: the output stops at 500 items", () => {
  const sites = Array.from({ length: 600 }, (_, i) => site(i + 1, [line(1)]));
  const teams = Array.from({ length: 100 }, (_, i) => team(i + 1, { capacities: { split: 1 } }));
  const result = run(input(sites, teams), { days: 7 });
  assert.equal(result.items.length, 500);
  assert.deepEqual(result.unplacedSiteIds, sites.slice(500).map((s) => s.id));
});
