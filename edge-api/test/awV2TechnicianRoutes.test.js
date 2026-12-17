// edge-api/test/awV2TechnicianRoutes.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createAwV2Service } from "../src/services/awV2Service.js";
import { normalizeSubmit, normalizeCollection, normalizeExecutionReport } from "../src/services/awV2Normalizers.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function setup(role = "technician", awV2 = {}, finance = {}) {
  const calls = [];
  const proxy = (target, group) => new Proxy(target, { get: (t, method) => t[method] || (async (args) => (calls.push([group, method, args]), { id: 1, replayed: false })) });
  const service = createAwV2Service({
    getDatabase: () => ({ awV2: proxy(awV2, "awV2"), finance: proxy(finance, "finance") }),
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "11", role } : null), json,
    systemAuthority: { isSystemOwner: async () => false },
    createStorage: () => ({ fileExists: async () => false, uploadFile: async (b, key) => calls.push(["r2", key]), getFileResponse: async () => new Response("x") }),
  });
  return { service, calls };
}
const post = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "idempotency-key": KEY } });

test("routes resolve with numeric ids only", () => {
  assert.deepEqual(matchRoute("/api/technician/orders/41/aw-requests", "POST"), { id: "awTechnicianSubmit", params: { orderId: "41" } });
  assert.deepEqual(matchRoute("/api/technician/aw-requests/7/collections", "POST"), { id: "awTechnicianCollect", params: { id: "7" } });
  assert.equal(matchRoute("/api/technician/aw-requests/abc/collections", "POST").id, "notFound");
  assert.deepEqual(matchRoute("/api/aw/status", "GET"), { id: "awStatus", params: {} });
});

test("submit refuses any price field from the technician and normalizes strings", () => {
  assert.throws(() => normalizeSubmit({ buyerKind: "individual", lines: [{ catalogItemId: 1, quantity: "1", unitPrice: "50.00" }] }, { orderId: "41" }), /AW_LINE_INVALID/);
  assert.throws(() => normalizeSubmit({ buyerKind: "individual", lines: [{ catalogItemId: 1, quantity: 1 }] }, { orderId: "41" }), /AW_QUANTITY_INVALID/);
  assert.throws(() => normalizeSubmit({ buyerKind: "individual", lines: [{ catalogItemId: 1, quantity: "1", discountRequested: "10.00" }] }, { orderId: "41" }));
  assert.deepEqual(normalizeSubmit({ buyerKind: "individual", lines: [{ catalogItemId: 1, quantity: "1", discountRequested: "10.00", discountReason: " عميل " }] }, { orderId: "ORD-41" }),
    { serviceOrderId: 41, buyerKind: "individual", parentRequestId: null, lines: [{ catalogItemId: 1, quantity: "1", discountRequested: "10.00", discountReason: "عميل" }] });
  assert.throws(() => normalizeSubmit({ buyerKind: "company", lines: Array.from({ length: 21 }, () => ({ labelAr: "x", unitAr: "y", quantity: "1" })) }, { orderId: "1" }), /AW_LINES_INVALID/);
});

test("collection forwards the exact string amount and an ISO instant", () => {
  assert.deepEqual(normalizeCollection({ expectedVersion: 3, amount: "115.00", receivedAt: "2026-12-09T20:50:00Z" }, { id: "7" }),
    { requestId: 7, expectedVersion: 3, amount: "115.00", receivedAt: "2026-12-09T20:50:00.000Z" });
  assert.throws(() => normalizeCollection({ expectedVersion: 3, amount: 115, receivedAt: "2026-12-09T20:50:00Z" }, { id: "7" }), /AW_MONEY_FORMAT_INVALID/);
  assert.throws(() => normalizeExecutionReport({ expectedVersion: 1, lines: [{ lineId: 1, executedQuantity: "7", extra: 1 }] }, { id: "7" }), /AW_LINE_INVALID/);
});

test("technician commands reach the store with actor and idempotency fields; accountants are refused", async () => {
  const { service, calls } = setup();
  const res = await service.technician.collect(post({ expectedVersion: 3, amount: "115.00", receivedAt: "2026-12-09T20:50:00Z" }), { id: "7" }, ON);
  assert.equal(res.status, 200);
  const [, method, args] = calls.find((c) => c[0] === "awV2");
  assert.equal(method, "collect");
  assert.equal(args.amount, "115.00");
  assert.equal(args.idempotencyKey, KEY);
  assert.equal(args.actorUserId, 11);
  const other = setup("accountant");
  assert.equal((await other.service.technician.collect(post({ expectedVersion: 3, amount: "115.00", receivedAt: "2026-12-09T20:50:00Z" }), { id: "7" }, ON)).status, 403);
});

test("status reports flags without requiring them", async () => {
  const { service } = setup("operations_manager");
  const body = await (await service.status(new Request("https://api.test/api/aw/status"), {}, {})).json();
  assert.deepEqual(body, { awHttp: false, awWrites: false, daftraSync: false, financeHttp: false, financeWrites: false, installationHttp: false, installationCopper: false, isSystemOwner: false });
});

test("refund proof stores a private R2 object, attaches metadata, then records the proof", async () => {
  const { service, calls } = setup("technician", { get: async () => ({ id: 3, refunds: [{ id: 9 }] }) }, { attachFile: async (args) => (calls.push(["finance", "attachFile", args]), { id: 55, replayed: false }) });
  const form = new FormData();
  form.append("file", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3])], "proof.pdf", { type: "application/pdf" }));
  form.append("expectedVersion", "2");
  form.append("requestId", "3");
  const res = await service.technician.refundProof(new Request("https://api.test/x", { method: "POST", body: form, headers: { "idempotency-key": KEY } }), { id: "9" }, ON);
  assert.equal(res.status, 200);
  const key = calls.find((c) => c[0] === "r2")[1];
  assert.match(key, new RegExp(`^finance/refund_proof/11/${KEY}/[0-9a-f]{64}\\.pdf$`));
  const proof = calls.find((c) => c[1] === "recordRefundProof")[2];
  assert.deepEqual([proof.refundId, proof.expectedVersion, proof.proofFileId], [9, 2, 55]);
});

const conflict = (code) => Object.assign(new Error(`Supabase aw_requests read failed: ${code}`), { code: "PT409" });
const collectBody = { expectedVersion: 3, amount: "115.00", receivedAt: "2026-12-09T20:50:00Z" };

test("a version conflict on a request-scoped command returns the current row for the technician", async () => {
  const reads = [];
  const { service } = setup("technician", {
    collect: async () => { throw conflict("AW_VERSION_CONFLICT"); },
    get: async (args) => (reads.push(args), { id: 7, version: 4 }),
  });
  const res = await service.technician.collect(post(collectBody), { id: "7" }, ON);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { code: "AW_VERSION_CONFLICT", message: "AW_VERSION_CONFLICT", current: { id: 7, version: 4 } });
  assert.deepEqual(reads, [{ requestId: 7, actorUserId: 11, actorRole: "technician" }]);
});

test("the 409 stays plain when the current-row read fails or the conflict is another code", async () => {
  const failing = setup("technician", { collect: async () => { throw conflict("AW_INVALID_STATE"); }, get: async () => { throw new Error("down"); } });
  const res = await failing.service.technician.collect(post(collectBody), { id: "7" }, ON);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { code: "AW_INVALID_STATE", message: "AW_INVALID_STATE" });
  let reads = 0;
  const other = setup("technician", { collect: async () => { throw conflict("AW_ALREADY_PAID"); }, get: async () => { reads += 1; return {}; } });
  const plain = await other.service.technician.collect(post(collectBody), { id: "7" }, ON);
  assert.deepEqual(await plain.json(), { code: "AW_ALREADY_PAID", message: "AW_ALREADY_PAID" });
  assert.equal(reads, 0);
});

test("a network failure in the adapter becomes 503 AW_V2_UNAVAILABLE for commands and reads", async () => {
  const boom = async () => { throw new TypeError("fetch failed"); };
  const { service } = setup("technician", { collect: boom, list: boom });
  const command = await service.technician.collect(post(collectBody), { id: "7" }, ON);
  assert.equal(command.status, 503);
  assert.equal((await command.json()).code, "AW_V2_UNAVAILABLE");
  const read = await service.technician.list(new Request("https://api.test/api/technician/aw-requests"), {}, ON);
  assert.equal(read.status, 503);
  assert.equal((await read.json()).code, "AW_V2_UNAVAILABLE");
});

test("routes refuse when their flag is off and never reach the store", async () => {
  const { service, calls } = setup();
  const off = await service.technician.collect(post(collectBody), { id: "7" }, { ...ON, AW_V2_HTTP_ENABLED: "false" });
  assert.deepEqual([off.status, (await off.json()).code], [503, "AW_V2_DISABLED"]);
  const readOnly = await service.technician.collect(post(collectBody), { id: "7" }, { ...ON, AW_V2_WRITES_ENABLED: "false" });
  assert.deepEqual([readOnly.status, (await readOnly.json()).code], [503, "AW_V2_WRITES_DISABLED"]);
  const list = await service.technician.list(new Request("https://api.test/x"), {}, {});
  assert.equal(list.status, 503);
  assert.equal(calls.length, 0);
});

test("the technician identity comes from the token, never the body", async () => {
  const { service, calls } = setup();
  await service.technician.confirm(post({ expectedVersion: 2 }), { id: "7" }, ON);
  assert.equal(calls.find((c) => c[1] === "confirmCustomerPrice")[2].actorUserId, 11);
  const res = await service.technician.collect(post({ ...collectBody, technicianId: 99 }), { id: "7" }, ON);
  assert.equal(res.status, 400);
  const list = await service.technician.list(new Request("https://api.test/x?limit=5"), {}, ON);
  assert.equal(list.status, 200);
  const args = calls.find((c) => c[1] === "list")[2];
  assert.deepEqual([args.actorUserId, args.actorRole, args.queue], [11, "technician", "mine"]);
});

test("refund proof refuses non-multipart bodies, wrong bytes, and answers with no storage key", async () => {
  const { service, calls } = setup("technician", { get: async () => ({ id: 3, refunds: [{ id: 9 }] }) }, { attachFile: async () => ({ id: 55 }) });
  const json415 = await service.technician.refundProof(post({}), { id: "9" }, ON);
  assert.equal(json415.status, 415);
  const form = new FormData();
  form.append("file", new File([new Uint8Array([1, 2, 3, 4, 5])], "proof.pdf", { type: "application/pdf" }));
  form.append("expectedVersion", "2");
  form.append("requestId", "3");
  const bad = await service.technician.refundProof(new Request("https://api.test/x", { method: "POST", body: form, headers: { "idempotency-key": KEY } }), { id: "9" }, ON);
  assert.equal(bad.status, 400);
  assert.equal(calls.some((c) => c[0] === "r2"), false);
  const good = new FormData();
  good.append("file", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1])], "proof.pdf", { type: "application/pdf" }));
  good.append("expectedVersion", "2");
  good.append("requestId", "3");
  const ok = await service.technician.refundProof(new Request("https://api.test/x", { method: "POST", body: good, headers: { "idempotency-key": KEY } }), { id: "9" }, ON);
  assert.equal(ok.status, 200);
  assert.doesNotMatch(await ok.text(), /object_key|objectKey|finance\//);
});

test("status refuses roles outside the status list", async () => {
  const { service } = setup("customer");
  assert.equal((await service.status(new Request("https://api.test/api/aw/status"), {}, {})).status, 403);
});

const proofForm = ({ version = "2", requestId = "3", bytes = [0x25, 0x50, 0x44, 0x46, 0x2d, 1] } = {}) => {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(bytes)], "proof.pdf", { type: "application/pdf" }));
  if (version !== null) form.append("expectedVersion", version);
  if (requestId !== null) form.append("requestId", requestId);
  return new Request("https://api.test/x", { method: "POST", body: form, headers: { "idempotency-key": KEY } });
};
const noWrites = (calls) => !calls.some((c) => c[0] === "r2" || c[1] === "attachFile" || c[1] === "recordRefundProof");

test("refund proof validates version, request id and file before any storage or database write", async () => {
  const { service, calls } = setup("technician", { get: async () => ({ refunds: [{ id: 9 }] }) });
  for (const request of [proofForm({ version: null }), proofForm({ version: "abc" }), proofForm({ requestId: null }), proofForm({ bytes: [1, 2, 3] })]) {
    assert.equal((await service.technician.refundProof(request, { id: "9" }, ON)).status, 400);
  }
  assert.equal(calls.length, 0);
});

test("a refund the technician cannot see gets one 404 code and writes nothing", async () => {
  const notFound = Object.assign(new Error("Supabase x read failed: AW_REQUEST_NOT_FOUND"), { code: "P0001" });
  const hidden = setup("technician", { get: async () => { throw notFound; } });
  const other = setup("technician", { get: async () => ({ refunds: [{ id: 10 }] }) });
  for (const { service, calls } of [hidden, other]) {
    const res = await service.technician.refundProof(proofForm(), { id: "9" }, ON);
    assert.deepEqual([res.status, (await res.json()).code], [404, "FIN_REFUND_NOT_FOUND"]);
    assert.equal(noWrites(calls), true);
  }
  const sqlSide = setup("technician", { get: async () => ({ refunds: [{ id: 9 }] }), recordRefundProof: async () => { throw notFound; } }, { attachFile: async () => ({ id: 55 }) });
  const res = await sqlSide.service.technician.refundProof(proofForm(), { id: "9" }, ON);
  assert.deepEqual([res.status, (await res.json()).code], [404, "FIN_REFUND_NOT_FOUND"]);
});

test("refund proof needs finance writes as well as AW writes", async () => {
  const { service, calls } = setup("technician", { get: async () => ({ refunds: [{ id: 9 }] }) });
  const res = await service.technician.refundProof(proofForm(), { id: "9" }, { ...ON, FINANCE_WRITES_ENABLED: "false" });
  assert.deepEqual([res.status, (await res.json()).code], [503, "FINANCE_WRITES_DISABLED"]);
  assert.equal(calls.length, 0);
});

test("status refuses an actor id that is not a safe integer", async () => {
  const service = createAwV2Service({
    getDatabase: () => ({}), json, systemAuthority: { isSystemOwner: async () => true },
    requireRoles: async () => ({ sub: "abc", role: "admin" }),
  });
  assert.equal((await service.status(new Request("https://api.test/api/aw/status"), {}, {})).status, 403);
});
