// Six prior Riyadh operational dates for the seven-day direction (2026-11-29 design, 4.3).
import { buildDailyManagerPerformance, DAILY_PERFORMANCE_POLICY } from "./dailyPerformanceEngine.js";

export function priorOperationalDates(operationalDate, days = 6) {
  const base = new Date(`${operationalDate}T00:00:00Z`);
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(base);
    date.setUTCDate(base.getUTCDate() - (days - index));
    return date.toISOString().slice(0, 10);
  });
}

function managerScores(managerPerformance = []) {
  return Object.fromEntries(managerPerformance.map((manager) => [String(manager.managerKey), manager.score ?? null]));
}

export async function buildDailyHistory({ operationalDate, listSnapshots, readInput, days = 6 }) {
  const dates = priorOperationalDates(operationalDate, days);
  // A failed snapshot read is not "no snapshots": it propagates, and the report marks every day unavailable.
  const snapshots = await listSnapshots({ fromDate: dates[0], toDate: dates[dates.length - 1] });
  const latestByDate = new Map();
  for (const row of snapshots || []) {
    const date = String(row.operational_date).slice(0, 10);
    if (!latestByDate.has(date)) latestByDate.set(date, row);
  }
  const points = await Promise.all(dates.map(async (date) => {
    const snapshot = latestByDate.get(date);
    if (snapshot) {
      const performance = snapshot.performance_json || {};
      return { operationalDate: date, source: "snapshot", policyVersion: Number(snapshot.policy_json?.version || performance.policy?.version || 1), managers: managerScores(performance.managerPerformance), raw: performance.managerPerformance || [] };
    }
    try {
      const input = await readInput(date);
      const performance = buildDailyManagerPerformance({ operationalDate: date, orders: input?.orders || [] });
      return { operationalDate: date, source: "recalculated", policyVersion: DAILY_PERFORMANCE_POLICY.version, managers: managerScores(performance.managerPerformance), raw: performance.managerPerformance };
    } catch {
      return { operationalDate: date, source: "unavailable", policyVersion: DAILY_PERFORMANCE_POLICY.version, managers: {}, raw: [] };
    }
  }));
  const flat = points.flatMap((point) => point.raw
    .filter((manager) => manager.score !== null && manager.score !== undefined)
    .map((manager) => ({ operationalDate: point.operationalDate, managerTechnicianId: Number(manager.managerTechnicianId || 0) || null, policyVersion: point.policyVersion, score: manager.score })));
  return {
    points: points.map((point) => ({ operationalDate: point.operationalDate, source: point.source, policyVersion: point.policyVersion, managers: point.managers })),
    flat,
  };
}
