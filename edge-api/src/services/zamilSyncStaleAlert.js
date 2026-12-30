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

// Returns true when the check was scheduled. Nothing is read unless the event is the alert cron and the flag is
// on; the work runs in ctx.waitUntil and never rejects.
export function scheduleZamilSyncStaleAlert(event, env, ctx, { run = runZamilSyncStaleAlert, prepareEnv = (value) => value, logger = console, ...deps } = {}) {
  if (event?.cron !== MONITORING_ALERT_CRON || !isZamilStaleAlertEnabled(env)) return false;
  ctx.waitUntil(
    Promise.resolve()
      .then(() => run(prepareEnv(env), { ...deps, logger }))
      .then((result) => {
        if (result?.action && result.action !== "none") logger.info?.("Zamil stale alert", result);
      })
      .catch((error) => logger.error("Zamil stale alert failed", { error: String(error?.message || error || "").slice(0, 200) }))
  );
  return true;
}
