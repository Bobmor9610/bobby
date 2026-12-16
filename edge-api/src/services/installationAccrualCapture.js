// Installation accounting: the accrual capture sweep (inst_capture_accruals, phase 2) followed by the claim draft
// preparation (inst_prepare_claim_drafts, phase 3). Capture creates one entity-claim and one contractor-pay accrual
// per qualifying order, re-prices open ones and reverses reopened ones; preparation opens the draft statement of a
// completed cycle (it never issues one). Both are idempotent and safe to run concurrently, so a missed or repeated
// firing changes nothing.
// Runs on the dedicated monitoring-alert cron ("2-59/10 * * * *", present on Production and Staging), and only when
// INSTALLATION_ACCRUALS_ENABLED is exactly "true". The flag is not in wrangler.toml: the owner turns it on.
import { MONITORING_ALERT_CRON } from "./monitoringAlertService.js";

export const INSTALLATION_CAPTURE_LIMIT = 500;
// Lock timeout and deadlock: another sweep holds the rows; the next firing continues.
const SKIPPED_SQLSTATES = new Set(["55P03", "40P01"]);

export const isInstallationCaptureEnabled = (env = {}) => env?.INSTALLATION_ACCRUALS_ENABLED === "true";

// Database errors are logged by SQLSTATE only: some messages echo stored values.
function describeError(error) {
  const code = String(error?.code || "");
  const status = Number(error?.status) || 0;
  return { code, status, error: code ? "" : String(error?.message || error || "").slice(0, 200) };
}

const COUNT_KEYS = ["created", "repriced", "reversed", "requalified", "autoApproved", "drafted"];

export async function runInstallationCapture(env, { getDatabase, logger = console } = {}) {
  const result = { ...Object.fromEntries(COUNT_KEYS.map((key) => [key, 0])), skipped: "", failed: false };
  try {
    const installation = getDatabase(env).installation;
    const counts = await installation.captureAccruals({ limit: INSTALLATION_CAPTURE_LIMIT });
    // Drafts follow the capture so an approval made before this firing is in the draft it opens.
    const drafts = await installation.prepareClaimDrafts({});
    for (const key of COUNT_KEYS) result[key] = Number((key === "drafted" ? drafts : counts)?.[key]) || 0;
  } catch (error) {
    const code = String(error?.code || "");
    if (SKIPPED_SQLSTATES.has(code)) {
      result.skipped = code;
      logger.warn("Installation accrual capture skipped", { code });
    } else {
      result.failed = true;
      logger.error("Installation accrual capture failed", describeError(error));
    }
  }
  // Counts only (no order ids, names or amounts).
  if (COUNT_KEYS.some((key) => result[key])) logger.info("Installation accrual capture", result);
  return result;
}

// Returns true when the sweep was scheduled. Nothing is read or called unless the event is the alert cron and the
// flag is on; the work runs in ctx.waitUntil and never rejects.
export function scheduleInstallationCapture(event, env, ctx, { getDatabase, prepareEnv = (value) => value, logger = console } = {}) {
  if (event?.cron !== MONITORING_ALERT_CRON || !isInstallationCaptureEnabled(env)) return false;
  ctx.waitUntil(
    Promise.resolve()
      .then(() => runInstallationCapture(prepareEnv(env), { getDatabase, logger }))
      .catch((error) => logger.error("Installation accrual capture failed", describeError(error)))
  );
  return true;
}
