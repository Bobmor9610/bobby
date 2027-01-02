// Zamil sync stale alert: tells the owner when the VPS runner has stopped writing successful Zamil sync runs.
// The counter-based monitoring alert cannot catch this: a stopped runner records no failures at all (the
// 2026-12-29 outage lasted 24 hours without one alert). This check reads the newest completed zamil sync_runs row
// and alerts by email (SEND_EMAIL binding) and to admins in the app when it is older than the threshold.
// Runs on the dedicated monitoring-alert cron ("2-59/10 * * * *") and only when SYNC_STALE_ALERT_ENABLED is
// exactly "true". Read-only on the database; its only state is one KV key.
import { MONITORING_ALERT_CRON } from "./monitoringAlertService.js";

export const ZAMIL_STALE_AFTER_MINUTES = 30;
export const ZAMIL_STALE_REPEAT_MINUTES = 60;
const STATE_KEY = "monitoring:zamil-stale:state";
const STATE_TTL_SECONDS = 14 * 24 * 60 * 60;
const MIN = 60 * 1000;

export const isZamilStaleAlertEnabled = (env = {}) => env?.SYNC_STALE_ALERT_ENABLED === "true";

function normalizeState(state) {
  return {
    alerting: state?.alerting === true,
    lastSentAt: Number.isFinite(Number(state?.lastSentAt)) ? Number(state.lastSentAt) : 0,
  };
}

export function evaluateZamilSyncStale({ lastSuccessAt = null, previousState = null, now = Date.now() } = {}) {
  const state = normalizeState(previousState);
  const successMs = lastSuccessAt ? Date.parse(lastSuccessAt) : NaN;
  const minutesSinceSuccess = Number.isFinite(successMs) ? Math.max(0, Math.floor((now - successMs) / MIN)) : null;
  const stale = minutesSinceSuccess === null || minutesSinceSuccess > ZAMIL_STALE_AFTER_MINUTES;

  if (stale) {
    const due = !state.alerting || now - state.lastSentAt >= ZAMIL_STALE_REPEAT_MINUTES * MIN;
    return due
      ? { action: "alert", minutesSinceSuccess, nextState: { alerting: true, lastSentAt: now } }
      : { action: "none", minutesSinceSuccess, nextState: state };
  }
  if (state.alerting) {
    return { action: "recovered", minutesSinceSuccess, nextState: { alerting: false, lastSentAt: now } };
  }
  return { action: "none", minutesSinceSuccess, nextState: { alerting: false, lastSentAt: state.lastSentAt } };
}

export function buildZamilStaleMessage({ action, minutesSinceSuccess, lastSuccessAt }, environment = "") {
  const scope = String(environment || "").trim() || "production";
  const since = lastSuccessAt ? new Date(lastSuccessAt).toISOString() : "none recorded";
  if (action === "recovered") {
    return {
      subject: `[${scope}] Zamil sync resumed`,
      title: "عادت مزامنة زامل",
      text: [
        `عادت مزامنة زامل للعمل. آخر دورة ناجحة: ${since} (UTC).`,
        "",
        `Zamil sync resumed. Last successful run: ${since} (UTC).`,
      ].join("\n"),
    };
  }
  const age = minutesSinceSuccess === null ? "غير معروف" : `${minutesSinceSuccess} دقيقة`;
  const ageEn = minutesSinceSuccess === null ? "unknown" : `${minutesSinceSuccess} minutes`;
  return {
    subject: `[${scope}] Zamil sync stopped: no successful run for ${ageEn}`,
    title: "توقف مزامنة زامل",
    text: [
      `لا توجد دورة مزامنة زامل ناجحة منذ ${age}. آخر دورة ناجحة: ${since} (UTC).`,
      "تحقق من خادم VPS وخدمة tarkeeb-zamil-runner.",
      "",
      `No successful Zamil sync run for ${ageEn}. Last successful run: ${since} (UTC).`,
      "Check the VPS and the tarkeeb-zamil-runner service.",
    ].join("\n"),
  };
}

export async function runZamilSyncStaleAlert(env, { readLastSuccessAt, sendEmail, notify, now = () => Date.now(), logger = console } = {}) {
  const kv = env?.MONITORING_KV || env?.LICENSE_KV || null;
  if (!kv?.get || !kv?.put) return { action: "none", reason: "state_unavailable" };

  let lastSuccessAt;
  try {
    lastSuccessAt = await readLastSuccessAt(env);
  } catch (error) {
    // A database outage is reported by the counter-based alert; do not call the runner stopped.
    logger.error?.("Zamil stale alert read failed", { error: String(error?.message || error || "").slice(0, 200) });
    return { action: "none", reason: "read_failed" };
  }

  const previousState = await kv.get(STATE_KEY, { type: "json" }).catch(() => null);
  const result = evaluateZamilSyncStale({ lastSuccessAt, previousState, now: now() });
  const failedChannels = [];

  if (result.action !== "none") {
    const message = buildZamilStaleMessage({ ...result, lastSuccessAt }, env?.ENVIRONMENT);
    const outcomes = await Promise.allSettled([
      sendEmail(env, message.subject, message.text),
      notify(env, ["admin"], message.title, message.text),
    ]);
    ["email", "app"].forEach((name, index) => {
      if (outcomes[index].status === "rejected") failedChannels.push(name);
    });
    if (failedChannels.length === outcomes.length) {
      // Keep the previous state so the next firing retries.
      throw new Error("Zamil stale alert: no alert channel succeeded");
    }
  }

  await kv.put(STATE_KEY, JSON.stringify(result.nextState), { expirationTtl: STATE_TTL_SECONDS });
  return { action: result.action, minutesSinceSuccess: result.minutesSinceSuccess, failedChannels };
}

// Full-audit overdue alert. The stale check above sees only that some run completes; the Full audit can fail for
// weeks while the Smart runs succeed (2026-11-27 to 2027-01-02, no alert). A Full audit counts as completed when
// its final window completes (or, before windows, the whole export completed).
export const ZAMIL_FULL_OVERDUE_AFTER_HOURS = 26;
export const ZAMIL_FULL_OVERDUE_REPEAT_HOURS = 6;
const FULL_STATE_KEY = "monitoring:zamil-full-overdue:state";
const HOUR = 60 * MIN;

export function evaluateZamilFullSyncOverdue({ lastFullSuccessAt = null, previousState = null, now = Date.now() } = {}) {
  const state = normalizeState(previousState);
  const successMs = lastFullSuccessAt ? Date.parse(lastFullSuccessAt) : NaN;
  const hoursSinceSuccess = Number.isFinite(successMs) ? Math.max(0, Math.floor((now - successMs) / HOUR)) : null;
  const overdue = hoursSinceSuccess === null || now - successMs > ZAMIL_FULL_OVERDUE_AFTER_HOURS * HOUR;
  if (overdue) {
    const due = !state.alerting || now - state.lastSentAt >= ZAMIL_FULL_OVERDUE_REPEAT_HOURS * HOUR;
    return due
      ? { action: "alert", hoursSinceSuccess, nextState: { alerting: true, lastSentAt: now } }
      : { action: "none", hoursSinceSuccess, nextState: state };
  }
  if (state.alerting) return { action: "recovered", hoursSinceSuccess, nextState: { alerting: false, lastSentAt: now } };
  return { action: "none", hoursSinceSuccess, nextState: { alerting: false, lastSentAt: state.lastSentAt } };
}

export function buildZamilFullOverdueMessage({ action, hoursSinceSuccess, lastFullSuccessAt }, environment = "") {
  const scope = String(environment || "").trim() || "production";
  const since = lastFullSuccessAt ? new Date(lastFullSuccessAt).toISOString() : "none recorded";
  if (action === "recovered") {
    return {
      subject: `[${scope}] Zamil full sync completed again`,
      title: "اكتملت مزامنة زامل الكاملة",
      text: [`اكتملت مزامنة زامل الكاملة من جديد: ${since} (UTC).`, "", `The Zamil full sync completed again: ${since} (UTC).`].join("\n"),
    };
  }
  const age = hoursSinceSuccess === null ? "غير معروف" : `${hoursSinceSuccess} ساعة`;
  const ageEn = hoursSinceSuccess === null ? "unknown" : `${hoursSinceSuccess} hours`;
  return {
    subject: `[${scope}] Zamil full sync overdue: no completed full sync for ${ageEn}`,
    title: "تأخر المزامنة الكاملة لزامل",
    text: [
      `لم تكتمل مزامنة زامل الكاملة منذ ${age}. آخر مزامنة كاملة مكتملة: ${since} (UTC).`,
      "المزامنة الذكية قد تعمل، لكن تغييرات الطلبات القديمة في زامل لا تصل. راجع sync_runs وسجل tarkeeb-zamil-runner.",
      "",
      `No Zamil full sync has completed for ${ageEn}. Last completed: ${since} (UTC).`,
      "Smart syncs may still run, but changes to older orders in Zamil are not reaching RentIT.",
    ].join("\n"),
  };
}

export async function runZamilFullSyncOverdueAlert(env, { readLastFullSuccessAt, sendEmail, notify, now = () => Date.now(), logger = console } = {}) {
  const kv = env?.MONITORING_KV || env?.LICENSE_KV || null;
  if (!kv?.get || !kv?.put) return { action: "none", reason: "state_unavailable" };
  let lastFullSuccessAt;
  try {
    lastFullSuccessAt = await readLastFullSuccessAt(env);
  } catch (error) {
    logger.error?.("Zamil full overdue read failed", { error: String(error?.message || error || "").slice(0, 200) });
    return { action: "none", reason: "read_failed" };
  }
  const previousState = await kv.get(FULL_STATE_KEY, { type: "json" }).catch(() => null);
  const result = evaluateZamilFullSyncOverdue({ lastFullSuccessAt, previousState, now: now() });
  const failedChannels = [];
  if (result.action !== "none") {
    const message = buildZamilFullOverdueMessage({ ...result, lastFullSuccessAt }, env?.ENVIRONMENT);
    const outcomes = await Promise.allSettled([
      sendEmail(env, message.subject, message.text),
      notify(env, ["admin"], message.title, message.text),
    ]);
    ["email", "app"].forEach((name, index) => {
      if (outcomes[index].status === "rejected") failedChannels.push(name);
    });
    if (failedChannels.length === outcomes.length) throw new Error("Zamil full overdue alert: no alert channel succeeded");
  }
  await kv.put(FULL_STATE_KEY, JSON.stringify(result.nextState), { expirationTtl: STATE_TTL_SECONDS });
  return { action: result.action, hoursSinceSuccess: result.hoursSinceSuccess, failedChannels };
}


// Returns true when the checks were scheduled. Nothing is read unless the event is the alert cron and the flag is
// on; the work runs in ctx.waitUntil and never rejects. The Full-audit check runs when a reader for it is given.
export function scheduleZamilSyncStaleAlert(event, env, ctx, { run = runZamilSyncStaleAlert, runFull, prepareEnv = (value) => value, logger = console, ...deps } = {}) {
  if (event?.cron !== MONITORING_ALERT_CRON || !isZamilStaleAlertEnabled(env)) return false;
  const full = runFull || (typeof deps.readLastFullSuccessAt === "function" ? runZamilFullSyncOverdueAlert : null);
  const checks = [["Zamil stale alert", run], ...(full ? [["Zamil full sync overdue alert", full]] : [])];
  ctx.waitUntil(
    Promise.resolve().then(() => {
      const prepared = prepareEnv(env);
      return Promise.all(checks.map(([label, check]) =>
        Promise.resolve()
          .then(() => check(prepared, { ...deps, logger }))
          .then((result) => {
            if (result?.action && result.action !== "none") logger.info?.(label, result);
          })
          .catch((error) => logger.error(`${label} failed`, { error: String(error?.message || error || "").slice(0, 200) }))
      ));
    }).catch((error) => logger.error("Zamil sync alerts failed", { error: String(error?.message || error || "").slice(0, 200) }))
  );
  return true;
}
