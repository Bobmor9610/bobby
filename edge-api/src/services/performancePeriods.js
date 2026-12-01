// Weekly and monthly performance (gap 9; docs/superpowers/specs/2026-12-01-weekly-monthly-performance-design.md).
// Pure: the caller supplies the saved end-of-day snapshot rows, the first close of each date and
// "today" (Riyadh). Nothing here recalculates a day: a date without a snapshot is a gap.
import {
  carryReasonClass,
  clampScore,
  DAILY_PERFORMANCE_POLICY,
  NON_CARRY_OUTCOMES,
  operationalLabelFor,
  ratioScore,
  redistributeComponentWeights,
  roundTo,
  weightedComponentScore,
} from "./dailyPerformanceEngine.js";
import { buildDayCloseReport, PUNCTUALITY_ROLE } from "./dailyDayClose.js";

export const PERIOD_TYPES = Object.freeze(["week", "month"]);
// A manager is ranked only with enough scored days (section 3).
export const MIN_SCORED_DAYS = Object.freeze({ week: 3, month: 10 });
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MIN_YEAR = 2020;
const MAX_YEAR = 2099;
const RATIO_COMPONENTS = new Set(["daily_commitment_execution", "backlog_recovery", "emergency_response"]);
const NOT_APPLICABLE_REASONS = Object.freeze({
  daily_commitment_execution: "no_daily_commitments",
  backlog_recovery: "no_prior_backlog",
  emergency_response: "no_same_day_emergencies",
  carry_forward_discipline: "no_workload",
  closure_quality: "no_workload",
});

const text = (value) => String(value ?? "").trim();
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

function parseIsoDate(value) {
  const raw = text(value);
  if (!DATE_PATTERN.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== raw) return null;
  const year = date.getUTCFullYear();
  return year >= MIN_YEAR && year <= MAX_YEAR ? date : null;
}

const isoOf = (date) => date.toISOString().slice(0, 10);

export function addDays(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return isoOf(date);
}

function datesBetween(start, end) {
  const dates = [];
  for (let date = start; date <= end; date = addDays(date, 1)) dates.push(date);
  return dates;
}

function periodEnd(period, start) {
  if (period === "week") return addDays(start, 6);
  const date = new Date(`${start}T00:00:00Z`);
  return isoOf(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)));
}

// The period a date falls in: the Sunday-to-Saturday week (the Saudi work week) or the calendar month.
export function snapToPeriodStart(period, isoDate) {
  const date = parseIsoDate(isoDate);
  if (!date || !PERIOD_TYPES.includes(period)) return "";
  if (period === "week") return addDays(isoDate, -date.getUTCDay());
  return `${isoDate.slice(0, 7)}-01`;
}

// Strict: a week must start on a Sunday and a month on its first day. Anything else is null (400).
export function resolvePeriod({ period, start } = {}) {
  const type = text(period);
  const startDate = text(start);
  if (!PERIOD_TYPES.includes(type) || !parseIsoDate(startDate)) return null;
  if (snapToPeriodStart(type, startDate) !== startDate) return null;
  const end = periodEnd(type, startDate);
  return { period: type, start: startDate, end, dates: datesBetween(startDate, end) };
}

export function previousPeriod(resolved) {
  const start = resolved.period === "week"
    ? addDays(resolved.start, -7)
    : snapToPeriodStart("month", addDays(resolved.start, -1));
  return resolvePeriod({ period: resolved.period, start });
}

function parseJson(value, fallback) {
  if (value && typeof value === "object") return value;
  try {
    const parsed = JSON.parse(String(value || ""));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function snapshotPolicyVersion(row, performance) {
  const policy = parseJson(row.policy_json, {});
  return Number(policy?.version || performance?.policy?.version || 1);
}

function snapshotWeights(row, performance) {
  const policy = parseJson(row.policy_json, {});
  return policy?.weights || performance?.policy?.weights || {};
}

// The latest saved snapshot (highest id) of each operational date: a re-close supersedes the earlier one.
export function latestSnapshotByDate(rows = []) {
  const latest = new Map();
  for (const row of rows || []) {
    const date = text(row.operational_date ?? row.operationalDate).slice(0, 10);
    if (!DATE_PATTERN.test(date)) continue;
    const current = latest.get(date);
    if (!current || Number(row.id) > Number(current.id)) latest.set(date, row);
  }
  const days = new Map();
  for (const [date, row] of latest) {
    const performance = parseJson(row.performance_json, {});
    days.set(date, {
      date,
      snapshotId: row.id,
      policyVersion: snapshotPolicyVersion(row, performance),
      weights: snapshotWeights(row, performance),
      thresholds: performance?.policy?.thresholds || DAILY_PERFORMANCE_POLICY.thresholds,
      managers: Array.isArray(performance?.managerPerformance) ? performance.managerPerformance : [],
    });
  }
  return days;
}

function newAccumulator() {
  return {
    components: new Map(),
    orders: 0,
    completed: 0,
    carried: { customer: 0, operational: 0, noReason: 0, total: 0 },
    lateClosures: 0,
    awaitingReason: 0,
    daily: new Map(),
  };
}

function componentSlot(acc, key, baseWeight) {
  if (!acc.components.has(key)) acc.components.set(key, { key, baseWeight: num(baseWeight), numerator: 0, denominator: 0, penaltyPoints: 0 });
  return acc.components.get(key);
}

// Closure quality is 100 - sum(count x rate) / orders on a day, so the period sums count x rate.
function qualityPenaltyPoints(component) {
  if (Array.isArray(component.penalties)) {
    return component.penalties.reduce((sum, penalty) => sum + num(penalty.count) * num(penalty.rate), 0);
  }
  // A snapshot without the penalty breakdown: reconstruct from the daily score (exact unless clamped).
  return component.score === null || component.score === undefined ? 0 : (100 - num(component.score)) * num(component.denominator);
}

// The carried orders of one manager-day, split by reason class (customer / operational / none).
function carriedSplit(manager) {
  const carry = (manager.components || []).find((component) => component.key === "carry_forward_discipline");
  const split = { customer: 0, operational: 0, noReason: 0 };
  const items = Array.isArray(carry?.evidence)
    ? carry.evidence.map((item) => item.reasonClass || carryReasonClass(item.reasonCategory))
    // Older snapshots (policy v2) have no carry component: the same rule from the carry-forward list.
    : (manager.carryForward || []).filter((item) => !NON_CARRY_OUTCOMES.has(item.outcome)).map((item) => carryReasonClass(item.reasonCategory));
  for (const reasonClass of items) {
    if (reasonClass === "customer_reason") split.customer += 1;
    else if (reasonClass === "operational_reason") split.operational += 1;
    else split.noReason += 1;
  }
  return split;
}

function lateClosureCount(manager) {
  const quality = (manager.components || []).find((component) => component.key === "closure_quality");
  if (Array.isArray(quality?.lateClosures)) return quality.lateClosures.length;
  return num((quality?.penalties || []).find((penalty) => penalty.key === "late_closure")?.count);
}

function addManagerDay(acc, manager, day, componentKeys) {
  for (const key of componentKeys) {
    const component = (manager.components || []).find((item) => item.key === key);
    const slot = componentSlot(acc, key, day.weights[key] ?? component?.baseWeight);
    if (!component) continue;
    slot.numerator += num(component.numerator);
    slot.denominator += num(component.denominator);
    if (key === "closure_quality") slot.penaltyPoints += qualityPenaltyPoints(component);
  }
  const workload = manager.workload || {};
  acc.orders += num(workload.total);
  acc.completed += num(workload.outcomes?.completed);
  acc.awaitingReason += num(workload.outcomes?.awaitingReason);
  const split = carriedSplit(manager);
  acc.carried.customer += split.customer;
  acc.carried.operational += split.operational;
  acc.carried.noReason += split.noReason;
  acc.carried.total += split.customer + split.operational + split.noReason;
  acc.lateClosures += lateClosureCount(manager);
}

// Sum, don't average: each component is its summed numerator over its summed denominator, then
// the engine's weights and redistribution apply as on a single day.
function finalizeComponents(acc, componentKeys) {
  const components = componentKeys.map((key) => {
    const slot = acc.components.get(key) || { key, baseWeight: 0, numerator: 0, denominator: 0, penaltyPoints: 0 };
    let score = null;
    if (slot.denominator > 0) {
      if (RATIO_COMPONENTS.has(key)) score = ratioScore(slot.numerator, slot.denominator);
      else if (key === "carry_forward_discipline") score = clampScore(100 * (1 - slot.numerator / slot.denominator));
      else if (key === "closure_quality") score = clampScore(100 - slot.penaltyPoints / slot.denominator);
      else score = ratioScore(slot.numerator, slot.denominator);
    }
    return {
      key,
      baseWeight: slot.baseWeight,
      appliedWeight: 0,
      numerator: roundTo(slot.numerator),
      denominator: slot.denominator,
      ...(key === "closure_quality" ? { penaltyPoints: roundTo(slot.penaltyPoints) } : {}),
      score: score === null ? null : roundTo(score),
      status: score === null ? "not_applicable" : "scored",
      reason: score === null ? NOT_APPLICABLE_REASONS[key] || "no_workload" : "",
    };
  });
  redistributeComponentWeights(components);
  return { components, score: weightedComponentScore(components) };
}

function deltaOf(current, previous) {
  if (current === null || current === undefined || previous === null || previous === undefined) return { delta: null, direction: null };
  const delta = roundTo(current - previous, 1);
  return { delta, direction: delta > 0 ? "up" : delta < 0 ? "down" : "same" };
}

// Aggregates the scored days of one policy version: per manager and for the whole team.
function aggregateDays(days, componentKeys) {
  const managers = new Map();
  const team = newAccumulator();
  let teamScoredDays = 0;
  for (const day of days) {
    let anyManager = false;
    for (const manager of day.managers) {
      const key = text(manager.managerKey) || "unowned";
      if (!managers.has(key)) managers.set(key, { identity: manager, acc: newAccumulator(), scoredDays: 0 });
      const entry = managers.get(key);
      // The most recent name wins (days are processed in date order).
      entry.identity = { ...entry.identity, ...manager };
      addManagerDay(entry.acc, manager, day, componentKeys);
      addManagerDay(team, manager, day, componentKeys);
      const score = manager.score === null || manager.score === undefined ? null : Number(manager.score);
      entry.acc.daily.set(day.date, Number.isFinite(score) ? score : null);
      if (Number.isFinite(score)) {
        entry.scoredDays += 1;
        anyManager = true;
      }
    }
    if (anyManager) teamScoredDays += 1;
  }
  return { managers, team, teamScoredDays };
}

function completionRate(acc) {
  return acc.orders > 0 ? roundTo((acc.completed / acc.orders) * 100, 1) : null;
}

function bestAndWorst(daily) {
  let best = null;
  let worst = null;
  for (const [date, score] of [...daily.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    if (score === null) continue;
    if (!best || score > best.score) best = { date, score };
    if (!worst || score < worst.score) worst = { date, score };
  }
  return { bestDay: best, worstDay: worst };
}

function componentKeysFor(days) {
  const weights = days.find((day) => Object.keys(day.weights || {}).length)?.weights;
  if (weights) return Object.keys(weights);
  const keys = [];
  for (const day of days) {
    for (const manager of day.managers) {
      for (const component of manager.components || []) if (!keys.includes(component.key)) keys.push(component.key);
    }
  }
  return keys;
}

function dayStatus(date, day, today) {
  if (day) return "closed";
  return date < today ? "not_closed" : "pending";
}

function buildPunctuality(resolved, closes, today) {
  const { closePunctuality } = buildDayCloseReport({ operationalDate: resolved.end, closes, today, days: resolved.dates.length });
  const days = closePunctuality.days;
  const onTimeDays = days.filter((day) => day.status === "on_time").length;
  const lateDays = days.filter((day) => day.status === "late").length;
  const counted = onTimeDays + lateDays + closePunctuality.notClosedDays;
  return {
    deadline: closePunctuality.deadline,
    role: PUNCTUALITY_ROLE,
    // Operations managers only; admin closes are reported as otherClosedDays and count for nobody.
    closers: closePunctuality.closers,
    onTimeDays,
    lateDays,
    notClosedDays: closePunctuality.notClosedDays,
    pendingDays: closePunctuality.pendingDays,
    otherClosedDays: closePunctuality.otherClosedDays,
    // The team's punctuality: days closed on time (by anyone) over the days that are due, where a
    // day nobody closed counts late (policy v3, section 4).
    teamScore: counted ? roundTo((onTimeDays / counted) * 100, 1) : null,
    days: days.map(({ operationalDate, status, closedAtRiyadh, closedBy }) => ({ date: operationalDate, status, closedAtRiyadh, closedBy })),
  };
}

export function buildPerformancePeriodReport({ period, start, snapshots = [], closes = [], today = "" } = {}) {
  const resolved = resolvePeriod({ period, start });
  if (!resolved) throw new Error("Invalid performance period");
  const previous = previousPeriod(resolved);
  const latest = latestSnapshotByDate(snapshots);
  const minDays = MIN_SCORED_DAYS[resolved.period];

  const currentDays = resolved.dates.map((date) => latest.get(date)).filter(Boolean);
  // Never mix policy versions: the latest version present in the period is aggregated; the other
  // closed days are listed apart.
  const policyVersion = currentDays.length ? Math.max(...currentDays.map((day) => day.policyVersion)) : null;
  const scoredDays = currentDays.filter((day) => day.policyVersion === policyVersion);
  const componentKeys = componentKeysFor(scoredDays);
  const thresholds = scoredDays[0]?.thresholds || DAILY_PERFORMANCE_POLICY.thresholds;
  const current = aggregateDays(scoredDays, componentKeys);

  // The previous period, restricted to the same policy version, for the delta.
  const previousDays = previous.dates.map((date) => latest.get(date)).filter((day) => day && day.policyVersion === policyVersion);
  const prior = aggregateDays(previousDays, componentKeys);
  const priorScores = new Map();
  for (const [key, entry] of prior.managers) {
    if (entry.scoredDays >= minDays) priorScores.set(key, finalizeComponents(entry.acc, componentKeys).score);
  }
  const priorTeamScore = prior.teamScoredDays >= minDays ? finalizeComponents(prior.team, componentKeys).score : null;

  const managers = [...current.managers.entries()].map(([key, entry]) => {
    const { components, score } = finalizeComponents(entry.acc, componentKeys);
    const unowned = key === "unowned";
    const sufficient = entry.scoredDays >= minDays;
    const previousScore = priorScores.has(key) ? priorScores.get(key) : null;
    const delta = sufficient ? deltaOf(score, previousScore) : { delta: null, direction: null };
    const emergency = components.find((component) => component.key === "emergency_response");
    return {
      managerKey: key,
      managerTechnicianId: entry.identity.managerTechnicianId ?? null,
      managerName: text(entry.identity.managerName) || key,
      unowned,
      score,
      sufficient,
      rank: null,
      label: sufficient ? operationalLabelFor(score, thresholds) : "insufficient_data",
      scoredDays: entry.scoredDays,
      components,
      orders: entry.acc.orders,
      completed: entry.acc.completed,
      completionRate: completionRate(entry.acc),
      carried: entry.acc.carried,
      lateClosures: entry.acc.lateClosures,
      awaitingReason: entry.acc.awaitingReason,
      emergency: {
        handled: emergency?.numerator ?? 0,
        total: emergency?.denominator ?? 0,
        rate: emergency?.score ?? null,
      },
      ...bestAndWorst(entry.acc.daily),
      daily: resolved.dates.map((date) => {
        const day = latest.get(date);
        const inPolicy = Boolean(day) && day.policyVersion === policyVersion;
        return {
          date,
          status: dayStatus(date, day, today),
          policyVersion: day ? day.policyVersion : null,
          score: inPolicy && entry.acc.daily.has(date) ? entry.acc.daily.get(date) : null,
        };
      }),
      previousScore,
      delta: delta.delta,
      deltaDirection: delta.direction,
    };
  });

  // Ranking: sufficient team managers by score (competition ranking: equal scores share a rank).
  // The "unowned" bucket is listed but is not a person and is never ranked.
  const ranked = managers.filter((manager) => manager.sufficient && !manager.unowned && manager.score !== null)
    .sort((left, right) => right.score - left.score || left.managerName.localeCompare(right.managerName));
  ranked.forEach((manager, index) => {
    manager.rank = index > 0 && ranked[index - 1].score === manager.score ? ranked[index - 1].rank : index + 1;
  });
  const unranked = managers.filter((manager) => manager.rank === null)
    .sort((left, right) => Number(left.unowned) - Number(right.unowned) || left.managerName.localeCompare(right.managerName));

  const teamTotals = finalizeComponents(current.team, componentKeys);
  const teamSufficient = current.teamScoredDays >= minDays;
  const teamDelta = teamSufficient ? deltaOf(teamTotals.score, priorTeamScore) : { delta: null, direction: null };
  const days = resolved.dates.map((date) => {
    const day = latest.get(date);
    return { date, status: dayStatus(date, day, today), snapshotId: day ? day.snapshotId : null, policyVersion: day ? day.policyVersion : null };
  });
  const otherPolicyDays = currentDays.filter((day) => day.policyVersion !== policyVersion).map((day) => ({
    date: day.date,
    snapshotId: day.snapshotId,
    policyVersion: day.policyVersion,
    managers: day.managers.map((manager) => ({
      managerKey: text(manager.managerKey) || "unowned",
      managerName: text(manager.managerName),
      score: manager.score ?? null,
    })),
  }));

  return {
    period: resolved.period,
    start: resolved.start,
    end: resolved.end,
    today,
    policyVersion,
    minScoredDays: minDays,
    thresholds,
    days,
    team: {
      score: teamTotals.score,
      sufficient: teamSufficient,
      scoredDays: current.teamScoredDays,
      components: teamTotals.components,
      orders: current.team.orders,
      completed: current.team.completed,
      completionRate: completionRate(current.team),
      carried: current.team.carried,
      lateClosures: current.team.lateClosures,
      awaitingReason: current.team.awaitingReason,
      closedDays: days.filter((day) => day.status === "closed").length,
      totalDays: days.length,
      previousScore: priorTeamScore,
      delta: teamDelta.delta,
      deltaDirection: teamDelta.direction,
    },
    managers: [...ranked, ...unranked],
    dayClose: buildPunctuality(resolved, closes, today),
    previous: {
      start: previous.start,
      end: previous.end,
      policyVersion,
      teamScore: priorTeamScore,
      scoredDays: prior.teamScoredDays,
      sufficient: prior.teamScoredDays >= minDays,
    },
    otherPolicyDays,
  };
}
