import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createRouteHandlers } from "../src/routeHandlers.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true",
  INSTALLATION_HTTP_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const CSV = [
  "Date,Description,Reference,Debit,Credit,Balance",
  "05/12/2026,Transfer from ZAMIL,CLM-2026-000001,,345.00,1345.00",
  "06/12/2026,Fee,FEE-1,5.00,,1340.00",
].join("\n");

const setup = (role, { reply = () => ({ ok: true, replayed: false }), owner = false } = {}) => {
  const calls = [];
  const store = new Proxy({}, { get: (_t, method) => async (args) => { calls.push([method, args]); return reply(method, args); } });
  const service = createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store, installation: store }), json,
    systemAuthority: { isSystemOwner: async () => owner },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "22", role } : null) });
  return { routes: service.installation, calls };
};
const req = (method, body, { path = "/x", headers = {} } = {}) => new Request(`https://api.test${path}`, { method,
  body: body === undefined ? undefined : typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body),
  headers: { "content-type": "application/json", "idempotency-key": KEY, ...headers } });
const post = (body, opts) => req("POST", body, opts);
const get = (path = "/x") => new Request(`https://api.test${path}`);
const codeOf = async (res) => (await res.json()).code;

const ROUTES = JSON.parse(await readFile(new URL("./fixtures/installationRoutes.json", import.meta.url), "utf8"));
const lower = (name) => name[0].toLowerCase() + name.slice(1);
const READS = ROUTES.filter(([, method]) => method === "GET").map(([name]) => lower(name));
// A minimal valid body per write, so a refusal can only come from role or switch checks.
const RULE = { side: "claim", workType: "Installation", customerAccountId: 4, basis: "per_unit", amount: "150.00", effectiveFrom: "2026-12-01",
  sourceReference: "Contract 2026" };
const WRITES = {
  accrualsApprove: [{ items: [{ id: 1, version: 1 }] }],
  accrualManualPrice: [{ expectedVersion: 1, basis: "per_order", amount: "90.00", reason: "agreed by phone" }, { id: "3" }],
  accrualReleasePay: [{ reason: "paid outside" }, { id: "3" }],
  priceRuleCreate: [{ rule: RULE }],
  priceRuleAction: [{ expectedVersion: 1, action: "retire" }, { id: "3" }],
  entitySourceSave: [{ sourceKey: "zamil", customerAccountId: 4 }],
  settingsSave: [{ expectedVersion: 1, settings: { alertReservedDays: 4 } }],
  claimCycle: [{ cycle: "weekly" }, { id: "4" }],
  claimIssue: [{ expectedVersion: 1, expectedLineCount: 3, expectedGross: "690.00" }, { id: "5" }],
  claimCorrection: [{ expectedLineCount: 1, expectedGross: "115.00" }, { id: "5" }],
  claimInvoice: [{ expectedVersion: 2, invoiceNumber: "INV-1" }, { id: "5" }],
  claimDelivery: [{ channel: "email", recipient: "ap@zamil.test", outcome: "sent" }, { id: "5" }],
  claimLineAdjustment: [{ kind: "write_off", amount: "5.00", reason: "rounding" }, { id: "6" }],
  bankProfileSave: [{ name: "Rajhi v2", bank: "alrajhi", mapping: { date: ["Date"] } }],
  bankAssign: [{ customerAccountId: 4 }, { id: "7" }],
  bankAllocate: [{ statementId: 5, lineIds: [1, 2], amount: "460.00" }, { id: "7" }],
  settlementCycle: [{ cycle: "monthly" }, { id: "8" }],
  settlementReserve: [{ expectedVersion: 1, expectedLineCount: 2, expectedNet: "850.00" }, { id: "9" }],
  settlementConfirm: [{ expectedVersion: 2, bankTransactionId: 7 }, { id: "9" }],
  settlementCancel: [{ expectedVersion: 2, reason: "wrong account" }, { id: "9" }],
  deductionCreate: [{ contractorTechnicianId: 8, amount: "150.00", reason: "damaged unit" }],
  deductionDecision: [{ expectedVersion: 1, decision: "approve" }, { id: "10" }],
  deductionAdjust: [{ amount: "20.00", reason: "partial refund" }, { id: "10" }],
};

test("every installation route resolves, is handled, and the fixture lists them all", async () => {
  const source = await readFile(new URL("../src/routeMatcher.js", import.meta.url), "utf8");
  const ids = [...source.matchAll(/id: "(financeInst[A-Za-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.sort(), ROUTES.map(([name]) => `financeInst${name}`).sort());
  const handlers = createRouteHandlers({ awV2: { installation: new Proxy({}, { get: () => () => "ok" }) } });
  for (const [name, method, path] of ROUTES) {
    const concrete = `/api/accounting/installations/${path.replace(":id", "12")}`;
    const match = matchRoute(concrete, method);
    assert.equal(match?.id, `financeInst${name}`, `${method} ${concrete}`);
    if (path.includes(":id")) assert.equal(match.params.id, "12");
    assert.equal(typeof handlers[match.id], "function");
    assert.equal(typeof setup("accountant").routes[lower(name)], "function", lower(name));
  }
  assert.deepEqual(Object.keys(WRITES).sort().concat(READS, ["priceRulePreview", "bankImportPreview", "bankImport"]).sort(),
    ROUTES.map(([name]) => lower(name)).sort(), "every route is exercised below");
});

test("every read accepts accountant and admin and refuses a technician", async () => {
  for (const name of READS) {
    for (const [role, status] of [["accountant", 200], ["admin", 200], ["technician", 403]]) {
      const { routes, calls } = setup(role);
      const res = await routes[name](get(), { id: "3" }, ON);
      assert.equal(res.status, status, `${name} as ${role}`);
      if (status === 200) assert.equal(calls[0][1].actorUserId, 22, name);
      else assert.equal(calls.length, 0);
    }
  }
});

test("every write runs for the accountant and refuses the admin before reaching SQL", async () => {
  for (const [name, [body, params = {}]] of Object.entries(WRITES)) {
    const acc = setup("accountant");
    const ok = await acc.routes[name](name === "settingsSave" ? req("PUT", body) : post(body), params, ON);
    assert.ok([200, 201].includes(ok.status), `${name}: ${ok.status} ${JSON.stringify(await ok.clone().json())}`);
    assert.equal(acc.calls.length, 1, name);
    assert.equal(acc.calls[0][1].actorUserId, 22);
    assert.equal(acc.calls[0][1].idempotencyKey, KEY);
    assert.match(acc.calls[0][1].fingerprint, /^[0-9a-f]{64}$/);
    const adm = setup("admin");
    const refused = await adm.routes[name](post(body), params, ON);
    assert.equal(refused.status, 403, name);
    assert.equal(adm.calls.length, 0, name);
  }
  // The one exception: the system owner (admin) may confirm a settlement transfer; a non-owner admin is refused before SQL.
  const [confirmBody, confirmParams] = WRITES.settlementConfirm;
  const owner = setup("admin", { owner: true });
  assert.equal((await owner.routes.settlementConfirm(post(confirmBody), confirmParams, ON)).status, 200);
  assert.equal(owner.calls.length, 1);
  assert.equal(owner.calls[0][1].actorUserId, 22);
  const notOwner = setup("admin");
  const denied = await notOwner.routes.settlementConfirm(post(confirmBody), confirmParams, ON);
  assert.equal(denied.status, 403); assert.equal(await codeOf(denied), "FIN_OWNER_REQUIRED");
  assert.equal(notOwner.calls.length, 0);
  // Every other write stays accountant-only even for the owner.
  for (const [name, [body, params = {}]] of Object.entries(WRITES)) {
    if (name === "settlementConfirm") continue;
    const ownerTry = setup("admin", { owner: true });
    const res = await ownerTry.routes[name](name === "settingsSave" ? req("PUT", body) : post(body), params, ON);
    assert.equal(res.status, 403, `${name} as owner admin`);
    assert.equal(ownerTry.calls.length, 0, name);
  }
  for (const name of ["priceRulePreview", "bankImportPreview", "bankImport"]) {
    const { routes, calls } = setup("admin");
    assert.equal((await routes[name](post({ rule: RULE }), {}, ON)).status, 403, name);
    assert.equal(calls.length, 0);
  }
});

test("switches: installation off is 503 INSTALLATION_DISABLED; finance writes off blocks writes only", async () => {
  for (const off of ["INSTALLATION_HTTP_ENABLED", "FINANCE_HTTP_ENABLED", "AW_V2_HTTP_ENABLED"]) {
    const { routes } = setup("accountant");
    const read = await routes.summary(get(), {}, { ...ON, [off]: "false" });
    assert.equal(read.status, 503); assert.equal(await codeOf(read), "INSTALLATION_DISABLED");
    const write = await routes.claimCycle(post({ cycle: "weekly" }), { id: "4" }, { ...ON, [off]: undefined });
    assert.equal(write.status, 503); assert.equal(await codeOf(write), "INSTALLATION_DISABLED");
  }
  const { routes } = setup("accountant");
  const write = await routes.claimCycle(post({ cycle: "weekly" }), { id: "4" }, { ...ON, FINANCE_WRITES_ENABLED: "false" });
  assert.equal(write.status, 503); assert.equal(await codeOf(write), "FINANCE_WRITES_DISABLED");
  assert.equal((await routes.summary(get(), {}, { ...ON, FINANCE_WRITES_ENABLED: "false" })).status, 200);
});

test("bodies: unknown keys, the actor in the body, numbers for money and bad dates are refused", async () => {
  const send = async (name, body, params = {}) => { const res = await setup("accountant").routes[name](post(body), params, ON); return [res.status, await codeOf(res)]; };
  assert.deepEqual(await send("priceRuleCreate", { rule: RULE, actorUserId: 1 }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("priceRuleCreate", { rule: { ...RULE, extra: 1 } }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("priceRuleCreate", { rule: { ...RULE, amount: 150 } }), [400, "AW_MONEY_FORMAT_INVALID"]);
  assert.deepEqual(await send("priceRuleCreate", { rule: { ...RULE, effectiveFrom: "2026-13-01" } }), [400, "AW_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("priceRuleCreate", { rule: { ...RULE, side: "both" } }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("priceRuleCreate", { rule: { ...RULE, autoApprove: "yes" } }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("accrualsApprove", { items: [] }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("accrualsApprove", { items: Array.from({ length: 501 }, (_, i) => ({ id: i + 1, version: 1 })) }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("accrualsApprove", { items: [{ id: 1, version: 1, status: "approved" }] }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("accrualManualPrice", { expectedVersion: 1, basis: "per_order", amount: "9.00", reason: "ok" }, { id: "3" }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("entitySourceSave", { sourceKey: "Zamil Co", customerAccountId: 4 }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("claimDelivery", { channel: "fax", recipient: "x", outcome: "sent" }, { id: "5" }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("claimLineAdjustment", { kind: "dispute_cleared", amount: "5.00", reason: "settled" }, { id: "6" }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("deductionDecision", { expectedVersion: 1, decision: "dismiss", note: "no" }, { id: "10" }), [400, "INST_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("bankAllocate", { statementId: 5, lineIds: [], amount: "1.00" }, { id: "7" }), [400, "INST_PAYLOAD_INVALID"]);
  const settings = async (s) => { const res = await setup("accountant").routes.settingsSave(req("PUT", { expectedVersion: 1, settings: s }), {}, ON); return res.status; };
  assert.equal(await settings({ alertReservedDays: 61 }), 400);
  assert.equal(await settings({ alertReservedDays: 2.5 }), 400);
  assert.equal(await settings({ startDate: "2026-01-01" }), 400);
  assert.equal(await settings({}), 400);
  // A settlement holding only copper reimbursements has no pay lines: 0 lines is accepted for the reserve only.
  const reserve = setup("accountant");
  assert.equal((await reserve.routes.settlementReserve(post({ expectedVersion: 1, expectedLineCount: 0, expectedNet: "300.00" }), { id: "9" }, ON)).status, 200);
  assert.equal(reserve.calls[0][1].expectedLineCount, 0);
  for (const expectedLineCount of [-1, 1.5, "0", null]) {
    assert.deepEqual(await send("settlementReserve", { expectedVersion: 1, expectedLineCount, expectedNet: "300.00" }, { id: "9" }), [400, "INST_PAYLOAD_INVALID"]);
  }
  assert.deepEqual(await send("claimIssue", { expectedVersion: 1, expectedLineCount: 0, expectedGross: "0.00" }, { id: "5" }), [400, "INST_PAYLOAD_INVALID"]);
  // Clearing a dispute sends no amount.
  const { routes, calls } = setup("accountant");
  assert.equal((await routes.claimLineAdjustment(post({ kind: "dispute_cleared", reason: "settled" }), { id: "6" }, ON)).status, 200);
  assert.equal(calls[0][1].amount, null);
});

test("accrual list: the filter comes from the query; approved and unknown values are refused", async () => {
  const { routes, calls } = setup("admin");
  const res = await routes.accruals(get("/x?side=claim&status=blocked&reason=PRICE_MISSING&cityCode=&sourceKey=zamil&contractorId=8&cursor=5&limit=500"), {}, ON);
  assert.equal(res.status, 200);
  assert.deepEqual(calls[0][1].filter, { side: "claim", status: "blocked", reason: "PRICE_MISSING", sourceKey: "zamil", cityCode: null, contractorTechnicianId: 8 });
  const review = setup("admin");
  assert.equal((await review.routes.accruals(get("/x?reason=AWAITING_EXECUTION_REVIEW"), {}, ON)).status, 200);
  assert.deepEqual(review.calls[0][1].filter, { reason: "AWAITING_EXECUTION_REVIEW" });
  assert.equal(calls[0][1].afterId, 5); assert.equal(calls[0][1].limit, 500);
  const bare = setup("admin");
  await bare.routes.accruals(get("/x"), {}, ON);
  assert.deepEqual(bare.calls[0][1].filter, {});
  for (const query of ["status=approved", "reason=OTHER", "limit=501", "sourceKey=Bad Key", "cursor=0"]) {
    const r = await setup("admin").routes.accruals(get(`/x?${query}`), {}, ON);
    assert.equal(r.status, 400, query); assert.equal(await codeOf(r), "AW_QUERY_INVALID");
  }
  const summary = setup("admin");
  await summary.routes.summary(get("/x?from=2026-12-01&to=2026-12-14"), {}, ON);
  assert.deepEqual(summary.calls[0][1], { actorUserId: 22, from: "2026-12-01", to: "2026-12-14" });
  assert.equal((await setup("admin").routes.summary(get("/x?from=2026-02-30"), {}, ON)).status, 400);
});

test("rule preview: accountant only, normalised rule, no idempotency key needed", async () => {
  const { routes, calls } = setup("accountant", { reply: () => ({ duplicate: false, resolves: { count: 40, total: "12000.00" } }) });
  const res = await routes.priceRulePreview(new Request("https://api.test/x", { method: "POST", body: JSON.stringify({ rule: RULE }),
    headers: { "content-type": "application/json" } }), {}, ON);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).resolves.count, 40);
  assert.deepEqual(calls[0], ["previewPriceRule", { rule: { ...RULE, contractorTechnicianId: null, cityCode: null, autoApprove: false }, actorUserId: 22 }]);
  // Works with writes switched off: it persists nothing.
  assert.equal((await routes.priceRulePreview(post({ rule: RULE }), {}, { ...ON, FINANCE_WRITES_ENABLED: "false" })).status, 200);
});

test("rule create reprices now only when automatic capture is on, in the execution context", async () => {
  const waited = [];
  const ctx = { waitUntil: (p) => waited.push(p) };
  const on = setup("accountant", { reply: (method) => (method === "createPriceRule" ? { ruleId: 9, version: 1, replayed: false } : { repriced: 3 }) });
  const res = await on.routes.priceRuleCreate(post({ rule: RULE }), {}, { ...ON, INSTALLATION_ACCRUALS_ENABLED: "true" }, ctx);
  assert.equal(res.status, 201);
  assert.equal((await res.json()).repriceAt, "now");
  assert.equal(waited.length, 1);
  await waited[0];
  assert.deepEqual(on.calls.map(([m]) => m), ["createPriceRule", "captureAccruals"]);
  assert.deepEqual(on.calls[1][1], { limit: 500 });
  const off = setup("accountant", { reply: () => ({ ruleId: 9, version: 1, replayed: false }) });
  const res2 = await off.routes.priceRuleCreate(post({ rule: RULE }), {}, ON, ctx);
  assert.equal((await res2.json()).repriceAt, "next_sweep");
  assert.deepEqual(off.calls.map(([m]) => m), ["createPriceRule"]);
  assert.equal(waited.length, 1);
  // A failed background capture is logged by code and never fails the request.
  const failing = setup("accountant", { reply: (method) => { if (method === "captureAccruals") throw Object.assign(new Error("boom secret"), { code: "55P03" }); return { ruleId: 9, replayed: false }; } });
  const warnings = []; const warn = console.warn; console.warn = (...args) => warnings.push(args);
  try {
    const res3 = await failing.routes.priceRuleCreate(post({ rule: RULE }), {}, { ...ON, INSTALLATION_ACCRUALS_ENABLED: "true" }, ctx);
    assert.equal(res3.status, 201);
    await waited[1];
  } finally { console.warn = warn; }
  assert.deepEqual(warnings, [["Installation reprice after rule failed", { code: "55P03" }]]);
});

test("bank statement preview parses raw bytes and writes nothing; import sends the parsed payload", async () => {
  const csv = (body = CSV, headers = {}) => req("POST", new TextEncoder().encode(body), { path: "/x?fileName=dec.csv", headers: { "content-type": "text/csv", ...headers } });
  const preview = setup("accountant");
  const res = await preview.routes.bankImportPreview(csv(), {}, ON);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true); assert.equal(body.preview.lineCount, 2);
  assert.equal(preview.calls.length, 0, "no SQL for a preview with the default profile");
  const imp = setup("accountant", { reply: () => ({ importId: 3, newCount: 2, replayed: false }) });
  const done = await imp.routes.bankImport(csv(), {}, ON);
  assert.equal(done.status, 200);
  assert.equal(imp.calls[0][0], "importBankStatement");
  const args = imp.calls[0][1];
  assert.equal(args.import.fileName, "dec.csv"); assert.equal(args.import.lines.length, 2); assert.match(args.import.fileSha256, /^[0-9a-f]{64}$/);
  assert.equal(args.idempotencyKey, KEY); assert.equal(args.actorUserId, 22); assert.match(args.fingerprint, /^[0-9a-f]{64}$/);
  // Parse errors: 400 with the row errors and no import.
  const bad = setup("accountant");
  const refused = await bad.routes.bankImport(csv("Date,Description,Reference,Debit,Credit,Balance\n99/99/2026,x,R1,,1.00,1.00"), {}, ON);
  assert.equal(refused.status, 400);
  const refusedBody = await refused.json();
  assert.equal(refusedBody.code, "INST_STATEMENT_INVALID"); assert.ok(refusedBody.errors.length >= 1);
  assert.equal(bad.calls.length, 0);
  // Over 5 MB by its declared length: 413 before reading.
  const big = await setup("accountant").routes.bankImportPreview(csv(CSV, { "content-length": String(5 * 1024 * 1024 + 1) }), {}, ON);
  assert.equal(big.status, 413); assert.equal(await codeOf(big), "INST_STATEMENT_TOO_LARGE");
  // A saved profile is looked up; an unknown one is 404.
  const prof = setup("accountant", { reply: () => ({ bankProfiles: [{ id: 2, mapping: { columns: {} } }] }) });
  const missing = await prof.routes.bankImportPreview(req("POST", new TextEncoder().encode(CSV), { path: "/x?profileId=5", headers: { "content-type": "text/csv" } }), {}, ON);
  assert.equal(missing.status, 404); assert.equal(await codeOf(missing), "INST_PROFILE_NOT_FOUND");
  assert.deepEqual(prof.calls[0], ["readLookups", { actorUserId: 22 }]);
  // The import needs an idempotency key; the preview does not.
  const nokey = await setup("accountant").routes.bankImport(new Request("https://api.test/x", { method: "POST", body: CSV, headers: { "content-type": "text/csv" } }), {}, ON);
  assert.equal(nokey.status, 400); assert.equal(await codeOf(nokey), "AW_IDEMPOTENCY_INVALID");
});

test("SQL codes pass through with their status; others are 503 without detail", async () => {
  const fail = (error) => setup("accountant", { reply: () => { throw error; } });
  const res = await fail({ code: "PT409", message: "INST_VERSION_CONFLICT" }).routes.claimCycle(post({ cycle: "weekly" }), { id: "4" }, ON);
  assert.equal(res.status, 409); assert.equal(await codeOf(res), "INST_VERSION_CONFLICT");
  const nf = await fail({ code: "P0001", message: "INST_STATEMENT_NOT_FOUND" }).routes.claim(get(), { id: "4" }, ON);
  assert.equal(nf.status, 404);
  const errors = []; const original = console.error; console.error = (...a) => errors.push(a);
  try {
    const other = await fail({ code: "XX000", message: "relation secret_table" }).routes.summary(get(), {}, ON);
    assert.equal(other.status, 503); assert.deepEqual(await other.json(), { code: "AW_V2_UNAVAILABLE", message: "AW_V2_UNAVAILABLE" });
  } finally { console.error = original; }
});
