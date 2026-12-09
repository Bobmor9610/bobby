// edge-api/test/awV2AccountingRoutes.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const setup = (role, overrides = {}) => {
  const calls = [];
  const store = new Proxy(overrides, { get: (t, method) => t[method] || (async (args) => (calls.push([method, args]), { ok: true, replayed: false })) });
  const service = createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store }), json, systemAuthority: { isSystemOwner: async () => false },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "22", role } : null), createStorage: () => ({}) });
  return { service, calls };
};
const post = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "idempotency-key": KEY } });
const get = (path = "/api/accounting/aw-requests?queue=all") => new Request(`https://api.test${path}`);

const WRITES = [
  ["pricing", { expectedVersion: 1, lines: [{ lineId: 1, discount: "approve" }] }],
  ["buyer", { expectedVersion: 1, customerAccountId: 3 }],
  ["companyApproval", { expectedVersion: 1, representativeName: "x", approvedGross: "1.00", reference: "PO" }],
  ["executionReview", { expectedVersion: 1, action: "approve", supplyDate: "2026-12-09" }],
  ["cancellationDecline", { expectedVersion: 1, reason: "مرفوض" }],
  ["correction", { expectedVersion: 1, reason: "x", lines: [{ lineId: 1, quantity: "1" }] }],
  ["externalInvoice", { kind: "invoice", number: "N", issueDate: "2026-12-09", grossAmount: "1.00" }],
  ["close", { expectedVersion: 1 }],
  ["directTransfer", { expectedVersion: 1, bankTransactionId: 4, receivedAt: "2026-12-09T10:00:00Z" }],
];

test("routes resolve; counts is not captured by the :id pattern", () => {
  assert.deepEqual(matchRoute("/api/accounting/aw-requests/counts", "GET"), { id: "awAccountingCounts", params: {} });
  assert.deepEqual(matchRoute("/api/accounting/aw-requests/12/pricing-decision", "POST"), { id: "awAccountingPricing", params: { id: "12" } });
  assert.deepEqual(matchRoute("/api/accounting/aw-requests/12/cancellation-decline", "POST"), { id: "awAccountingCancellationDecline", params: { id: "12" } });
  assert.equal(matchRoute("/api/accounting/aw-requests/abc", "GET").id, "notFound");
});

test("admin reads and fully cancels but cannot decide, decline, approve, review, invoice, close or verify", async () => {
  const { service, calls } = setup("admin");
  assert.equal((await service.accounting.list(get("/api/accounting/aw-requests?queue=pricing"), {}, ON)).status, 200);
  assert.equal(calls[0][1].actorRole, "admin");
  assert.equal((await service.accounting.counts(get(), {}, ON)).status, 200);
  assert.equal((await service.accounting.get(get(), { id: "5" }, ON)).status, 200);
  assert.equal((await service.accounting.cancel(post({ expectedVersion: 2, reason: "إلغاء كامل" }), { id: "5" }, ON)).status, 200);
  for (const [handler, body] of WRITES) assert.equal((await service.accounting[handler](post(body), { id: "5" }, ON)).status, 403, handler);
});

test("accountant runs every accountant command with its own id", async () => {
  const { service, calls } = setup("accountant");
  for (const [handler, body] of WRITES) assert.equal((await service.accounting[handler](post(body), { id: "5" }, ON)).status, 200, handler);
  assert.equal((await service.accounting.cancel(post({ expectedVersion: 2, reason: "x" }), { id: "5" }, ON)).status, 200);
  assert.ok(calls.every(([, args]) => args.actorUserId === 22 && args.requestId === 5));
  assert.equal(calls.find(([m]) => m === "declineCancellation")[1].reason, "مرفوض");
});

test("technicians and operations managers are refused on every accounting route, including counts", async () => {
  for (const role of ["technician", "operations_manager"]) {
    const { service, calls } = setup(role);
    for (const handler of ["list", "counts", "get", "receipt"]) assert.equal((await service.accounting[handler](get(), { id: "5" }, ON)).status, 403, `${role} ${handler}`);
    for (const [handler, body] of [...WRITES, ["cancel", { expectedVersion: 1, reason: "x" }]]) assert.equal((await service.accounting[handler](post(body), { id: "5" }, ON)).status, 403, `${role} ${handler}`);
    assert.equal(calls.length, 0);
  }
});

test("actor identity in the body is rejected, not trusted", async () => {
  const { service, calls } = setup("accountant");
  const res = await service.accounting.close(post({ expectedVersion: 1, actorUserId: 1, actorRole: "admin" }), { id: "5" }, ON);
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test("routes refuse when flags are off; writes need the writes flag", async () => {
  const { service, calls } = setup("accountant");
  assert.equal((await service.accounting.counts(get(), {}, {})).status, 503);
  assert.equal((await service.accounting.close(post({ expectedVersion: 1 }), { id: "5" }, { ...ON, AW_V2_WRITES_ENABLED: "false" })).status, 503);
  assert.equal(calls.length, 0);
});

test("a version conflict returns the current row read with the actor's real role", async () => {
  for (const [role, handler, body] of [["accountant", "close", { expectedVersion: 1 }], ["admin", "cancel", { expectedVersion: 1, reason: "x" }]]) {
    const seen = [];
    const { service } = setup(role, {
      close: async () => { throw Object.assign(new Error("AW_VERSION_CONFLICT"), { code: "P0001" }); },
      cancel: async () => { throw Object.assign(new Error("AW_INVALID_STATE"), { code: "P0001" }); },
      get: async (args) => (seen.push(args), { id: 5, version: 9 }),
    });
    const res = await service.accounting[handler](post(body), { id: "5" }, ON);
    assert.equal(res.status, 409);
    const out = await res.json();
    assert.deepEqual(out.current, { id: 5, version: 9 });
    assert.deepEqual(seen, [{ requestId: 5, actorUserId: 22, actorRole: role }]);
  }
});

test("unknown queue names never reach the database", async () => {
  const { service, calls } = setup("accountant");
  const res = await service.accounting.list(get("/api/accounting/aw-requests?queue=everything"), {}, ON);
  assert.equal((await res.json()).code, "AW_QUERY_INVALID");
  assert.equal(calls.length, 0);
});

test("pricing decisions forward string prices and reject mixed line actions", async () => {
  const { service, calls } = setup("accountant");
  const ok = await service.accounting.pricing(post({ expectedVersion: 3, lines: [{ lineId: 1, customUnitPrice: "50.00" }], note: "" }), { id: "5" }, ON);
  assert.equal(ok.status, 200);
  assert.deepEqual(calls.at(-1)[1].lines, [{ lineId: 1, customUnitPrice: "50.00" }]);
  const bad = await service.accounting.pricing(post({ expectedVersion: 3, lines: [{ lineId: 1, discount: "approve", customUnitPrice: "1.00" }] }), { id: "5" }, ON);
  assert.equal((await bad.json()).code, "AW_LINE_INVALID");
});

const ACCOUNTANT_ROUTES = [
  ["awAccountingList", "GET", "/api/accounting/aw-requests", {}],
  ["awAccountingCounts", "GET", "/api/accounting/aw-requests/counts", {}],
  ["awAccountingReceipt", "GET", "/api/accounting/aw-requests/7/receipt", { id: "7" }],
  ["awAccountingGet", "GET", "/api/accounting/aw-requests/7", { id: "7" }],
  ["awAccountingPricing", "POST", "/api/accounting/aw-requests/7/pricing-decision", { id: "7" }],
  ["awAccountingBuyer", "POST", "/api/accounting/aw-requests/7/buyer", { id: "7" }],
  ["awAccountingCompanyApproval", "POST", "/api/accounting/aw-requests/7/company-approval", { id: "7" }],
  ["awAccountingExecutionReview", "POST", "/api/accounting/aw-requests/7/execution-review", { id: "7" }],
  ["awAccountingCancel", "POST", "/api/accounting/aw-requests/7/cancel", { id: "7" }],
  ["awAccountingCancellationDecline", "POST", "/api/accounting/aw-requests/7/cancellation-decline", { id: "7" }],
  ["awAccountingCorrection", "POST", "/api/accounting/aw-requests/7/quantity-corrections", { id: "7" }],
  ["awAccountingExternalInvoice", "POST", "/api/accounting/aw-requests/7/external-invoices", { id: "7" }],
  ["awAccountingClose", "POST", "/api/accounting/aw-requests/7/close", { id: "7" }],
  ["awAccountingDirectTransfer", "POST", "/api/accounting/aw-requests/7/direct-transfer", { id: "7" }],
];

test("every accountant route resolves with its method and rejects other methods", () => {
  for (const [id, method, path, params] of ACCOUNTANT_ROUTES) {
    assert.deepEqual(matchRoute(path, method), { id, params }, id);
    assert.equal(matchRoute(path, method === "GET" ? "DELETE" : "GET").id !== id, true, `${id} other method`);
  }
});

test("actor identity in the body is rejected on every accountant command", async () => {
  const { service, calls } = setup("accountant");
  for (const [handler, body] of [...WRITES, ["cancel", { expectedVersion: 1, reason: "x" }]]) {
    for (const extra of [{ actorUserId: 1 }, { actorRole: "admin" }, { actor_user_id: 1 }]) {
      const res = await service.accounting[handler](post({ ...body, ...extra }), { id: "5" }, ON);
      assert.equal(res.status, 400, `${handler} ${Object.keys(extra)[0]}`);
      assert.equal((await res.json()).code, "AW_PAYLOAD_INVALID");
    }
  }
  assert.equal(calls.length, 0);
});

test("a missing, empty or malformed idempotency key is refused on every accountant command", async () => {
  const { service, calls } = setup("accountant");
  for (const [handler, body] of [...WRITES, ["cancel", { expectedVersion: 1, reason: "x" }]]) {
    for (const key of [undefined, "", "not-a-uuid"]) {
      const headers = { "content-type": "application/json", ...(key === undefined ? {} : { "idempotency-key": key }) };
      const res = await service.accounting[handler](new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body), headers }), { id: "5" }, ON);
      assert.equal(res.status, 400, `${handler} ${String(key)}`);
      assert.equal((await res.json()).code, "AW_IDEMPOTENCY_INVALID");
    }
  }
  assert.equal(calls.length, 0);
});

test("a body over 16 KiB is refused with 413 before any database call", async () => {
  const { service, calls } = setup("accountant");
  const big = JSON.stringify({ expectedVersion: 1, reason: "x".repeat(17 * 1024) });
  for (const handler of ["cancellationDecline", "cancel"]) {
    const res = await service.accounting[handler](new Request("https://api.test/x", { method: "POST", body: big,
      headers: { "content-type": "application/json", "idempotency-key": KEY } }), { id: "5" }, ON);
    assert.equal(res.status, 413, handler);
    assert.equal((await res.json()).code, "AW_PAYLOAD_TOO_LARGE");
  }
  assert.equal(calls.length, 0);
});

test("malformed money on company approval and external invoice is refused as a format error", async () => {
  const { service, calls } = setup("accountant");
  for (const approvedGross of [100, "100", "1.5", "1,00", "01.00", "-1.00", "1.000", ""]) {
    const res = await service.accounting.companyApproval(post({ expectedVersion: 1, representativeName: "x", approvedGross, reference: "PO" }), { id: "5" }, ON);
    assert.equal(res.status, 400, `approvedGross ${JSON.stringify(approvedGross)}`);
    assert.equal((await res.json()).code, "AW_MONEY_FORMAT_INVALID");
  }
  for (const grossAmount of [100, "100", "1.5", "1,00", "1e3", "-1.00", null]) {
    const res = await service.accounting.externalInvoice(post({ kind: "invoice", number: "N", issueDate: "2026-12-09", grossAmount }), { id: "5" }, ON);
    assert.equal(res.status, 400, `grossAmount ${JSON.stringify(grossAmount)}`);
    assert.equal((await res.json()).code, "AW_MONEY_FORMAT_INVALID");
  }
  assert.equal(calls.length, 0);
});
