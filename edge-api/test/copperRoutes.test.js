// edge-api/test/copperRoutes.test.js
// Zamil copper claims (copper A): Worker routes behind INSTALLATION_COPPER_ENABLED. Fake runtime and stores, as in
// installationRoutes.test.js; SQL is covered by supabase/tests/installation_copper_claims.sql.
import assert from "node:assert/strict";
import test from "node:test";
import { COPPER_RPC, buildRpcBody } from "../src/db/awFinanceRpc.js";
import { ROUTE_REQUEST_BODY_LIMITS } from "../src/modules/requestBodyLimit.js";
import { enforceSecurityRateLimit } from "../src/modules/securityGateway.js";
import { matchRoute } from "../src/routeMatcher.js";
import { createRouteHandlers } from "../src/routeHandlers.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true",
  INSTALLATION_HTTP_ENABLED: "true", INSTALLATION_COPPER_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3, 4]);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const setup = (role, { reply = () => ({ ok: true, replayed: false }), owner = false, file = null } = {}) => {
  const calls = [];
  const store = (group, extra = {}) => new Proxy(extra, { get: (t, method) => t[method]
    || (async (args) => { calls.push([group, method, args]); return reply(method, args); }) });
  const finance = store("finance", {
    attachFile: async (args) => { calls.push(["finance", "attachFile", args]); return { id: 55, replayed: false }; },
    getFile: async (fileId) => { calls.push(["finance", "getFile", fileId]); return file; },
  });
  const service = createAwV2Service({
    getDatabase: () => ({ awV2: store("awV2"), finance, installation: store("installation"), copper: store("copper") }), json,
    systemAuthority: { isSystemOwner: async () => owner },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "22", role } : null),
    createStorage: () => ({ fileExists: async () => false, uploadFile: async (_b, key, type) => calls.push(["r2", "upload", key, type]),
      getFileResponse: async (key) => { calls.push(["r2", "get", key]); return new Response("receipt-bytes"); } }),
  });
  return { routes: service.copper, calls };
};
const post = (body, headers = {}) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body),
  headers: { "content-type": "application/json", "idempotency-key": KEY, ...headers } });
const get = (path = "/x") => new Request(`https://api.test${path}`);
const codeOf = async (res) => (await res.clone().json()).code;
const copperCalls = (calls) => calls.filter(([group]) => group === "copper");

// [route id, method, concrete path, expected params]
const ROUTES = [
  ["copperTechRecord", "POST", "/api/technician/orders/41/copper-claims", { orderId: "41" }],
  ["copperTechList", "GET", "/api/technician/copper-claims", {}],
  ["copperTechCancel", "POST", "/api/technician/copper-claims/7/cancel", { id: "7" }],
  ["copperClaims", "GET", "/api/accounting/installations/copper-claims", {}],
  ["copperClaim", "GET", "/api/accounting/installations/copper-claims/7", { id: "7" }],
  ["copperReceipt", "GET", "/api/accounting/installations/copper-claims/7/receipt", { id: "7" }],
  ["copperCancel", "POST", "/api/accounting/installations/copper-claims/7/cancel", { id: "7" }],
  ["copperSubmit", "POST", "/api/accounting/installations/copper-claims/7/submit", { id: "7" }],
  ["copperDecision", "POST", "/api/accounting/installations/copper-claims/7/decision", { id: "7" }],
  ["copperFinalize", "POST", "/api/accounting/installations/copper-claims/7/finalize", { id: "7" }],
  ["copperInvoices", "GET", "/api/accounting/installations/copper-invoices", {}],
  ["copperInvoice", "GET", "/api/accounting/installations/copper-invoices/9", { id: "9" }],
  ["copperInvoiceCreate", "POST", "/api/accounting/installations/copper-invoices", {}],
  ["copperInvoiceNumber", "POST", "/api/accounting/installations/copper-invoices/9/invoice-number", { id: "9" }],
  ["copperInvoiceCancel", "POST", "/api/accounting/installations/copper-invoices/9/cancel", { id: "9" }],
];
const lower = (id) => id.replace(/^copper/, "").replace(/^./, (c) => c.toLowerCase());
const ACCOUNTING_READS = ["claims", "claim", "invoices", "invoice"];
// A minimal valid body per accountant write, so a refusal can only come from role or switch checks.
const WRITES = {
  cancel: [{ expectedVersion: 1, reason: "recorded twice" }, { id: "7" }],
  submit: [{ expectedVersion: 1, zamilRequestNumber: "ZR-1001" }, { id: "7" }],
  decision: [{ expectedVersion: 2, decision: "partial", approvedAmount: "200.00", note: "Zamil approved less" }, { id: "7" }],
  finalize: [{ expectedVersion: 3, choice: "approved", reason: "technician over-bought" }, { id: "7" }],
  invoiceCreate: [{ claimIds: [3, 4], expectedNet: "500.00" }, {}],
  invoiceNumber: [{ expectedVersion: 1, invoiceNumber: "INV-2026-77" }, { id: "9" }],
  invoiceCancel: [{ expectedVersion: 1, reason: "wrong claims" }, { id: "9" }],
};
const receiptForm = ({ meters = "12.50", receiptAmount = "300.00", note = "bought at Riyadh store", file = PNG, type = "image/png" } = {}) => {
  const form = new FormData();
  if (file) form.append("file", new File([file], "receipt.png", { type }));
  // null leaves the field out.
  if (meters !== null) form.append("meters", meters);
  if (receiptAmount !== null) form.append("receiptAmount", receiptAmount);
  if (note !== null) form.append("note", note);
  return new Request("https://api.test/x", { method: "POST", body: form, headers: { "idempotency-key": KEY } });
};
const noStorage = (calls) => !calls.some(([group, method]) => group === "r2" || method === "attachFile" || method === "recordClaim");

test("every copper route resolves, is handled, and exists on the service", () => {
  const handlers = createRouteHandlers({ awV2: { copper: new Proxy({}, { get: () => () => "ok" }) } });
  const { routes } = setup("accountant");
  for (const [id, method, path, params] of ROUTES) {
    assert.deepEqual(matchRoute(path, method), { id, params }, `${method} ${path}`);
    assert.equal(typeof handlers[id], "function", id);
    assert.equal(typeof routes[lower(id)], "function", lower(id));
  }
  assert.equal(matchRoute("/api/accounting/installations/copper-claims/abc", "GET").id, "notFound");
  assert.equal(matchRoute("/api/technician/orders/ORD-41/copper-claims", "POST").params.orderId, "ORD-41");
  // The technician upload gets the same 11 MiB ceiling as the other finance uploads.
  assert.equal(ROUTE_REQUEST_BODY_LIMITS.copperTechRecord, 11 * 1024 * 1024);
});

test("the copper switch off is 503 INSTALLATION_COPPER_DISABLED on reads and writes", async () => {
  for (const off of ["INSTALLATION_COPPER_ENABLED", "INSTALLATION_HTTP_ENABLED", "FINANCE_HTTP_ENABLED", "AW_V2_HTTP_ENABLED"]) {
    const { routes, calls } = setup("accountant");
    const read = await routes.claims(get(), {}, { ...ON, [off]: "false" });
    assert.equal(read.status, 503, off); assert.equal(await codeOf(read), "INSTALLATION_COPPER_DISABLED");
    const write = await routes.submit(post(WRITES.submit[0]), WRITES.submit[1], { ...ON, [off]: undefined });
    assert.equal(write.status, 503, off); assert.equal(await codeOf(write), "INSTALLATION_COPPER_DISABLED");
    const tech = setup("technician");
    const upload = await tech.routes.techRecord(receiptForm(), { orderId: "41" }, { ...ON, [off]: "false" });
    assert.equal(upload.status, 503, off); assert.equal(await codeOf(upload), "INSTALLATION_COPPER_DISABLED");
    assert.equal(calls.length + tech.calls.length, 0);
  }
});

test("finance writes off is 503 FINANCE_WRITES_DISABLED on writes only", async () => {
  const off = { ...ON, FINANCE_WRITES_ENABLED: "false" };
  const { routes, calls } = setup("accountant");
  const write = await routes.invoiceCreate(post(WRITES.invoiceCreate[0]), {}, off);
  assert.equal(write.status, 503); assert.equal(await codeOf(write), "FINANCE_WRITES_DISABLED");
  assert.equal(calls.length, 0);
  assert.equal((await routes.claims(get(), {}, off)).status, 200);
  const tech = setup("technician");
  const upload = await tech.routes.techRecord(receiptForm(), { orderId: "41" }, off);
  assert.equal(upload.status, 503); assert.equal(await codeOf(upload), "FINANCE_WRITES_DISABLED");
  assert.ok(noStorage(tech.calls));
  assert.equal((await tech.routes.techList(get(), {}, off)).status, 200);
});

test("accounting reads: accountant and admin; a technician is refused", async () => {
  for (const name of ACCOUNTING_READS) {
    for (const [role, status] of [["accountant", 200], ["admin", 200], ["technician", 403]]) {
      const { routes, calls } = setup(role);
      const res = await routes[name](get(), { id: "7" }, ON);
      assert.equal(res.status, status, `${name} as ${role}`);
      if (status === 200) assert.equal(copperCalls(calls)[0][2].actorUserId, 22, name);
      else assert.equal(calls.length, 0, name);
    }
  }
  const one = setup("admin");
  await one.routes.claim(get(), { id: "7" }, ON);
  await one.routes.invoice(get(), { id: "9" }, ON);
  assert.deepEqual(copperCalls(one.calls).map(([, m, a]) => [m, a]),
    [["readClaim", { claimId: 7, actorUserId: 22 }], ["readInvoice", { invoiceId: 9, actorUserId: 22 }]]);
});

test("accounting writes: the accountant only; admin (even the owner) and technician are refused before SQL", async () => {
  for (const [name, [body, params]] of Object.entries(WRITES)) {
    const acc = setup("accountant");
    const ok = await acc.routes[name](post(body), params, ON);
    assert.ok([200, 201].includes(ok.status), `${name}: ${ok.status} ${JSON.stringify(await ok.clone().json())}`);
    const sent = copperCalls(acc.calls);
    assert.equal(sent.length, 1, name);
    assert.equal(sent[0][2].actorUserId, 22, name);
    assert.equal(sent[0][2].idempotencyKey, KEY, name);
    assert.match(sent[0][2].fingerprint, /^[0-9a-f]{64}$/, name);
    for (const [role, owner] of [["admin", false], ["admin", true], ["technician", false]]) {
      const other = setup(role, { owner });
      const refused = await other.routes[name](post(body), params, ON);
      assert.equal(refused.status, 403, `${name} as ${role}${owner ? " (owner)" : ""}`);
      assert.equal(other.calls.length, 0, name);
    }
  }
});

test("technician routes: technician only; accountant and admin are refused", async () => {
  for (const role of ["accountant", "admin"]) {
    const { routes, calls } = setup(role);
    assert.equal((await routes.techList(get(), {}, ON)).status, 403, role);
    assert.equal((await routes.techCancel(post({ expectedVersion: 1, reason: "by mistake" }), { id: "7" }, ON)).status, 403, role);
    assert.equal((await routes.techRecord(receiptForm(), { orderId: "41" }, ON)).status, 403, role);
    assert.equal(calls.length, 0, role);
  }
  const { routes, calls } = setup("technician");
  assert.equal((await routes.techList(get("/x?orderId=41"), {}, ON)).status, 200);
  assert.equal((await routes.techList(get(), {}, ON)).status, 200);
  const cancel = await routes.techCancel(post({ expectedVersion: 1, reason: "by mistake" }), { id: "7" }, ON);
  assert.equal(cancel.status, 200);
  assert.deepEqual(copperCalls(calls).map(([, m, a]) => [m, "serviceOrderId" in a ? a.serviceOrderId : a.claimId]),
    [["readTechnicianClaims", 41], ["readTechnicianClaims", null], ["cancelClaim", 7]]);
  assert.equal(copperCalls(calls)[2][2].reason, "by mistake");
  assert.equal((await setup("technician").routes.techList(get("/x?orderId=x"), {}, ON)).status, 400);
});

test("technician record: everything is validated before any storage call", async () => {
  const cases = [
    [{ meters: "12.5" }, 400], [{ meters: "1000.00" }, 400], [{ meters: "0.00" }, 400], [{ meters: "-1.00" }, 400], [{ meters: null }, 400],
    [{ receiptAmount: "300" }, 400], [{ receiptAmount: null }, 400], [{ note: "x".repeat(501) }, 400],
    [{ file: null }, 400], [{ file: new Uint8Array([1, 2, 3, 4]) }, 400],
  ];
  for (const [change, status] of cases) {
    const { routes, calls } = setup("technician");
    const res = await routes.techRecord(receiptForm(change), { orderId: "41" }, ON);
    assert.equal(res.status, status, JSON.stringify(change));
    assert.ok(noStorage(calls), `no storage for ${JSON.stringify(change)}`);
  }
  // Not multipart; no idempotency key; a bad order id.
  const json415 = await setup("technician").routes.techRecord(post({ meters: "1.00" }), { orderId: "41" }, ON);
  assert.equal(json415.status, 415);
  const { routes, calls } = setup("technician");
  const nokey = await routes.techRecord(new Request("https://api.test/x", { method: "POST", body: new FormData() }), { orderId: "41" }, ON);
  assert.equal(nokey.status, 400); assert.equal(await codeOf(nokey), "AW_IDEMPOTENCY_INVALID");
  assert.equal((await routes.techRecord(receiptForm(), { orderId: "abc" }, ON)).status, 404);
  assert.ok(noStorage(calls));
});

test("technician record: stores the private file, attaches it as copper_receipt, then records the claim with its file id", async () => {
  const { routes, calls } = setup("technician", { reply: () => ({ claimId: 70, status: "recorded", version: 1 }) });
  const res = await routes.techRecord(receiptForm(), { orderId: "ORD-41" }, ON);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { claimId: 70, status: "recorded", version: 1 });
  const order = calls.map(([group, method]) => `${group}.${method}`);
  assert.deepEqual(order, ["copper.recordPreflight", "r2.upload", "finance.attachFile", "copper.recordClaim"]);
  assert.deepEqual(calls[0][2], { serviceOrderId: 41, actorUserId: 22 });
  assert.match(calls[1][2], new RegExp(`^finance/copper_receipt/22/${KEY}/[0-9a-f]{64}\\.png$`));
  const attach = calls[2][2];
  assert.equal(attach.purpose, "copper_receipt"); assert.equal(attach.contentType, "image/png"); assert.equal(attach.actorUserId, 22);
  const record = calls[3][2];
  assert.deepEqual({ ...record, fingerprint: undefined }, { serviceOrderId: 41, meters: "12.50", receiptAmount: "300.00", receiptFileId: 55,
    note: "bought at Riyadh store", idempotencyKey: KEY, fingerprint: undefined, actorUserId: 22, workerRequestId: "" });
  assert.match(record.fingerprint, /^[0-9a-f]{64}$/);
  // The note is optional. A first record (replayed: false from SQL) is 201.
  const bare = setup("technician");
  assert.equal((await bare.routes.techRecord(receiptForm({ note: null }), { orderId: "41" }, ON)).status, 201);
  assert.equal(copperCalls(bare.calls).find(([, m]) => m === "recordClaim")[2].note, "");
});

test("technician record: a refused preflight keeps its status and stores nothing (C10, C11)", async () => {
  for (const [code, status] of [["INST_COPPER_NOT_FOUND", 404], ["INST_COPPER_NOT_YOURS", 403], ["INST_COPPER_NOT_ZAMIL", 409],
    ["INST_COPPER_NO_CONTRACTOR", 409], ["INST_COPPER_NO_ACCOUNT", 409], ["INST_COPPER_ORDER_CLOSED", 409], ["AW_ACTOR_INVALID", 403]]) {
    const { routes, calls } = setup("technician", { reply: (method) => {
      if (method === "recordPreflight") throw Object.assign(new Error(code), { code: "P0001" });
      return { claimId: 1, replayed: false };
    } });
    const res = await routes.techRecord(receiptForm(), { orderId: "41" }, ON);
    assert.equal(res.status, status, code); assert.equal(await codeOf(res), code);
    assert.deepEqual(calls.map(([group, method]) => `${group}.${method}`), ["copper.recordPreflight"], code);
  }
  // The same codes raised by recordClaim itself (a race after the preflight) keep the same statuses.
  for (const [code, status] of [["INST_COPPER_NOT_YOURS", 403], ["INST_COPPER_NOT_ZAMIL", 409], ["INST_COPPER_NO_CONTRACTOR", 409], ["INST_COPPER_NO_ACCOUNT", 409], ["INST_COPPER_ORDER_CLOSED", 409]]) {
    const { routes } = setup("technician", { reply: (method) => {
      if (method === "recordClaim") throw Object.assign(new Error(code), { code: "P0001" });
      return { ok: true };
    } });
    const res = await routes.techRecord(receiptForm(), { orderId: "41" }, ON);
    assert.equal(res.status, status, `${code} from record`); assert.equal(await codeOf(res), code);
  }
  // Field errors are refused before the preflight.
  const early = setup("technician");
  assert.equal((await early.routes.techRecord(receiptForm({ meters: "12.5" }), { orderId: "41" }, ON)).status, 400);
  assert.equal(early.calls.length, 0);
});

test("the cancel routes require an Idempotency-Key header even though SQL takes none", async () => {
  const bare = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  for (const [role, name, params] of [["technician", "techCancel", { id: "7" }], ["accountant", "cancel", { id: "7" }], ["accountant", "invoiceCancel", { id: "9" }]]) {
    const { routes, calls } = setup(role);
    const res = await routes[name](bare({ expectedVersion: 1, reason: "by mistake" }), params, ON);
    assert.equal(res.status, 400, name); assert.equal(await codeOf(res), "AW_IDEMPOTENCY_INVALID", name);
    assert.equal(calls.length, 0, name);
  }
});

test("decision: approved and partial need an amount; rejected must not have one", async () => {
  const send = async (body) => {
    const { routes, calls } = setup("accountant");
    const res = await routes.decision(post({ expectedVersion: 2, ...body }), { id: "7" }, ON);
    return [res.status, copperCalls(calls)[0]?.[2]];
  };
  assert.equal((await send({ decision: "rejected", approvedAmount: "10.00" }))[0], 400);
  assert.equal((await send({ decision: "rejected", approvedAmount: null }))[0], 400);
  assert.equal((await send({ decision: "approved" }))[0], 400);
  assert.equal((await send({ decision: "partial", approvedAmount: 10 }))[0], 400);
  assert.equal((await send({ decision: "maybe", approvedAmount: "10.00" }))[0], 400);
  assert.equal((await send({ decision: "approved", approvedAmount: "10.00", extra: 1 }))[0], 400);
  const [status, args] = await send({ decision: "rejected", note: "no copper used" });
  assert.equal(status, 200);
  assert.deepEqual([args.claimId, args.expectedVersion, args.decision, args.approvedAmount, args.note], [7, 2, "rejected", null, "no copper used"]);
  const [okStatus, okArgs] = await send({ decision: "approved", approvedAmount: "300.00" });
  assert.equal(okStatus, 200); assert.equal(okArgs.approvedAmount, "300.00"); assert.equal(okArgs.note, "");
});

test("finalize: the choice is one of four; the reason is optional but at least 3 characters when given", async () => {
  const send = async (body) => {
    const { routes, calls } = setup("accountant");
    const res = await routes.finalize(post({ expectedVersion: 3, ...body }), { id: "7" }, ON);
    return [res.status, copperCalls(calls)[0]?.[2]];
  };
  assert.equal((await send({ choice: "zamil" }))[0], 400);
  assert.equal((await send({ choice: "receipt", reason: "no" }))[0], 400);
  assert.equal((await send({ choice: "receipt", reason: "x".repeat(501) }))[0], 400);
  for (const choice of ["receipt", "approved", "company", "technician"]) assert.equal((await send({ choice, reason: "agreed" }))[0], 200, choice);
  const [status, args] = await send({ choice: "receipt" });
  assert.equal(status, 200);
  assert.deepEqual([args.claimId, args.expectedVersion, args.choice, args.reason], [7, 3, "receipt", ""]);
});

test("submit, invoice number and cancels check their text fields", async () => {
  const send = async (name, body, params) => (await setup("accountant").routes[name](post(body), params, ON)).status;
  assert.equal(await send("submit", { expectedVersion: 1, zamilRequestNumber: "  " }, { id: "7" }), 400);
  assert.equal(await send("submit", { expectedVersion: 1, zamilRequestNumber: "x".repeat(61) }, { id: "7" }), 400);
  assert.equal(await send("submit", { expectedVersion: 0, zamilRequestNumber: "ZR-1" }, { id: "7" }), 400);
  assert.equal(await send("invoiceNumber", { expectedVersion: 1 }, { id: "9" }), 400);
  assert.equal(await send("invoiceCancel", { expectedVersion: 1, reason: "no" }, { id: "9" }), 400);
  assert.equal(await send("cancel", { expectedVersion: 1, reason: "ok" }, { id: "7" }), 400);
});

test("invoice create: 1-200 unique positive claim ids and a money total", async () => {
  const send = async (body) => {
    const { routes, calls } = setup("accountant", { reply: () => ({ invoiceId: 9, replayed: false }) });
    const res = await routes.invoiceCreate(post(body), {}, ON);
    return [res.status, copperCalls(calls)[0]?.[2]];
  };
  assert.equal((await send({ claimIds: [3, 3], expectedNet: "500.00" }))[0], 400);
  assert.equal((await send({ claimIds: [3, "3"], expectedNet: "500.00" }))[0], 400);
  assert.equal((await send({ claimIds: [], expectedNet: "500.00" }))[0], 400);
  assert.equal((await send({ claimIds: Array.from({ length: 201 }, (_, i) => i + 1), expectedNet: "500.00" }))[0], 400);
  assert.equal((await send({ claimIds: [0], expectedNet: "500.00" }))[0], 400);
  assert.equal((await send({ claimIds: "3,4", expectedNet: "500.00" }))[0], 400);
  assert.equal((await send({ claimIds: [3], expectedNet: 500 }))[0], 400);
  assert.equal((await send({ claimIds: Array.from({ length: 200 }, (_, i) => i + 1), expectedNet: "500.00" }))[0], 201);
  const [status, args] = await send({ claimIds: [4, 3], expectedNet: "500.00" });
  assert.equal(status, 201);
  assert.deepEqual([args.claimIds, args.expectedNet], [[4, 3], "500.00"]);
});

test("claim list: filters come from the query; billable and billed are strict true/false", async () => {
  const { routes, calls } = setup("admin");
  const res = await routes.claims(get("/x?status=open&contractorId=8&orderId=41&billable=true&billed=false&cursor=50&limit=20"), {}, ON);
  assert.equal(res.status, 200);
  assert.deepEqual(copperCalls(calls)[0][2], { actorUserId: 22, afterId: 50, limit: 20,
    filter: { status: "open", contractorTechnicianId: 8, serviceOrderId: 41, billable: true, billed: false } });
  const bare = setup("admin");
  await bare.routes.claims(get(), {}, ON);
  assert.deepEqual(copperCalls(bare.calls)[0][2], { actorUserId: 22, afterId: null, limit: 50, filter: {} });
  const prefixed = setup("admin");
  assert.equal((await prefixed.routes.claims(get("/x?orderId=ORD-41"), {}, ON)).status, 200);
  assert.deepEqual(copperCalls(prefixed.calls)[0][2].filter, { serviceOrderId: 41 });
  for (const query of ["contractorId=ORD-8", "status=paid", "billable=1", "billed=yes", "billable=TRUE", "contractorId=0", "orderId=x", "limit=101", "cursor=0"]) {
    const r = await setup("admin").routes.claims(get(`/x?${query}`), {}, ON);
    assert.equal(r.status, 400, query); assert.equal(await codeOf(r), "AW_QUERY_INVALID");
  }
  const inv = setup("accountant");
  await inv.routes.invoices(get("/x?cursor=9&limit=10"), {}, ON);
  assert.deepEqual(copperCalls(inv.calls)[0][2], { actorUserId: 22, afterId: 9, limit: 10 });
});

test("receipt: streams the claim's copper_receipt file with safe headers; anything else is 404", async () => {
  const FILE = { id: 55, purpose: "copper_receipt", object_key: "finance/copper_receipt/22/k/a.png", content_type: "image/png" };
  const { routes, calls } = setup("admin", { reply: () => ({ claimId: 7, receiptFileId: 55 }), file: FILE });
  const res = await routes.receipt(get(), { id: "7" }, ON);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "receipt-bytes");
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("content-disposition"), /^inline; filename="copper-receipt-7\.png"$/);
  assert.deepEqual(calls.map(([g, m, a]) => [g, m, a?.claimId ?? a]), [["copper", "readClaim", 7], ["finance", "getFile", 55], ["r2", "get", FILE.object_key]]);
  for (const file of [null, { ...FILE, purpose: "refund_proof" }, { ...FILE, content_type: "text/html" }]) {
    const other = await setup("accountant", { reply: () => ({ claimId: 7, receiptFileId: 55 }), file }).routes.receipt(get(), { id: "7" }, ON);
    assert.equal(other.status, 404); assert.equal(await codeOf(other), "FIN_FILE_NOT_FOUND");
  }
  const tech = setup("technician", { file: FILE });
  assert.equal((await tech.routes.receipt(get(), { id: "7" }, ON)).status, 403);
  assert.equal(tech.calls.length, 0);
});

test("SQL codes keep their status; the cancels send no idempotency key to SQL", async () => {
  const fail = (error) => setup("accountant", { reply: () => { throw error; } });
  const nf = await fail({ code: "P0001", message: "INST_COPPER_NOT_FOUND" }).routes.claim(get(), { id: "7" }, ON);
  assert.equal(nf.status, 404); assert.equal(await codeOf(nf), "INST_COPPER_NOT_FOUND");
  const inf = await fail({ code: "P0001", message: "INST_COPPER_INVOICE_NOT_FOUND" }).routes.invoice(get(), { id: "9" }, ON);
  assert.equal(inf.status, 404);
  const billed = await fail({ code: "PT409", message: "INST_COPPER_BILLED" }).routes.submit(post(WRITES.submit[0]), { id: "7" }, ON);
  assert.equal(billed.status, 409); assert.equal(await codeOf(billed), "INST_COPPER_BILLED");
  for (const method of ["cancelClaim", "cancelInvoice"]) {
    const body = buildRpcBody(COPPER_RPC[method], { idempotencyKey: KEY, fingerprint: "f", actorUserId: 22 });
    assert.equal("p_idempotency_key" in body, false, method);
    assert.equal("p_fingerprint" in body, false, method);
  }
});

test("the copper receipt upload uses the customerUpload rate limit; the other technician copper routes keep the technician one", async () => {
  const hit = async (path, method) => {
    const hits = { upload: 0, technician: 0, api: 0 };
    const env = { EXCEL_RATE_LIMITER: { limit: async () => { hits.upload += 1; return { success: true }; } },
      TECHNICIAN_RATE_LIMITER: { limit: async () => { hits.technician += 1; return { success: true }; } },
      API_RATE_LIMITER: { limit: async () => { hits.api += 1; return { success: true }; } } };
    const request = new Request(`https://api.test${path}`, { method, headers: { "CF-Connecting-IP": "10.0.0.5" } });
    assert.deepEqual(await enforceSecurityRateLimit(request, env), { allowed: true });
    return hits;
  };
  for (const path of ["/api/technician/orders/41/copper-claims", "/api/technician/orders/ORD-41/copper-claims"]) {
    assert.deepEqual(await hit(path, "POST"), { upload: 1, technician: 0, api: 0 }, path);
  }
  assert.deepEqual(await hit("/api/technician/copper-claims", "GET"), { upload: 0, technician: 1, api: 0 });
  assert.deepEqual(await hit("/api/technician/copper-claims/7/cancel", "POST"), { upload: 0, technician: 1, api: 0 });
});
