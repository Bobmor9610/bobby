// GET /api/operations/performance-periods?period=week|month&start=YYYY-MM-DD
// (docs/superpowers/specs/2026-12-01-weekly-monthly-performance-design.md, section 4).
// Read-only: saved end-of-day snapshots only, never a recalculation.
import { riyadhToday } from "./dailyDayClose.js";
import { buildPerformancePeriodReport, previousPeriod, resolvePeriod } from "./performancePeriods.js";

const QUERY_KEYS = new Set(["period", "start"]);
export const PERFORMANCE_PERIOD_ROLES = Object.freeze(["admin", "operations_manager"]);

export function createPerformancePeriodsEndpointService({ json, requireRoles, readPeriodSnapshots, now = () => new Date() }) {
  async function getPerformancePeriods(request, url, env) {
    const user = await requireRoles(request, env, [...PERFORMANCE_PERIOD_ROLES]);
    if (!user) {
      return json({ message: "Admin or operations manager access required" }, 403, request, env);
    }
    const params = url.searchParams;
    const unknown = [...params.keys()].some((key) => !QUERY_KEYS.has(key));
    const repeated = ["period", "start"].some((key) => params.getAll(key).length > 1);
    const resolved = unknown || repeated ? null : resolvePeriod({ period: params.get("period"), start: params.get("start") });
    if (!resolved) {
      return json({ message: "period must be week or month and start the first day of that period (YYYY-MM-DD; weeks start on Sunday)" }, 400, request, env);
    }
    const previous = previousPeriod(resolved);
    // One range read covers the previous period (for the delta) and the current one.
    const { snapshots = [], closes = [] } = await readPeriodSnapshots(env, { fromDate: previous.start, toDate: resolved.end });
    const report = buildPerformancePeriodReport({
      period: resolved.period,
      start: resolved.start,
      snapshots,
      // Punctuality covers the current period only.
      closes: closes.filter((row) => String(row.operational_date ?? row.operationalDate).slice(0, 10) >= resolved.start),
      today: riyadhToday(now()),
    });
    return json({ ...report, generatedAt: now().toISOString() }, 200, request, env);
  }

  return { getPerformancePeriods };
}
