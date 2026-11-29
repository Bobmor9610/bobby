// Automatic alerting for critical monitoring counters (R11).
// Runs on a dedicated cron so it can be enabled without the other scheduled jobs.

export const MONITORING_ALERT_CRON = "2-59/10 * * * *";
export const CRITICAL_ALERT_CATEGORIES = Object.freeze(["http_5xx", "supabase_failed", "zamil_sync_failed"]);
const ALERT_STATE_KEY = "monitoring:alert:state";
const ALERT_STATE_TTL_SECONDS = 3 * 24 * 60 * 60;
const MIN_ALERT_INTERVAL_MS = 30 * 60 * 1000;

const CATEGORY_LABELS = Object.freeze({
  http_5xx: "أخطاء خادم",
  supabase_failed: "أخطاء قاعدة البيانات",
  zamil_sync_failed: "فشل مزامنة زامل",
});

function dayOf(now) {
  return new Date(now).toISOString().slice(0, 10);
}

function count(value) {
  const parsed = Number(value || 0);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

export function evaluateMonitoringAlert({ countersToday = {}, previousState = null, now = Date.now() } = {}) {
  const day = dayOf(now);
  const sameDay = previousState?.day === day;
  const baseline = sameDay ? previousState.counts || {} : {};
  const lastAlertAt = sameDay ? Number(previousState.lastAlertAt || 0) : 0;

  const current = {};
  const deltas = {};
  for (const category of CRITICAL_ALERT_CATEGORIES) {
    current[category] = count(countersToday[category]);
    const delta = current[category] - count(baseline[category]);
    if (delta > 0) deltas[category] = delta;
  }

  const increased = Object.keys(deltas).length > 0;
  const throttled = increased && now - lastAlertAt < MIN_ALERT_INTERVAL_MS;
  const shouldAlert = increased && !throttled;

  // While throttled, keep the old baseline so the increase is reported by the next alert.
  const nextCounts = shouldAlert
    ? current
    : Object.fromEntries(CRITICAL_ALERT_CATEGORIES.map((category) => [category, Math.min(current[category], count(baseline[category]))]));

  return {
    shouldAlert,
    throttled,
    deltas,
    nextState: { day, counts: nextCounts, lastAlertAt: shouldAlert ? now : lastAlertAt },
  };
}

export function buildMonitoringAlertMessage(deltas, environment = "") {
  const parts = Object.entries(deltas).map(([category, delta]) => `${CATEGORY_LABELS[category] || category}: ${delta}`);
  const scope = String(environment || "").trim() || "production";
  return `[${scope}] حوادث حرجة جديدة منذ آخر فحص — ${parts.join("، ")}. راجع صفحة المراقبة وقرر التراجع إن استمرت.`;
}

export async function runMonitoringAlert(env, { readSummary, notify, now = () => Date.now() } = {}) {
  const kv = env?.MONITORING_KV || env?.LICENSE_KV || null;
  if (!kv?.get || !kv?.put) return { alerted: false, reason: "state_unavailable" };

  const summary = await readSummary(env);
  if (!summary?.counterAvailable) return { alerted: false, reason: "counter_unavailable" };

  const previousState = await kv.get(ALERT_STATE_KEY, { type: "json" }).catch(() => null);
  const result = evaluateMonitoringAlert({ countersToday: summary.countersToday, previousState, now: now() });

  if (result.shouldAlert) {
    // Send first; only persist the new baseline after a successful send so a failure retries next run.
    await notify(env, ["admin"], "تنبيه مراقبة", buildMonitoringAlertMessage(result.deltas, env?.ENVIRONMENT));
  }
  await kv.put(ALERT_STATE_KEY, JSON.stringify(result.nextState), { expirationTtl: ALERT_STATE_TTL_SECONDS });
  return { alerted: result.shouldAlert, throttled: result.throttled, deltas: result.deltas };
}

// Returns true when the event is the dedicated alert cron; the caller must then return
// immediately so no other scheduled job runs for this expression.
export function handleMonitoringAlertCron(event, env, ctx, { run = runMonitoringAlert, readSummary, notify, logger = console } = {}) {
  if (event?.cron !== MONITORING_ALERT_CRON) return false;
  ctx.waitUntil(
    run(env, { readSummary, notify })
      .catch((error) => logger.error("Monitoring alert failed", { error: String(error?.message || error || "") }))
  );
  return true;
}
