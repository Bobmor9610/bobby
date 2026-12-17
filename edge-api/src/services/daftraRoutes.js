// edge-api/src/services/daftraRoutes.js
// Daftra client matching routes (D1, docs/superpowers/specs/2026-12-17-daftra-client-sync-design.md). Area "daftra":
// the AW and finance switches plus DAFTRA_SYNC_ENABLED (absent from wrangler.toml; the owner sets it).
// Reads: accountant and admin. Decisions, account creation and "pull now": accountant. Nothing here writes to Daftra.
import { AW_V2_ROLES, AwV2Error, expectedVersion, invalid, onlyKeys, positiveId, text, workerRequestId } from "./awV2Common.js";
import { cursorFrom, limitFrom } from "./awV2Normalizers.js";
import { daftraConfig } from "./daftraClients.js";
import { runDaftraClientPull } from "./daftraClientSync.js";
import { accountPayload } from "./financeRoutes.js";

const READ = [...AW_V2_ROLES.accountingRead];
const ACC = [...AW_V2_ROLES.accountant];
const LISTS = Object.freeze(["suggested", "needs_review", "linked", "conflict", "unmatched", "missing"]);
const DECISIONS = Object.freeze(["confirm", "reject", "unlink", "accept"]);
const P = "DAFTRA_PAYLOAD_INVALID";

const id = (params) => positiveId(params.id, "AW_PAYLOAD_INVALID");

export function createDaftraRoutes({ runtime, getDatabase, fetchImpl = (...args) => fetch(...args) }) {
  const { command, read, handle, access, json } = runtime;
  const area = "daftra";
  const c = (method, name, normalize, extra = {}) => command({ area, roles: ACC, store: "daftra", method, command: name, normalize, ...extra });
  const r = (call) => read({ area, roles: READ, call });
  const actor = (a) => ({ actorUserId: a.userId });

  return {
    status: handle(async (request, _params, env) => {
      const a = await access(request, env, { area, roles: READ });
      return json({ ...(await a.daftra.readStatus(actor(a))), configured: Boolean(daftraConfig(env)) }, 200, request, env);
    }),
    queue: r((a, _p, url) => {
      const list = url.searchParams.get("list") || "suggested";
      if (!LISTS.includes(list)) invalid("AW_QUERY_INVALID");
      return a.daftra.readQueue({ ...actor(a), list, afterId: cursorFrom(url), limit: limitFrom(url) });
    }),
    linkDecision: c("decideLink", "daftra_decide_link", (b, p) => {
      onlyKeys(b, ["expectedVersion", "decision", "reason"], P);
      if (!DECISIONS.includes(b.decision)) invalid(P);
      const reason = text(b.reason, 500);
      if (b.decision !== "confirm" && reason.length < 3) invalid("DAFTRA_REASON_REQUIRED");
      return { linkId: id(p), expectedVersion: expectedVersion(b.expectedVersion), decision: b.decision, reason: reason || null };
    }),
    createAccount: c("createAccount", "daftra_create_account", (b, p) => {
      onlyKeys(b, ["payload"], P);
      const payload = accountPayload(b.payload);
      if (payload.kind !== "company") invalid(P);
      return { daftraClientId: id(p), payload };
    }, { creates: true }),
    // Opens the run now (so "too soon" and "already running" reach the accountant), reads Daftra in the background.
    pull: handle(async (request, _params, env, ctx) => {
      const a = await access(request, env, { area, roles: ACC, write: true });
      if (!daftraConfig(env)) throw new AwV2Error("DAFTRA_NOT_CONFIGURED", 503);
      const started = await a.daftra.startPull({ triggeredByUserId: a.userId });
      const runId = Number(started?.runId);
      const work = runDaftraClientPull(env, { getDatabase, fetchImpl, runId })
        .catch((error) => console.error("Daftra client pull failed", { code: String(error?.code || ""), requestId: workerRequestId(request) }));
      if (ctx?.waitUntil) ctx.waitUntil(work);
      return json({ runId, status: "running" }, 202, request, env);
    }),
  };
}
