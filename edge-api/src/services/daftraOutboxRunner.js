// edge-api/src/services/daftraOutboxRunner.js
// Daftra client updates from approved billing identities (docs/superpowers/specs/2026-12-19-billing-identity-design.md
// section 5). On the monitoring-alert cron, only when DAFTRA_WRITES_ENABLED is exactly "true" (a Worker secret, never in
// wrangler.toml), DAFTRA_WRITE_ACCOUNT_IDS names the accounts that may be written ("*" for all; absent or invalid means
// none), and the D1 sync switch and key are set. One job at a time, at most five per firing:
// GET -> unseen change? stop -> already applied? verify -> full PUT -> GET verify. Never resends after a failed verification.
// Writes only rows the database hands out (a linked primary link); never creates clients, invoices or ZATCA documents.
// The claim's version is the token passed back to daftra_outbox_record. Logs carry ids, outcomes and codes only.
import { DaftraError, getClient, isRetryableDaftraError, putClient } from "./daftraClients.js";
import { isDaftraSyncEnabled } from "./daftraClientSync.js";
import { buildDaftraPut, identityFingerprint, isSuspended, mismatchedKeys, pickDaftraIdentity } from "./customerIdentity.js";
import { MONITORING_ALERT_CRON } from "./monitoringAlertService.js";

const MAX_ALLOWED_ACCOUNTS = 200;

// DAFTRA_WRITE_ACCOUNT_IDS: "*" -> every account (null for the claim); "12, 40" -> those customer account ids.
// Anything else (absent, empty, a non-positive or non-integer id, too many ids) -> undefined: nothing is written.
export function parseWriteAllowlist(value) {
  const text = String(value ?? "").trim();
  if (text === "*") return null;
  if (!text) return undefined;
  const ids = text.split(",").map((part) => part.trim());
  if (ids.length > MAX_ALLOWED_ACCOUNTS || ids.some((id) => !/^[1-9][0-9]{0,15}$/.test(id))) return undefined;
  const numbers = [...new Set(ids.map(Number))];
  return numbers.every(Number.isSafeInteger) ? numbers : undefined;
}

export const isDaftraWritesEnabled = (env = {}) => env?.DAFTRA_WRITES_ENABLED === "true" && isDaftraSyncEnabled(env)
  && parseWriteAllowlist(env?.DAFTRA_WRITE_ACCOUNT_IDS) !== undefined;

// Compare cleaned values only: Daftra saves addresses with a leading space + zero-width space.
const holds = (current, payload) => mismatchedKeys(current, payload).length === 0;

async function processJob(env, job, fetchImpl) {
  const id = Number(job.daftraClientId);
  try {
    const raw = await getClient({ env, id, fetchImpl });
    if (isSuspended(raw)) return { outcome: "needs_attention", errorCode: "DAFTRA_CLIENT_SUSPENDED" };
    // Rows queued before the Saudi address fields carry the old key set; never write such a payload.
    if (!["building_no", "short_address", "state"].every((key) => key in (job.payload || {}))) return { outcome: "needs_attention", errorCode: "DAFTRA_PAYLOAD_STALE" };
    const current = pickDaftraIdentity(raw);
    if (!holds(current, job.payload)) {
      if (await identityFingerprint(current) !== await identityFingerprint(pickDaftraIdentity(job.before))) {
        return { outcome: "needs_attention", errorCode: "DAFTRA_CHANGED_IN_DAFTRA", daftraAfter: current };
      }
      await putClient({ env, id, body: buildDaftraPut(raw, job.payload), fetchImpl });
    }
    const after = pickDaftraIdentity(await getClient({ env, id, fetchImpl }));
    return holds(after, job.payload) ? { outcome: "done", daftraAfter: after }
      : { outcome: "needs_attention", errorCode: "DAFTRA_VERIFY_MISMATCH", daftraAfter: after };
  } catch (error) {
    const code = error instanceof DaftraError ? error.code : "DAFTRA_WRITE_FAILED";
    return { outcome: isRetryableDaftraError(error) ? "retry" : "needs_attention", errorCode: code, errorDetail: error?.detail || "" };
  }
}

export async function runDaftraOutbox(env, { getDatabase, fetchImpl = fetch, logger = console, maxJobs = 5 } = {}) {
  const daftra = getDatabase(env).daftra;
  const outcomes = [];
  const accountIds = parseWriteAllowlist(env?.DAFTRA_WRITE_ACCOUNT_IDS);
  if (accountIds === undefined) return { processed: 0, outcomes };
  for (let i = 0; i < maxJobs; i += 1) {
    const job = await daftra.claimOutbox({ accountIds });
    if (!job) break;
    const r = await processJob(env, job, fetchImpl);
    await daftra.recordOutbox({ outboxId: job.id, expectedVersion: job.version, outcome: r.outcome, errorCode: r.errorCode || "",
      errorDetail: r.errorDetail || "", daftraAfter: r.daftraAfter ?? null });
    outcomes.push(r.outcome);
    const log = { outboxId: Number(job.id), daftraClientId: Number(job.daftraClientId), attempt: Number(job.attempts) || 0,
      outcome: r.outcome, code: r.errorCode || "" };
    if (r.outcome === "done") logger.info("Daftra client update", log); else logger.warn("Daftra client update not done", log);
  }
  return { processed: outcomes.length, outcomes };
}

export function scheduleDaftraOutbox(event, env, ctx, { getDatabase, prepareEnv = (value) => value, fetchImpl, logger = console } = {}) {
  if (event?.cron !== MONITORING_ALERT_CRON || !isDaftraWritesEnabled(env)) return false;
  ctx.waitUntil(
    Promise.resolve()
      .then(() => runDaftraOutbox(prepareEnv(env), { getDatabase, fetchImpl, logger }))
      .catch((error) => logger.error("Daftra outbox failed", { code: String(error?.code || "").slice(0, 64), status: Number(error?.status) || 0 }))
  );
  return true;
}
