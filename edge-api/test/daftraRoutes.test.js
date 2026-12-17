// edge-api/test/daftraRoutes.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createRouteHandlers } from "../src/routeHandlers.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const ON = { AW_V2_HTTP_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true", DAFTRA_SYNC_ENABLED: "true",
  DAFTRA_SUBDOMAIN: "trkeebpro", DAFTRA_API_KEY: "test-key-not-real" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const setup = (role, { reply = () => ({ ok: true, replayed: false }), fetchImpl = async () => json({ data: [], pagination: { page_count: 1 } }) } = {}) => {
  const calls = [];
  const store = new Proxy({}, { get: (_t, method) => async (args) => { calls.push([method, args]); return reply(method, args); } });
  const service = createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store, installation: store, daftra: store }), json, fetchImpl,
    systemAuthority: { isSystemOwner: async () => false },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "22", role } : null) });
  return { routes: service.daftra, calls };
};
const post = (body, headers = {}) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", "idempotency-key": KEY, ...headers } });
const get = (path = "/x") => new Request(`https://api.test${path}`);
const codeOf = async (res) => (await res.json()).code;
const ctx = () => { const waits = []; return { waits, waitUntil: (p) => waits.push(p) }; };

test("Daftra routes resolve and are wired to handlers", () => {
  assert.deepEqual(matchRoute("/api/accounting/daftra/status", "GET"), { id: "financeDaftraStatus", params: {} });
  assert.deepEqual(matchRoute("/api/accounting/daftra/matches", "GET"), { id: "financeDaftraQueue", params: {} });
  assert.deepEqual(matchRoute("/api/accounting/daftra/matches/12/decision", "POST"), { id: "financeDaftraLinkDecision", params: { id: "12" } });
  assert.deepEqual(matchRoute("/api/accounting/daftra/clients/9901/account", "POST"), { id: "financeDaftraCreateAccount", params: { id: "9901" } });
  assert.deepEqual(matchRoute("/api/accounting/daftra/pull", "POST"), { id: "financeDaftraPull", params: {} });
  assert.equal(matchRoute("/api/accounting/daftra/matches/0/decision", "POST").id, "notFound");
  assert.equal(matchRoute("/api/accounting/daftra/clients/x/account", "POST").id, "notFound");
  const handlers = createRouteHandlers({ awV2: { daftra: {} } });
  for (const name of ["financeDaftraStatus", "financeDaftraQueue", "financeDaftraLinkDecision", "financeDaftraCreateAccount", "financeDaftraPull"]) {
    assert.equal(typeof handlers[name], "function", name);
  }
});

test("every Daftra route is closed while any of its switches is off, and never reaches the store", async () => {
  for (const off of ["AW_V2_HTTP_ENABLED", "FINANCE_HTTP_ENABLED", "DAFTRA_SYNC_ENABLED"]) {
    const { routes, calls } = setup("accountant");
    const env = { ...ON, [off]: "false" };
    for (const res of [await routes.status(get(), {}, env), await routes.queue(get(), {}, env),
      await routes.linkDecision(post({ expectedVersion: 1, decision: "confirm" }), { id: "1" }, env), await routes.pull(post({}), {}, env, ctx())]) {
      assert.equal(res.status, 503);
      assert.equal(await codeOf(res), "DAFTRA_DISABLED");
    }
    assert.deepEqual(calls, []);
  }
  const { routes, calls } = setup("accountant");
  const res = await routes.linkDecision(post({ expectedVersion: 1, decision: "confirm" }), { id: "1" }, { ...ON, FINANCE_WRITES_ENABLED: "false" });
  assert.equal(await codeOf(res), "FINANCE_WRITES_DISABLED");
  assert.deepEqual(calls, []);
});

test("reads accept accountant and admin; commands accept accountant only; others get 403 with no database call", async () => {
  for (const role of ["accountant", "admin"]) {
    const { routes, calls } = setup(role, { reply: () => ({ counts: {} }) });
    assert.equal((await routes.status(get(), {}, ON)).status, 200);
    assert.equal((await routes.queue(get("/x?list=linked"), {}, ON)).status, 200);
    assert.equal(calls.length, 2);
  }
  for (const role of ["admin", "operations_manager", "technician"]) {
    const { routes, calls } = setup(role);
    assert.equal((await routes.linkDecision(post({ expectedVersion: 1, decision: "confirm" }), { id: "1" }, ON)).status, 403);
    assert.equal((await routes.createAccount(post({ payload: { kind: "company", legalName: "شركة" } }), { id: "1" }, ON)).status, 403);
    assert.equal((await routes.pull(post({}), {}, ON, ctx())).status, 403);
    assert.deepEqual(calls, []);
  }
  for (const role of ["operations_manager", "technician"]) {
    const { routes, calls } = setup(role);
    assert.equal((await routes.status(get(), {}, ON)).status, 403);
    assert.deepEqual(calls, []);
  }
});

test("status adds whether the Daftra connection is configured, without exposing it", async () => {
  const { routes, calls } = setup("accountant", { reply: () => ({ counts: { suggested: 3 } }) });
  const body = await (await routes.status(get(), {}, ON)).json();
  assert.deepEqual(body, { counts: { suggested: 3 }, configured: true });
  assert.deepEqual(calls[0], ["readStatus", { actorUserId: 22 }]);
  const bare = await (await routes.status(get(), {}, { ...ON, DAFTRA_API_KEY: "" })).json();
  assert.equal(bare.configured, false);
  assert.equal(JSON.stringify(body).includes("test-key-not-real"), false);
});

test("queue validates the list and forwards cursor and limit", async () => {
  const { routes, calls } = setup("accountant", { reply: () => ({ items: [] }) });
  assert.equal((await routes.queue(get("/x"), {}, ON)).status, 200);
  assert.deepEqual(calls[0], ["readQueue", { actorUserId: 22, list: "suggested", afterId: null, limit: 50 }]);
  await routes.queue(get("/x?list=needs_review&cursor=40&limit=20"), {}, ON);
  assert.equal(calls[1][1].list, "needs_review");
  assert.equal(calls[1][1].afterId, 40);
  assert.equal(calls[1][1].limit, 20);
  const bad = await routes.queue(get("/x?list=everything"), {}, ON);
  assert.equal(bad.status, 400);
  assert.equal(await codeOf(bad), "AW_QUERY_INVALID");
  assert.equal(calls.length, 2);
});

test("a link decision needs a known decision, a reason except to confirm, and an idempotency key", async () => {
  const { routes, calls } = setup("accountant");
  assert.equal((await routes.linkDecision(post({ expectedVersion: 2, decision: "confirm" }), { id: "12" }, ON)).status, 200);
  const sent = calls[0][1];
  assert.equal(calls[0][0], "decideLink");
  assert.deepEqual([sent.linkId, sent.expectedVersion, sent.decision, sent.reason, sent.actorUserId, sent.idempotencyKey], [12, 2, "confirm", null, 22, KEY]);
  assert.match(sent.fingerprint, /^[0-9a-f]{64}$/);
  const refusals = [
    [post({ expectedVersion: 2, decision: "reject" }), "DAFTRA_REASON_REQUIRED"],
    [post({ expectedVersion: 2, decision: "unlink", reason: "ok" }), "DAFTRA_REASON_REQUIRED"],
    [post({ expectedVersion: 2, decision: "merge", reason: "because" }), "DAFTRA_PAYLOAD_INVALID"],
    [post({ expectedVersion: 2, decision: "confirm", actorUserId: 1 }), "DAFTRA_PAYLOAD_INVALID"],
    [post({ expectedVersion: 2, decision: "confirm" }, { "idempotency-key": "nope" }), "AW_IDEMPOTENCY_INVALID"],
  ];
  for (const [request, code] of refusals) {
    const res = await routes.linkDecision(request, { id: "12" }, ON);
    assert.equal(res.status, 400, code);
    assert.equal(await codeOf(res), code);
  }
  assert.equal(calls.length, 1);
  await routes.linkDecision(post({ expectedVersion: 2, decision: "accept", reason: "CR updated in Daftra" }), { id: "12" }, ON);
  assert.equal(calls[1][1].reason, "CR updated in Daftra");
});

test("SQL codes from the decision pass through with their status", async () => {
  const fail = (code, sqlstate = "P0001") => () => { throw Object.assign(new Error(`Supabase failed: ${code}`), { code: sqlstate, message: code }); };
  for (const [code, sqlstate, status] of [["DAFTRA_LINK_NOT_FOUND", "P0001", 404], ["DAFTRA_LINK_TAKEN", "PT409", 409], ["DAFTRA_LINK_STATE_INVALID", "PT409", 409]]) {
    const { routes } = setup("accountant", { reply: fail(code, sqlstate) });
    const res = await routes.linkDecision(post({ expectedVersion: 1, decision: "confirm" }), { id: "3" }, ON);
    assert.equal(res.status, status, code);
    assert.equal(await codeOf(res), code);
  }
});

test("create account accepts a company payload only and answers 201 on first creation", async () => {
  const { routes, calls } = setup("accountant", { reply: (method) => (method === "createAccount" ? { accountId: 77, replayed: false } : {}) });
  const payload = { kind: "company", legalName: "شركة الزامل", vatStatus: "registered", vatNumber: "300465784610003" };
  const res = await routes.createAccount(post({ payload }), { id: "9901" }, ON);
  assert.equal(res.status, 201);
  assert.deepEqual([calls[0][0], calls[0][1].daftraClientId, calls[0][1].payload], ["createAccount", 9901, payload]);
  for (const body of [{ payload: { ...payload, kind: "individual" } }, { payload, extra: 1 }]) {
    const bad = await routes.createAccount(post(body), { id: "9901" }, ON);
    assert.equal(bad.status, 400);
    assert.equal(await codeOf(bad), "DAFTRA_PAYLOAD_INVALID");
  }
  const unknownKey = await routes.createAccount(post({ payload: { ...payload, balance: "1" } }), { id: "9901" }, ON);
  assert.equal(await codeOf(unknownKey), "FIN_PAYLOAD_INVALID");
  const replay = setup("accountant", { reply: () => ({ accountId: 77, replayed: true }) });
  assert.equal((await replay.routes.createAccount(post({ payload }), { id: "9901" }, ON)).status, 200);
});

test("pull opens the run now, reads Daftra in the background with GET only, and answers 202", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => (seen.push([url, init.method]), json({ data: [{ Client: { id: 1, type: 3 } }], pagination: { page_count: 1 } }));
  const { routes, calls } = setup("accountant", { fetchImpl, reply: (method) => (method === "startPull" ? { runId: 31 } : {}) });
  const c = ctx();
  const res = await routes.pull(post({}), {}, ON, c);
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { runId: 31, status: "running" });
  assert.deepEqual(calls[0], ["startPull", { triggeredByUserId: 22 }]);
  await Promise.all(c.waits);
  assert.deepEqual(seen, [["https://trkeebpro.daftra.com/api2/clients.json?page=1&limit=100", "GET"]]);
  assert.deepEqual(calls.map((x) => x[0]), ["startPull", "ingestClients", "finishPull", "applyMatching"]);
  assert.equal(calls[1][1].runId, 31);
});

test("pull refuses without the Daftra connection and passes too-soon and running through as 409", async () => {
  const { routes, calls } = setup("accountant");
  const res = await routes.pull(post({}), {}, { ...ON, DAFTRA_SUBDOMAIN: "" }, ctx());
  assert.equal(res.status, 503);
  assert.equal(await codeOf(res), "DAFTRA_NOT_CONFIGURED");
  assert.deepEqual(calls, []);
  for (const code of ["DAFTRA_PULL_TOO_SOON", "DAFTRA_PULL_RUNNING"]) {
    const busy = setup("accountant", { reply: () => { throw Object.assign(new Error(code), { code: "PT409", message: code }); } });
    const c = ctx();
    const refused = await busy.routes.pull(post({}), {}, ON, c);
    assert.equal(refused.status, 409);
    assert.equal(await codeOf(refused), code);
    assert.equal(c.waits.length, 0);
  }
});
