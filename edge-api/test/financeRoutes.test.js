import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createAwV2Service } from "../src/services/awV2Service.js";
import { enforceSecurityRateLimit } from "../src/modules/securityGateway.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const FILE_ROW = { id: 4, purpose: "bank_proof", object_key: "finance/bank_proof/22/k/x.pdf", content_type: "application/pdf", file_name: "p.pdf", uploaded_by_user_id: 9 };
const setup = (role, { owner = false, storage = {} } = {}) => {
  const calls = []; const stored = [];
  const store = new Proxy({}, { get: (_t, method) => async (args) => (calls.push([method, args]),
    method === "getFile" ? FILE_ROW : method === "attachFile" ? { id: 31 } : { ok: true, replayed: false }) });
  const service = createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store }), json,
    systemAuthority: { isSystemOwner: async () => owner },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "22", role } : null),
    createStorage: () => ({ getFileResponse: async () => new Response("%PDF-x", { status: 200, headers: { "x-amz-meta-secret": "s" } }),
      fileExists: async () => false, uploadFile: async (...args) => { stored.push(args); }, ...storage }) });
  return { service, calls, stored };
};
const post = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "idempotency-key": KEY } });
const get = (path = "/x") => new Request(`https://api.test${path}`);

test("finance routes resolve", () => {
  assert.equal(matchRoute("/api/accounting/allocations", "POST").id, "financeAllocate");
  assert.deepEqual(matchRoute("/api/accounting/payout-batches/3/transfer", "POST"), { id: "financeBatchTransfer", params: { id: "3" } });
  assert.deepEqual(matchRoute("/api/accounting/customer-accounts/9/statement", "GET"), { id: "financeCustomerStatement", params: { id: "9" } });
  assert.deepEqual(matchRoute("/api/accounting/finance-files/4", "GET"), { id: "financeFileView", params: { id: "4" } });
  assert.equal(matchRoute("/api/accounting/finance-files", "POST").id, "financeFileUpload");
});

test("allocation bodies are strings with at most 10 sources and 20 invoices", async () => {
  const { service, calls } = setup("accountant");
  const ok = await service.finance.allocate(post({ sources: [{ kind: "bank_transaction", id: 1, amount: "345.00" }],
    invoices: [{ externalInvoiceId: 2, amount: "115.00" }, { externalInvoiceId: 3, amount: "230.00" }] }), {}, ON);
  assert.equal(ok.status, 200);
  assert.equal(calls.at(-1)[0], "allocate");
  assert.equal(calls.at(-1)[1].actorUserId, 22);
  const bad = await service.finance.allocate(post({ sources: [{ kind: "bank_transaction", id: 1, amount: 345 }], invoices: [{ externalInvoiceId: 2, amount: "345.00" }] }), {}, ON);
  assert.equal((await bad.json()).code, "AW_MONEY_FORMAT_INVALID");
  const tooMany = await service.finance.allocate(post({ sources: Array.from({ length: 11 }, (_, i) => ({ kind: "bank_transaction", id: i + 1, amount: "1.00" })),
    invoices: [{ externalInvoiceId: 2, amount: "11.00" }] }), {}, ON);
  assert.equal((await tooMany.json()).code, "FIN_PAYLOAD_INVALID");
});

test("payout transfer: accountant allowed, plain admin refused, system owner allowed; actor never from body", async () => {
  const body = { expectedVersion: 1, bankTransactionId: 7 };
  const acc = setup("accountant");
  assert.equal((await acc.service.finance.batchTransfer(post({ ...body }), { id: "3" }, ON)).status, 200);
  assert.equal((await acc.service.finance.batchTransfer(post({ ...body, actorUserId: 1 }), { id: "3" }, ON)).status, 400);
  assert.equal(acc.calls[0][1].actorUserId, 22);
  const plain = await setup("admin").service.finance.batchTransfer(post(body), { id: "3" }, ON);
  assert.equal(plain.status, 403); assert.equal((await plain.json()).code, "FIN_OWNER_REQUIRED");
  assert.equal((await setup("admin", { owner: true }).service.finance.batchTransfer(post(body), { id: "3" }, ON)).status, 200);
});

test("payout transfer: a user holding accountant and admin who is not the system owner is not granted the owner path", async () => {
  const calls = [];
  const store = new Proxy({}, { get: (_t, method) => async (args) => (calls.push([method, args]), { ok: true, replayed: false }) });
  // One person, two workspace roles; the active role comes from the request (X-Workspace-Role), as in requireRoles.
  const service = createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store }), json, systemAuthority: { isSystemOwner: async () => false },
    requireRoles: async (request, _e, roles) => { const role = request.headers.get("x-workspace-role"); return ["accountant", "admin"].includes(role) && roles.includes(role) ? { sub: "22", role, roles: ["accountant", "admin"] } : null; } });
  const asRole = (role) => { const r = post({ expectedVersion: 1, bankTransactionId: 7 }); r.headers.set("x-workspace-role", role); return r; };
  // As accountant the Worker passes through; SQL rule 7 decides, and no owner flag is sent.
  assert.equal((await service.finance.batchTransfer(asRole("accountant"), { id: "3" }, ON)).status, 200);
  assert.equal(calls.length, 1);
  assert.notEqual(calls[0][1].isOwner, true);
  // As admin the same person is refused by the Worker: no owner path.
  const denied = await service.finance.batchTransfer(asRole("admin"), { id: "3" }, ON);
  assert.equal(denied.status, 403); assert.equal((await denied.json()).code, "FIN_OWNER_REQUIRED");
  assert.equal(calls.length, 1);
});

test("bank reference: length rule applies after SQL normalization; invalid values use FIN_PAYLOAD_INVALID", async () => {
  const send = async (bankReference) => {
    const res = await setup("accountant").service.finance.bankCreate(post({ direction: "in", valueDate: "2026-12-09", amount: "1.00", bankReference, purpose: "customer_receipt" }), {}, ON);
    return [res.status, res.status === 400 ? (await res.json()).code : null];
  };
  assert.deepEqual(await send("A"), [400, "FIN_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("#-1"), [400, "FIN_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("   "), [400, "AW_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("x".repeat(201)), [400, "AW_PAYLOAD_INVALID"]);
  assert.deepEqual(await send("a".repeat(121)), [400, "FIN_PAYLOAD_INVALID"]);
  assert.deepEqual(await send(`${"a-".repeat(60)}#`), [201, null]);
  assert.deepEqual(await send("TRX-1"), [201, null]);
  assert.deepEqual((await setup("accountant").service.finance.bankCreate(post({ direction: "in", valueDate: "2026-02-31", amount: "1.00", bankReference: "TRX-1", purpose: "customer_receipt" }), {}, ON)).status, 400);
});

test("admin may read statements but not record bank lines; finance flags are separate from AW flags", async () => {
  const admin = setup("admin");
  assert.equal((await admin.service.finance.customerStatement(get(), { id: "9" }, ON)).status, 200);
  assert.equal((await admin.service.finance.bankCreate(post({ direction: "in", valueDate: "2026-12-09", amount: "1.00", bankReference: "REF1", purpose: "unknown" }), {}, ON)).status, 403);
  const off = await setup("accountant").service.finance.bankList(get(), {}, { ...ON, FINANCE_HTTP_ENABLED: "false" });
  assert.equal((await off.json()).code, "FINANCE_DISABLED");
  const noWrites = await setup("accountant").service.finance.allocate(post({}), {}, { ...ON, FINANCE_WRITES_ENABLED: "false" });
  assert.equal((await noWrites.json()).code, "FINANCE_WRITES_DISABLED");
});

const READS = [["customersList", {}], ["customerStatement", { id: "9" }], ["openInvoices", { id: "9" }], ["bankList", {}], ["remittanceCandidates", { id: "2" }],
  ["refundsList", {}], ["payablesList", {}], ["batchesList", {}], ["receivablesList", {}], ["contractorStatement", { id: "3" }], ["fileView", { id: "4" }],
  ["supplierProfileGet", {}], ["settingsGet", {}],
  ["reportJson", { report: "reconciliation" }], ["reportXlsx", { report: "reconciliation" }], ["reportXlsx", { report: "awaiting-external-invoice" }]];
const WRITES = [
  ["customerCreate", {}, { payload: { kind: "company", legalName: "شركة" } }], ["customerUpdate", { id: "9" }, { expectedVersion: 1, payload: {} }],
  ["customerBranchSave", { id: "9" }, { name: "فرع" }],
  ["bankCreate", {}, { direction: "in", valueDate: "2026-12-09", amount: "1.00", bankReference: "REF1", purpose: "customer_receipt" }],
  ["remittanceMatch", {}, { bankTransactionId: 1, requestId: 2 }],
  ["allocate", {}, { sources: [{ kind: "bank_transaction", id: 1, amount: "1.00" }], invoices: [{ externalInvoiceId: 2, amount: "1.00" }] }],
  ["refundVerify", { id: "5" }, { expectedVersion: 1 }], ["refundExecute", { id: "5" }, { expectedVersion: 1, bankTransactionId: 2 }],
  ["creditRefund", {}, { sourceKind: "credit_note", sourceId: 1, amount: "1.00", reason: "x" }],
  ["batchCreate", {}, { contractorTechnicianId: 3, payableIds: [1] }], ["batchTransfer", { id: "3" }, { expectedVersion: 1, bankTransactionId: 7 }],
  ["batchCancel", { id: "3" }, { expectedVersion: 1, reason: "x" }], ["receivableOffset", { id: "3" }, { amount: "1.00", externalReference: "E" }],
];

const OWNER_WRITES = [["supplierProfileSave", {}, {}], ["settingsSave", {}, { expectedVersion: 1, payoutOwnerThreshold: "1.00", lateCollectionMinutes: 60 }]];

test("technician and operations_manager get 403 on every finance read and write", async () => {
  for (const role of ["technician", "operations_manager"]) {
    const { service, calls } = setup(role);
    for (const [handler, params] of READS) assert.equal((await service.finance[handler](get(), params, ON)).status, 403, `${role} ${handler}`);
    for (const [handler, params, body] of [...WRITES, ...OWNER_WRITES]) assert.equal((await service.finance[handler](post(body), params, ON)).status, 403, `${role} ${handler}`);
    const upload = new Request("https://api.test/api/accounting/finance-files?purpose=bank_proof", { method: "POST", headers: { "idempotency-key": KEY } });
    assert.equal((await service.finance.fileUpload(upload, {}, ON)).status, 403);
    assert.equal(calls.length, 0, role);
  }
});

test("admin is refused every finance write except owner payout confirmation; accountant runs each with its own id", async () => {
  const admin = setup("admin");
  for (const [handler, params, body] of WRITES.filter(([h]) => h !== "batchTransfer")) assert.equal((await admin.service.finance[handler](post(body), params, ON)).status, 403, handler);
  for (const [handler, params, body] of OWNER_WRITES) assert.equal((await admin.service.finance[handler](post(body), params, ON)).status, 403, handler);
  for (const [handler, params] of READS) assert.equal((await admin.service.finance[handler](get(), params, ON)).status, 200, handler);
  const acc = setup("accountant");
  for (const [handler, params, body] of WRITES) {
    const res = await acc.service.finance[handler](post(body), params, ON);
    assert.ok([200, 201].includes(res.status), handler);
    assert.equal(acc.calls.at(-1)[1].actorUserId, 22, handler);
  }
});

test("customer branch: omitted address is null; bad address and status refused", async () => {
  const { service, calls } = setup("accountant");
  await service.finance.customerBranchSave(post({ name: "فرع" }), { id: "9" }, ON);
  assert.equal(calls[0][1].address, null);
  assert.equal(calls[0][1].status, null);
  await service.finance.customerBranchSave(post({ name: "فرع", address: { city: "x" } }), { id: "9" }, ON);
  assert.deepEqual(calls[1][1].address, { city: "x" });
  assert.equal((await service.finance.customerBranchSave(post({ name: "فرع", address: "x" }), { id: "9" }, ON)).status, 400);
  assert.equal((await service.finance.customerBranchSave(post({ name: "فرع", status: "bogus" }), { id: "9" }, ON)).status, 400);
});

test("list filters and payment terms reject unknown values", async () => {
  const { service, calls } = setup("accountant");
  for (const [handler, q] of [["bankList", "purpose=bogus"], ["refundsList", "status=bogus"], ["payablesList", "status=bogus"], ["batchesList", "status=bogus"]]) {
    const res = await service.finance[handler](get(`/x?${q}`), {}, ON);
    assert.equal(res.status, 400, handler); assert.equal((await res.json()).code, "AW_QUERY_INVALID");
  }
  assert.equal(calls.length, 0);
  assert.equal((await service.finance.bankList(get("/x?purpose=unknown&open=1"), {}, ON)).status, 200);
  assert.deepEqual([calls[0][1].purpose, calls[0][1].openOnly], ["unknown", true]);
  await service.finance.refundsList(get("/x?status=executed"), {}, ON);
  assert.equal(calls.at(-1)[1].status, "executed");
  for (const days of [-1, 366, 1.5, "30"]) {
    const res = await service.finance.customerCreate(post({ payload: { kind: "company", legalName: "شركة", paymentTermsDays: days } }), {}, ON);
    assert.equal((await res.json()).code, "FIN_PAYLOAD_INVALID", String(days));
  }
  assert.equal((await service.finance.customerCreate(post({ payload: { kind: "company", legalName: "شركة", paymentTermsDays: 365 } }), {}, ON)).status, 201);
});

test("evidence files stream privately and never expose the row, key or uploader", async () => {
  const res = await setup("accountant").service.finance.fileView(get(), { id: "4" }, ON);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.match(res.headers.get("content-disposition"), /^inline; filename="evidence-4\.pdf"$/);
  assert.equal(res.headers.get("x-amz-meta-secret"), null);
  assert.equal(await res.text(), "%PDF-x");
  const hidden = setup("accountant", { storage: { getFileResponse: async () => { throw new Error("R2 object not found: finance/secret/key"); } } });
  const missing = await hidden.service.finance.fileView(get(), { id: "4" }, ON);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { code: "FIN_FILE_NOT_FOUND", message: "FIN_FILE_NOT_FOUND" });
});

const upload = (purpose, bytes = new TextEncoder().encode("%PDF-1.4 test"), type = "application/pdf") => {
  const form = new FormData(); form.set("file", new File([bytes], "a.pdf", { type }));
  return new Request(`https://api.test/api/accounting/finance-files?purpose=${purpose}`, { method: "POST", body: form, headers: { "idempotency-key": KEY } });
};

test("finance file upload validates before any storage write and returns only the id", async () => {
  const { service, stored, calls } = setup("accountant");
  for (const request of [upload("refund_proof"), upload("bank_proof", new TextEncoder().encode("not a pdf")), upload("bank_proof", new TextEncoder().encode("%PDF-1.4"), "text/html")]) {
    assert.equal((await service.finance.fileUpload(request, {}, ON)).status, 400);
  }
  assert.equal(stored.length, 0); assert.equal(calls.length, 0);
  const res = await service.finance.fileUpload(upload("bank_proof"), {}, ON);
  assert.equal(res.status, 201); assert.deepEqual(await res.json(), { id: 31 });
  assert.equal(stored.length, 1);
  assert.equal(calls[0][0], "attachFile");
  assert.equal((await setup("admin").service.finance.fileUpload(upload("bank_proof"), {}, ON)).status, 403);
});

test("finance file upload uses the customerUpload rate limit policy", async () => {
  const hits = { upload: 0, api: 0 };
  const env = { EXCEL_RATE_LIMITER: { limit: async () => { hits.upload += 1; return { success: true }; } },
    API_RATE_LIMITER: { limit: async () => { hits.api += 1; return { success: true }; } } };
  const request = new Request("https://api.test/api/accounting/finance-files?purpose=bank_proof", { method: "POST", headers: { "CF-Connecting-IP": "10.0.0.4" } });
  assert.deepEqual(await enforceSecurityRateLimit(request, env), { allowed: true });
  assert.equal(hits.upload, 1);
});

test("receivablesList passes cursor and limit, keeps contractorId and open, and returns nextCursor", async () => {
  const calls = [];
  const page = { items: [{ id: 41 }], nextCursor: 41 };
  const store = new Proxy({}, { get: (_t, method) => async (args) => (calls.push([method, args]), page) });
  const service = createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store }), json,
    systemAuthority: { isSystemOwner: async () => false },
    requireRoles: async (_r, _e, roles) => (roles.includes("accountant") ? { sub: "22", role: "accountant" } : null) });
  const res = await service.finance.receivablesList(get("/x?contractorId=7&open=1&cursor=90&limit=25"), {}, ON);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), page);
  assert.deepEqual(calls.at(-1), ["listReceivables", { contractorTechnicianId: 7, openOnly: true, cursorId: 90, limit: 25 }]);
  await service.finance.receivablesList(get(), {}, ON);
  assert.deepEqual(calls.at(-1)[1], { contractorTechnicianId: null, openOnly: false, cursorId: null, limit: calls.at(-1)[1].limit });
});

test("receivablesList roles are unchanged: accountant and admin read, technician is refused", async () => {
  for (const role of ["accountant", "admin"]) assert.equal((await setup(role).service.finance.receivablesList(get("/x?cursor=5&limit=10"), {}, ON)).status, 200, role);
  const t = setup("technician");
  assert.equal((await t.service.finance.receivablesList(get("/x?cursor=5"), {}, ON)).status, 403);
  assert.equal(t.calls.length, 0);
});

test("the contractor statement keeps the unpaged read and the receivables list uses the paged function", async () => {
  const { FINANCE_RPC, AW_V2_RPC } = await import("../src/db/awFinanceRpc.js");
  assert.equal(FINANCE_RPC.listReceivables.fn, "fin_read_receivables_page");
  assert.deepEqual(FINANCE_RPC.listReceivables.params, ["contractorTechnicianId", "openOnly", "cursorId", "limit"]);
  assert.equal(AW_V2_RPC.contractorStatement.fn, "fin_read_contractor_statement");
  const { service, calls } = setup("accountant");
  await service.finance.contractorStatement(get(), { id: "3" }, ON);
  assert.equal(calls.at(-1)[0], "contractorStatement");
});
