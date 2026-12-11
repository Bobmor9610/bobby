// Accountant alerts (accounting phase 1, Task 38). The SQL claim (fin_claim_accountant_alerts) sends one
// notification per alert episode and records the claim, so a rerun never repeats an alert.
// Runs only on the dedicated monitoring-alert cron ("2-59/10 * * * *"): claims every 10 minutes, and the
// ledger invariants and the orphan finance-file cleanup (awFinanceFileCleanup.js) once a day in the 03:02 Riyadh firing. Behind the same switch as the accounting screens.
import { flagState } from "./awV2Common.js";
import { MONITORING_ALERT_CRON } from "./monitoringAlertService.js";
import { cleanupOrphanFinanceFiles } from "./awFinanceFileCleanup.js";

export const AW_FINANCE_ALERT_LIMIT = 50;
// Lock timeout and deadlock: another sweep holds the claim rows; the next cron retries.
const SKIPPED_SQLSTATES = new Set(["55P03", "40P01"]);
const RIYADH_CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// The orphan finance-file cleanup deletes objects that cannot be recovered, so it has its own switch on top of the
// three accounting flags. Off unless set to exactly "true"; it is not in wrangler.toml (the owner sets it).
export const isFinanceFileCleanupEnabled = (env = {}) => env?.FINANCE_FILE_CLEANUP_ENABLED === "true";

export function isAwFinanceAlertsEnabled(env = {}) {
  const flags = flagState(env);
  return flags.awHttp && flags.awWrites && flags.financeHttp;
}

// 03:00-03:09 Riyadh: one alert-cron period, so on "2-59/10" exactly the 03:02 firing falls inside it.
export function isInvariantWindow(scheduledTime) {
  const parts = RIYADH_CLOCK.formatToParts(new Date(scheduledTime));
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  return hour === 3 && minute < 10;
}

// Database errors are logged by SQLSTATE only: some messages echo user input.
function describeError(error) {
  const code = String(error?.code || "");
  const status = Number(error?.status) || 0;
  return { code, status, error: code ? "" : String(error?.message || error || "").slice(0, 200) };
}

export async function runAwFinanceAlerts(env, { getDatabase, scheduledTime = Date.now(), logger = console } = {}) {
  const finance = getDatabase(env).finance;
  const result = { claimed: 0, notified: 0, skipped: "", invariants: "not_due", files: "not_due" };
  try {
    const claim = await finance.claimAlerts({ limit: AW_FINANCE_ALERT_LIMIT });
    result.claimed = Number(claim?.claimed) || 0;
    result.notified = Number(claim?.notified) || 0;
    // The SQL claims nothing while no active accountant exists, so the items alert once one does. Counts only.
    if (claim?.recipients === 0) logger.warn("AW finance alerts: no active accountant", { claimed: 0, recipients: 0 });
  } catch (error) {
    const code = String(error?.code || "");
    if (SKIPPED_SQLSTATES.has(code)) {
      result.skipped = code;
      logger.warn("AW finance alert claim skipped", { code });
    } else {
      logger.error("AW finance alert claim failed", describeError(error));
    }
  }
  if (isInvariantWindow(scheduledTime)) {
    try {
      const invariants = await finance.invariants({});
      result.invariants = invariants?.ok ? "ok" : "failed";
      // The checks hold row ids only (no names, amounts or contact data).
      if (!invariants?.ok) logger.error("AW finance invariants failed", { invariants: JSON.stringify(invariants ?? null).slice(0, 1000) });
    } catch (error) {
      result.invariants = "error";
      logger.error("AW finance invariants read failed", describeError(error));
    }
    // Independent of the invariants result: the cleanup only removes objects that no finance_files row names.
    if (!isFinanceFileCleanupEnabled(env)) {
      result.files = "disabled";
    } else {
      try {
        const cleanup = await cleanupOrphanFinanceFiles({ bucket: env?.FILES_BUCKET, finance, now: scheduledTime, logger });
        result.files = cleanup.status;
      } catch (error) {
        result.files = "error";
        logger.error("AW finance file cleanup failed", describeError(error));
      }
    }
  }
  // Counts and status words only (no ids, names or messages).
  if (result.claimed || result.invariants !== "not_due") logger.info("AW finance alerts", result);
  return result;
}

// Returns true when the sweep was scheduled. Nothing is read, prepared or called unless the event is the
// alert cron and all three flags are on; the work runs in ctx.waitUntil and never rejects.
export function scheduleAwFinanceAlerts(event, env, ctx, { getDatabase, prepareEnv = (value) => value, logger = console } = {}) {
  if (event?.cron !== MONITORING_ALERT_CRON || !isAwFinanceAlertsEnabled(env)) return false;
  const scheduledTime = event?.scheduledTime ?? Date.now();
  ctx.waitUntil(
    Promise.resolve()
      .then(() => runAwFinanceAlerts(prepareEnv(env), { getDatabase, scheduledTime, logger }))
      .catch((error) => logger.error("AW finance alerts failed", describeError(error)))
  );
  return true;
}
