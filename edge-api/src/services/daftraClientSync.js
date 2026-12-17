// edge-api/src/services/daftraClientSync.js
// The Daftra client pull (D1): opens a run, reads every page of Daftra's clients into the mirror, closes the run
// (complete only when the last page was reached, so a partial read never marks clients missing) and applies the
// matching rules. Idempotent: a repeated or overlapping firing is refused by daftra_start_pull and changes nothing.
// Scheduled on the monitoring-alert cron once in each 6-hour Riyadh window, only when DAFTRA_SYNC_ENABLED is
// exactly "true" and DAFTRA_API_KEY and DAFTRA_SUBDOMAIN are set. None of the three is in wrangler.toml.
import { DAFTRA_MAX_PAGES, DAFTRA_PAGE_LIMIT, DaftraError, daftraConfig, fetchClientsPage } from "./daftraClients.js";
import { MONITORING_ALERT_CRON } from "./monitoringAlertService.js";

export const isDaftraSyncEnabled = (env = {}) => env?.DAFTRA_SYNC_ENABLED === "true" && Boolean(daftraConfig(env));

// The alert cron fires at minute 2, 12, ... of every hour: exactly one firing falls in minutes 0-9 of
// 00:00, 06:00, 12:00 and 18:00 Riyadh (UTC+3).
export function isDaftraPullDue(scheduledTime) {
  const riyadh = new Date(Number(scheduledTime) + 3 * 3600 * 1000);
  return riyadh.getUTCHours() % 6 === 0 && riyadh.getUTCMinutes() < 10;
}

const codeOf = (error) => String(error?.code || "").slice(0, 64);

// Logs carry counts and codes only: no names, VAT numbers or the key.
export async function runDaftraClientPull(env, { getDatabase, fetchImpl = fetch, logger = console, runId = null, triggeredByUserId = null } = {}) {
  const daftra = getDatabase(env).daftra;
  const result = { runId, pages: 0, seen: 0, complete: false, errorCode: "", matching: null, skipped: "" };
  if (!runId) {
    try {
      result.runId = Number((await daftra.startPull({ triggeredByUserId }))?.runId);
    } catch (error) {
      if (codeOf(error) === "PT409") { result.skipped = "DAFTRA_PULL_RUNNING"; return result; }
      throw error;
    }
  }
  try {
    for (let page = 1; page <= DAFTRA_MAX_PAGES; page += 1) {
      const { rows, last } = await fetchClientsPage({ env, page, limit: DAFTRA_PAGE_LIMIT, fetchImpl });
      await daftra.ingestClients({ runId: result.runId, rows });
      result.pages = page;
      result.seen += rows.length;
      if (last) { result.complete = true; break; }
    }
    if (!result.complete) result.errorCode = "DAFTRA_TOO_MANY_PAGES";
  } catch (error) {
    result.errorCode = error instanceof DaftraError ? error.code : "DAFTRA_INGEST_FAILED";
  }
  await daftra.finishPull({ runId: result.runId, complete: result.complete, errorCode: result.errorCode });
  // Matching also runs after a partial read: it only adds links for clients it has seen and never marks missing.
  result.matching = await daftra.applyMatching({});
  const log = { runId: result.runId, pages: result.pages, seen: result.seen, complete: result.complete, errorCode: result.errorCode,
    ...Object.fromEntries(Object.entries(result.matching || {}).map(([key, value]) => [key, Number(value) || 0])) };
  if (result.errorCode) logger.warn("Daftra client pull incomplete", log); else logger.info("Daftra client pull", log);
  return result;
}

export function scheduleDaftraClientPull(event, env, ctx, { getDatabase, prepareEnv = (value) => value, fetchImpl, logger = console } = {}) {
  if (event?.cron !== MONITORING_ALERT_CRON || !isDaftraSyncEnabled(env) || !isDaftraPullDue(event?.scheduledTime ?? Date.now())) return false;
  ctx.waitUntil(
    Promise.resolve()
      .then(() => runDaftraClientPull(prepareEnv(env), { getDatabase, fetchImpl, logger }))
      .catch((error) => logger.error("Daftra client pull failed", { code: codeOf(error), status: Number(error?.status) || 0 }))
  );
  return true;
}
