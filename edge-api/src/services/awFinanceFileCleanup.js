// Orphan finance-file cleanup (accounting phase 1, Task 39c, ruling PR6-11). A finance upload stores the R2 object
// first and then registers it with fin_attach_file; when the attach fails, the object has no finance_files row.
// Runs once a night with the ledger invariants (03:02 Riyadh, see awFinanceAlerts.js). Deleting an object cannot be
// undone, so every doubt keeps the file:
// - only keys under finance/ that match the exact stored key shape (putFinanceFile, and the finance_files.object_key
//   check limited to the five finance_files.purpose values, copper_receipt included) are considered;
// - only objects whose R2 upload time is more than 24 h old;
// - SQL (fin_read_known_file_keys) is asked about every candidate; a key with a row is never deleted, and any error
//   or unexpected answer from that read deletes nothing in the run;
// - a non-finite clock or upload time counts as young (kept);
// - ratio brake: when more than 20% of the old, pattern-matching keys checked in the run are unknown to SQL and
//   there are more than 10 of them, nothing is deleted (a mass deletion looks like a fault, not like orphans);
// - each object is read again with head right before its delete; if it is gone or its etag or upload time changed,
//   it is skipped; at most 400 head calls and 200 deletes per run, and the first R2 error ends the run.
// The caller (awFinanceAlerts.js) also requires FINANCE_FILE_CLEANUP_ENABLED === "true".
// Database rows are never touched. Logs hold counts only (no keys: they contain user ids).
// Accepted race (PR6-11): a retry of the same upload (same user, idempotency key and bytes) more than 24 h after a
// failed attach rewrites the same key; if that happens between the head and the delete, the retried file is lost.

export const FINANCE_FILE_KEY_PATTERN = /^finance\/(company_approval|bank_proof|refund_proof|offset_proof|copper_receipt)\/[0-9]+\/[0-9a-f-]{36}\/[0-9a-f]{64}\.(jpg|png|webp|pdf)$/;
export const FINANCE_FILE_MIN_AGE_MS = 24 * 60 * 60 * 1000;
export const FINANCE_FILE_DELETE_LIMIT = 200;
export const FINANCE_FILE_HEAD_LIMIT = 400;
export const FINANCE_FILE_LIST_PAGES = 10;
export const FINANCE_FILE_BRAKE_RATIO = 0.2; // unknown / checked; strictly more than this stops the run
export const FINANCE_FILE_BRAKE_MIN_ORPHANS = 10; // the brake needs strictly more unknown keys than this
const LIST_LIMIT = 1000; // one R2 list page; also the fin_read_known_file_keys maximum

const uploadedMs = (object) => {
  const value = object?.uploaded instanceof Date ? object.uploaded.getTime() : Number.NaN;
  return Number.isFinite(value) ? value : null;
};

function usableBucket(bucket) {
  return bucket && typeof bucket.list === "function" && typeof bucket.head === "function" && typeof bucket.delete === "function"
    ? bucket : null;
}

// Database errors by SQLSTATE and HTTP status only: messages may echo the keys.
const sqlError = (error) => ({ code: String(error?.code || ""), status: Number(error?.status) || 0 });

class KnownKeysError extends Error {}

async function knownKeys(finance, keys) {
  const known = new Set();
  for (let i = 0; i < keys.length; i += LIST_LIMIT) {
    const answer = await finance.knownFileKeys({ keys: keys.slice(i, i + LIST_LIMIT) });
    if (!Array.isArray(answer?.keys) || answer.keys.some((key) => typeof key !== "string")) throw new KnownKeysError("unexpected answer");
    for (const key of answer.keys) known.add(key);
  }
  return known;
}

export async function cleanupOrphanFinanceFiles({ bucket, finance, now = Date.now(), logger = console } = {}) {
  const result = { status: "done", listed: 0, candidates: 0, known: 0, deleted: 0, skipped: 0, truncated: false, capped: false, brake: false };
  const r2 = usableBucket(bucket);
  if (!r2) return { ...result, status: "no_bucket" };
  const orphans = [];
  let stage = "list";
  try {
    // Phase 1: list and ask SQL. Nothing is deleted before every page has been answered.
    let cursor;
    for (let page = 0; page < FINANCE_FILE_LIST_PAGES; page += 1) {
      stage = "list";
      const listing = await r2.list({ prefix: "finance/", limit: LIST_LIMIT, ...(cursor ? { cursor } : {}) });
      const objects = Array.isArray(listing?.objects) ? listing.objects : [];
      result.listed += objects.length;
      const candidates = [];
      for (const object of objects) {
        const key = typeof object?.key === "string" ? object.key : "";
        const uploaded = uploadedMs(object);
        // Fail closed on time: a non-number clock (no coercion) or upload time makes the object young.
        const age = typeof now === "number" && uploaded !== null ? now - uploaded : Number.NaN;
        if (!FINANCE_FILE_KEY_PATTERN.test(key) || !Number.isFinite(age) || age <= FINANCE_FILE_MIN_AGE_MS) continue;
        if (typeof object.etag !== "string" || !object.etag) continue;
        candidates.push({ key, etag: object.etag, uploaded });
      }
      result.candidates += candidates.length;
      if (candidates.length) {
        stage = "known_keys";
        const known = await knownKeys(finance, candidates.map((c) => c.key));
        for (const candidate of candidates) {
          if (known.has(candidate.key)) result.known += 1;
          else orphans.push(candidate);
        }
      }
      result.truncated = listing?.truncated === true;
      cursor = listing?.cursor;
      if (!result.truncated || !cursor) break;
    }

    // Ratio brake, before any head or delete.
    if (orphans.length > FINANCE_FILE_BRAKE_MIN_ORPHANS && orphans.length > FINANCE_FILE_BRAKE_RATIO * result.candidates) {
      result.status = "brake";
      result.brake = true;
      logger.info("AW finance file cleanup", result);
      return result;
    }

    // Phase 2: re-check and delete, at most FINANCE_FILE_HEAD_LIMIT head calls and FINANCE_FILE_DELETE_LIMIT deletes.
    let next = 0;
    for (; next < orphans.length && next < FINANCE_FILE_HEAD_LIMIT && result.deleted < FINANCE_FILE_DELETE_LIMIT; next += 1) {
      const orphan = orphans[next];
      stage = "head";
      const current = await r2.head(orphan.key);
      if (!current || current.etag !== orphan.etag || uploadedMs(current) !== orphan.uploaded) {
        result.skipped += 1;
        continue;
      }
      stage = "delete";
      await r2.delete(orphan.key);
      result.deleted += 1;
    }
    result.capped = next < orphans.length;
  } catch (error) {
    if (stage === "known_keys") {
      result.status = "known_keys_error";
      logger.error("AW finance file cleanup known-keys read failed", sqlError(error));
    } else {
      result.status = "r2_error";
      logger.error("AW finance file cleanup R2 error", { stage, name: String(error?.name || "Error").slice(0, 50) });
    }
  }
  logger.info("AW finance file cleanup", result);
  return result;
}
