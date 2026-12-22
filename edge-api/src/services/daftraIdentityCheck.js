// edge-api/src/services/daftraIdentityCheck.js
// Daily read-only identity check (docs/superpowers/plans/2026-12-23-daftra-operations-guardrails.md). Once a day, in the
// 04:02 Riyadh firing of the monitoring-alert cron, reads from Daftra each client whose current approved identity was
// written through the outbox and compares it with what was written (the job payload). The database records the result and
// opens or closes a drift episode; the accountant alert sweep notifies once per episode. Sends GET only: never writes to
// Daftra, never queues a write. Needs only the D1 sync switch and key (the same reads as the client pull).
// Logs carry ids, counts and codes only (no names, numbers or addresses).
import { DaftraError, getClient } from "./daftraClients.js";
import { isDaftraSyncEnabled } from "./daftraClientSync.js";
import { mismatchedKeys } from "./customerIdentity.js";
import { MONITORING_ALERT_CRON } from "./monitoringAlertService.js";

export const DAFTRA_IDENTITY_CHECK_LIMIT = 20;
const RIYADH_CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// 04:00-04:09 Riyadh: one alert-cron period, so on "2-59/10" exactly the 04:02 firing falls inside it. 03:02 is taken by
// the accounting invariants and the file cleanup.
export function isIdentityCheckWindow(scheduledTime) {
  const parts = RIYADH_CLOCK.formatToParts(new Date(scheduledTime));
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  return hour === 4 && minute < 10;
}

export async function runDaftraIdentityCheck(env, { getDatabase, fetchImpl = fetch, logger = console, limit = DAFTRA_IDENTITY_CHECK_LIMIT } = {}) {
  const daftra = getDatabase(env).daftra;
  const result = { targets: 0, match: 0, drift: 0, newDrift: 0, cleared: 0, stale: 0, unreadable: 0 };
  const targets = await daftra.identityCheckTargets({ limit });
  const list = Array.isArray(targets) ? targets : [];
  result.targets = list.length;
  for (const target of list) {
    let raw;
    try {
      raw = await getClient({ env, id: Number(target.daftraClientId), fetchImpl });
    } catch (error) {
      // Not recorded: the account stays due and is read again tomorrow.
      result.unreadable += 1;
      logger.warn("Daftra identity check unreadable", { customerAccountId: Number(target.customerAccountId),
        daftraClientId: Number(target.daftraClientId), code: error instanceof DaftraError ? error.code : "DAFTRA_READ_FAILED" });
      continue;
    }
    const fields = mismatchedKeys(raw, target.payload);
    const outcome = fields.length ? "drift" : "match";
    const recorded = await daftra.identityCheckRecord({ customerAccountId: target.customerAccountId,
      identityVersionId: target.identityVersionId, daftraClientId: target.daftraClientId, result: outcome, fields });
    if (recorded?.result === "stale") { result.stale += 1; continue; }
    result[outcome] += 1;
    if (recorded?.episode === "new") result.newDrift += 1;
    if (recorded?.episode === "cleared") result.cleared += 1;
    if (outcome === "drift") {
      logger.warn("Daftra identity drift", { customerAccountId: Number(target.customerAccountId),
        daftraClientId: Number(target.daftraClientId), fields: fields.join(","), episode: recorded?.episode || "" });
    }
  }
  logger.info("Daftra identity check", result);
  return result;
}

// Returns true when the check was scheduled. Nothing is read unless the event is the alert cron, inside the daily window,
// with the D1 switch and key set; the work runs in ctx.waitUntil and never rejects.
export function scheduleDaftraIdentityCheck(event, env, ctx, { getDatabase, prepareEnv = (value) => value, fetchImpl, logger = console } = {}) {
  if (event?.cron !== MONITORING_ALERT_CRON || !isDaftraSyncEnabled(env)) return false;
  if (!isIdentityCheckWindow(event?.scheduledTime ?? Date.now())) return false;
  ctx.waitUntil(
    Promise.resolve()
      .then(() => runDaftraIdentityCheck(prepareEnv(env), { getDatabase, fetchImpl, logger }))
      .catch((error) => logger.error("Daftra identity check failed", { code: String(error?.code || "").slice(0, 64), status: Number(error?.status) || 0 }))
  );
  return true;
}
