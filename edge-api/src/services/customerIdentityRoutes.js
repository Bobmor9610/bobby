// edge-api/src/services/customerIdentityRoutes.js
// Billing identity of a company account (docs/superpowers/specs/2026-12-19-billing-identity-design.md section 6). Area
// "finance". Reads: accountant and admin. Preview, approve and retry: accountant. The Worker reads Daftra here (GET only);
// writes to Daftra happen only in daftraOutboxRunner.js behind DAFTRA_WRITES_ENABLED.
import { AW_V2_ROLES, AwV2Error, commandFingerprint, expectedVersion, idempotencyKey, invalid, onlyKeys, optionalId, positiveId,
  readBoundedJson, text, workerRequestId } from "./awV2Common.js";
import { DaftraError, daftraConfig, getClient } from "./daftraClients.js";
import { accountIdentity, diffFields, identityFingerprint, normalizeIdentity, pickDaftraIdentity, toDaftraIdentity } from "./customerIdentity.js";

const READ = [...AW_V2_ROLES.accountingRead];
const ACC = [...AW_V2_ROLES.accountant];
const SOURCE_KEY = /^[a-z0-9_]{2,40}$/;
const accountId = (params) => positiveId(params.id, "AW_PAYLOAD_INVALID");

function idList(value, code) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 20) invalid(code);
  return [...new Set(value.map((v) => positiveId(v, code)))];
}
function keyList(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 20) invalid("FIN_IDENTITY_INVALID");
  const keys = [...new Set(value.map((v) => String(v ?? "").trim().toLowerCase()))];
  if (keys.some((k) => !SOURCE_KEY.test(k))) invalid("FIN_IDENTITY_INVALID");
  return keys;
}
function flatIdentity(identity) {
  const { nationalAddress = {}, ...rest } = identity;
  return { ...rest, ...Object.fromEntries(Object.entries(nationalAddress).map(([k, v]) => [`nationalAddress.${k}`, v])) };
}

export function createCustomerIdentityRoutes({ runtime, fetchImpl = (...args) => fetch(...args) }) {
  const { access, handle, json } = runtime;
  const area = "finance";

  // The Daftra record must be this account's linked primary; returns the raw record.
  const daftraOn = (env) => env?.DAFTRA_SYNC_ENABLED === "true" && Boolean(daftraConfig(env));
  async function readDaftra(env, current, daftraClientId) {
    if (env?.DAFTRA_SYNC_ENABLED !== "true") throw new AwV2Error("DAFTRA_DISABLED", 503);
    const source = (current.sources || []).find((s) => Number(s.client?.daftraClientId) === daftraClientId);
    if (!source || source.linkStatus !== "linked" || source.role !== "primary") throw new AwV2Error("DAFTRA_NOT_LINKED", 409);
    if (!daftraConfig(env)) throw new AwV2Error("DAFTRA_NOT_CONFIGURED", 503);
    try {
      return await getClient({ env, id: daftraClientId, fetchImpl });
    } catch (error) {
      if (error instanceof DaftraError && error.code === "DAFTRA_CLIENT_GONE") throw new AwV2Error("DAFTRA_CLIENT_GONE", 409);
      throw new AwV2Error("DAFTRA_UNREACHABLE", 503);
    }
  }

  function selection(b) {
    return { daftraClientId: optionalId(b.daftraClientId, "FIN_IDENTITY_INVALID"),
      duplicateDaftraClientIds: idList(b.duplicateDaftraClientIds, "DAFTRA_DUPLICATE_INVALID"),
      invoiceBranchId: optionalId(b.invoiceBranchId, "FIN_BRANCH_INVALID"), sourceKeys: keyList(b.sourceKeys) };
  }

  return {
    read: handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles: READ });
      const out = await a.finance.readIdentity({ accountId: accountId(params), actorUserId: a.userId });
      return json({ ...out, daftraConfigured: daftraOn(env) }, 200, request, env);
    }),

    preview: handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles: ACC });
      const b = await readBoundedJson(request);
      onlyKeys(b, ["identity", "invoiceBranchId", "daftraClientId", "duplicateDaftraClientIds", "sourceKeys"], "FIN_IDENTITY_INVALID");
      const sel = selection(b);
      const { value, errors } = normalizeIdentity(b.identity);
      if (Object.keys(errors).length) return json({ fieldErrors: errors, identity: value }, 200, request, env);
      const current = await a.finance.readIdentity({ accountId: accountId(params), actorUserId: a.userId });
      const rentit = { changes: diffFields(flatIdentity(accountIdentity(current.account)), flatIdentity(value)) };
      let daftra = null;
      if (sel.daftraClientId) {
        const before = pickDaftraIdentity(await readDaftra(env, current, sel.daftraClientId));
        const after = toDaftraIdentity(value);
        daftra = { clientId: sel.daftraClientId, before, after, changes: diffFields(before, after), previewToken: await identityFingerprint(before) };
      }
      const duplicates = (current.sources || []).filter((s) => sel.duplicateDaftraClientIds.includes(Number(s.client?.daftraClientId)));
      return json({ fieldErrors: {}, identity: value, rentit, daftra, duplicates }, 200, request, env);
    }),

    approve: handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles: ACC, write: true });
      const key = idempotencyKey(request);
      const b = await readBoundedJson(request);
      onlyKeys(b, ["identity", "invoiceBranchId", "daftraClientId", "duplicateDaftraClientIds", "sourceKeys", "evidenceFileId", "reason",
        "expectedVersion", "previewToken"], "FIN_IDENTITY_INVALID");
      const sel = selection(b);
      const { value, errors } = normalizeIdentity(b.identity);
      if (Object.keys(errors).length) invalid("FIN_IDENTITY_INVALID");
      const reason = text(b.reason, 500);
      if (reason.length < 3) invalid("AW_REASON_REQUIRED");
      const evidenceFileId = optionalId(b.evidenceFileId, "FIN_EVIDENCE_INVALID");
      if (!evidenceFileId) invalid("FIN_EVIDENCE_INVALID");
      const id = accountId(params);
      const payload = { identity: value, ...sel, evidenceFileId, reason, daftraPayload: sel.daftraClientId ? toDaftraIdentity(value) : null };
      let daftraBefore = null;
      if (sel.daftraClientId) {
        const current = await a.finance.readIdentity({ accountId: id, actorUserId: a.userId });
        daftraBefore = pickDaftraIdentity(await readDaftra(env, current, sel.daftraClientId));
        if (await identityFingerprint(daftraBefore) !== String(b.previewToken || "")) throw new AwV2Error("DAFTRA_CHANGED_SINCE_PREVIEW", 409);
      }
      const input = { accountId: id, expectedVersion: expectedVersion(b.expectedVersion), payload };
      const fingerprint = await commandFingerprint("cust_approve_identity", input);
      const out = await a.finance.approveIdentity({ ...input, daftraBefore, idempotencyKey: key, fingerprint, actorUserId: a.userId,
        workerRequestId: workerRequestId(request) });
      return json(out, 200, request, env);
    }),

    retry: handle(async (request, params, env) => {
      const a = await access(request, env, { area, roles: ACC, write: true });
      const key = idempotencyKey(request);
      const b = await readBoundedJson(request);
      onlyKeys(b, ["expectedVersion", "acceptCurrentDaftra"], "AW_PAYLOAD_INVALID");
      const outboxId = positiveId(params.outboxId, "AW_PAYLOAD_INVALID");
      let newBefore = null;
      if (b.acceptCurrentDaftra === true) {
        const current = await a.finance.readIdentity({ accountId: accountId(params), actorUserId: a.userId });
        const row = (current.outbox || []).find((o) => Number(o.id) === outboxId);
        if (!row) throw new AwV2Error("DAFTRA_OUTBOX_NOT_FOUND", 404);
        newBefore = pickDaftraIdentity(await readDaftra(env, current, Number(row.daftraClientId)));
      }
      const input = { outboxId, expectedVersion: expectedVersion(b.expectedVersion), newBefore };
      const fingerprint = await commandFingerprint("daftra_outbox_retry", input);
      const out = await a.finance.retryIdentityWrite({ ...input, idempotencyKey: key, fingerprint, actorUserId: a.userId,
        workerRequestId: workerRequestId(request) });
      return json(out, 200, request, env);
    }),
  };
}
