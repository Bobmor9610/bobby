import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";
import { matchRoute } from "../src/routeMatcher.js";
import { applySkippingPaidOrders } from "../src/services/assignmentBatchService.js";
import { executeAutoUnassignmentPage } from "../src/services/autoUnassignmentService.js";
import { createAwV2Service } from "../src/services/awV2Service.js";
import {
  CPO_ERRORS,
  isDeliveryOnlyOrder,
  orderGuardFailure,
  setsCustomerPaidSource,
} from "../src/services/customerPaidOrdersInput.js";
import { createCustomerPaidOrdersService } from "../src/services/customerPaidOrdersService.js";
import { createServiceOrdersService } from "../src/services/ordersService.js";
import { createWorkerFetchHandler } from "../src/workerFetch.js";

const ON = { CUSTOMER_PAID_ORDERS_HTTP_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const dbError = (message, code = "PT409") => Object.assign(new Error(`Supabase rpc/x read failed: ${message}`), { code, status: 409 });

const DELIVERY = { id: 5, status: "completed", closurePolicy: "provider_otp", deliveryDate: "2026-12-20" };
const CREATE = {
  sourceOrderId: 5,
  customer: { name: " عميل ", phone: "0501234567", city: "الدمام", district: "الشاطئ", address: "شارع 1" },
  preferredDate: "2027-01-05",
  lines: [{ catalogItemId: 3, quantity: "2" }, { customLabel: "حامل", quantity: "1", unitPrice: "50.00", reason: "غير موجود" }],
};

function harness({ role = "customer_service", store = {}, source = DELIVERY } = {}) {
  const calls = [];
  const customerPaidOrders = Object.fromEntries(["create", "submit", "cancel", "confirmPrice", "read", "listBySource"].map((name) => [name, async (input) => {
    calls.push([name, input]);
    if (store[name]) return store[name](input);
    return { orderId: 77, replayed: false };
  }]));
  const service = createCustomerPaidOrdersService({
    json,
    requireRoles: async (_request, _env, roles) => (roles.includes(role) || role === "admin" ? { sub: "41", role } : null),
    getDatabase: () => ({ customerPaidOrders, serviceOrders: { getById: async () => source } }),
    mapOrder: (row) => row,
  });
  return { service, calls };
}

const post = (body, headers = { "idempotency-key": KEY }) => new Request("https://api.test/x", {
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});
const get = () => new Request("https://api.test/x");
const answer = async (response) => [response.status, (await response.json()).code];

const WRITES = [["create", {}, CREATE], ["submit", { id: "9" }, {}], ["cancel", { id: "9" }, { reason: "طلب العميل" }],
  ["confirmPrice", { id: "9" }, { expectedVersion: 2 }]];

describe("customer-paid order routes", () => {
  it("paths match their route ids", () => {
    assert.equal(matchRoute("/api/customer-paid-orders/status", "GET").id, "customerPaidOrdersStatus");
    assert.equal(matchRoute("/api/customer-paid-orders", "POST").id, "customerPaidOrderCreate");
    assert.deepEqual(matchRoute("/api/customer-paid-orders/9", "GET"), { id: "customerPaidOrderRead", params: { id: "9" } });
    for (const [action, id] of [["submit", "Submit"], ["cancel", "Cancel"], ["confirm-price", "ConfirmPrice"]]) {
      assert.equal(matchRoute(`/api/customer-paid-orders/9/${action}`, "POST").id, `customerPaidOrder${id}`);
    }
    assert.equal(matchRoute("/api/customer-paid-orders/abc", "GET").id, "notFound");
  });

  it("answers 404 CPO_DISABLED on every route when the flag is off, and status says so", async () => {
    const { service, calls } = harness();
    for (const [name, params, body] of [...WRITES, ["read", { id: "9" }, null]]) {
      assert.deepEqual(await answer(await service[name](body ? post(body) : get(), params, {})), [404, "CPO_DISABLED"], name);
    }
    assert.deepEqual(await (await service.status(get(), {}, {})).json(), { enabled: false });
    assert.deepEqual(await (await service.status(get(), {}, ON)).json(), { enabled: true });
    assert.equal(calls.length, 0);
  });

  it("refuses a technician and an accountant on writes; the accountant may read", async () => {
    for (const role of ["technician", "accountant"]) {
      const { service, calls } = harness({ role });
      for (const [name, params, body] of WRITES) {
        assert.deepEqual(await answer(await service[name](post(body), params, ON)), [403, "AW_ACTOR_INVALID"], `${role} ${name}`);
      }
      assert.equal(calls.length, 0);
    }
    assert.equal((await harness({ role: "accountant" }).service.read(get(), { id: "9" }, ON)).status, 200);
    assert.equal((await harness({ role: "technician" }).service.read(get(), { id: "9" }, ON)).status, 403);
  });

  it("creates with the actor, the parsed payload, the key and a fingerprint", async () => {
    const { service, calls } = harness();
    const response = await service.create(post(CREATE), {}, ON);
    assert.equal(response.status, 201);
    const [name, input] = calls[0];
    assert.equal(name, "create");
    assert.equal(input.actorUserId, 41);
    assert.equal(input.idempotencyKey, KEY);
    assert.match(input.fingerprint, /^[0-9a-f]{64}$/);
    assert.deepEqual(input.payload, {
      sourceOrderId: 5,
      buyerKind: "individual",
      customer: { name: "عميل", phone: "0501234567", secondaryPhone: "", city: "الدمام", district: "الشاطئ", address: "شارع 1", mapLink: "" },
      preferredDate: "2027-01-05",
      lines: CREATE.lines,
    });
  });

  it("refuses bad payloads and a missing key with 422 before any RPC", async () => {
    const line = { catalogItemId: 3, quantity: "1" };
    for (const [body, code] of [
      [{ ...CREATE, lines: [] }, "CPO_LINES_INVALID"],
      [{ ...CREATE, lines: Array.from({ length: 21 }, () => line) }, "CPO_LINES_INVALID"],
      [{ ...CREATE, lines: [{ catalogItemId: 3, quantity: "0" }] }, "CPO_LINES_INVALID"],
      [{ ...CREATE, lines: [{ ...line, unitPrice: "1.00" }] }, "CPO_LINES_INVALID"],
      [{ ...CREATE, lines: [{ ...line, discountRequested: "5.00" }] }, "CPO_LINES_INVALID"],
      [{ ...CREATE, buyerKind: "company" }, "CPO_COMPANY_NOT_SUPPORTED"],
      [{ ...CREATE, extra: 1 }, "CPO_PAYLOAD_INVALID"],
      [{ ...CREATE, customer: { ...CREATE.customer, name: "" } }, "CPO_PAYLOAD_INVALID"],
    ]) {
      const { service, calls } = harness();
      assert.deepEqual(await answer(await service.create(post(body), {}, ON)), [422, code]);
      assert.equal(calls.length, 0);
    }
    for (const headers of [{}, { "idempotency-key": "not-a-uuid" }]) {
      const { service, calls } = harness();
      for (const [name, params, body] of WRITES) {
        assert.deepEqual(await answer(await service[name](post(body, headers), params, ON)), [422, "AW_IDEMPOTENCY_INVALID"], name);
      }
      assert.equal(calls.length, 0);
    }
  });

  it("refuses a source that is not a delivery-only order, without calling the RPC", async () => {
    for (const source of [{ ...DELIVERY, installationDate: "2026-12-21" }, null]) {
      const { service, calls } = harness({ source });
      assert.deepEqual(await answer(await service.create(post(CREATE), {}, ON)), [422, "CPO_SOURCE_NOT_ELIGIBLE"]);
      assert.equal(calls.length, 0);
    }
    const { sourceOrderId: _omitted, ...fromScratch } = CREATE;
    assert.equal((await harness({ source: null }).service.create(post(fromScratch), {}, ON)).status, 201);
  });

  it("forwards submit, cancel, confirm-price and read to their functions", async () => {
    const { service, calls } = harness();
    for (const [name, params, body] of WRITES.slice(1)) assert.equal((await service[name](post(body), params, ON)).status, 200);
    assert.equal((await service.read(get(), { id: "9" }, ON)).status, 200);
    assert.deepEqual(calls.map(([name, input]) => [name, input.orderId]), [["submit", 9], ["cancel", 9], ["confirmPrice", 9], ["read", 9]]);
    assert.equal(calls[1][1].reason, "طلب العميل");
    assert.equal(calls[2][1].expectedVersion, 2);
  });

  it("maps every database code to its status with an Arabic message", async () => {
    const raised = {
      P0001: ["CPO_COMPANY_NOT_SUPPORTED", "CPO_LINES_INVALID", "CPO_PAYLOAD_INVALID", "AW_QUANTITY_INVALID", "AW_MONEY_FORMAT_INVALID",
        "AW_MONEY_INVALID", "AW_DISCOUNT_EXCEEDS_LINE", "AW_IDEMPOTENCY_INVALID"],
      PT409: ["AW_CONTRACTOR_UNRESOLVED", "AW_INVALID_STATE", "AW_VERSION_CONFLICT", "AW_IDEMPOTENCY_KEY_REUSED", "CPO_ALREADY_SUBMITTED",
        "CPO_INVALID_STATE", "CPO_PAYMENT_REQUIRED", "CPO_QUANTITY_EXCEEDS_DELIVERED", "CPO_QUOTE_REQUEST_ONLY",
        "CPO_REASSIGN_AFTER_SUBMIT", "CPO_SOURCE_NOT_ELIGIBLE", "CPO_TECHNICIAN_REQUIRED"],
    };
    const cases = [
      ...raised.P0001.map((code) => [code, "P0001", 422]), ...raised.PT409.map((code) => [code, "PT409", 409]),
      ["CPO_ORDER_NOT_FOUND", "P0001", 404], ["AW_REQUEST_NOT_FOUND", "P0001", 404], ["AW_ACTOR_INVALID", "P0001", 403],
      ["AW_ACTOR_NOT_FOUND", "P0001", 403],
    ];
    for (const [code, sqlstate, status] of cases) {
      const { service } = harness({ store: { submit: () => { throw dbError(code, sqlstate); } } });
      const response = await service.submit(post({}), { id: "9" }, ON);
      assert.deepEqual([response.status, await response.json()], [status, { code, message: CPO_ERRORS[code].message }], code);
      assert.match(CPO_ERRORS[code].message, /[؀-ۿ]/, code);
    }
    for (const sqlstate of ["55P03", "40P01", "40001"]) {
      const { service } = harness({ store: { submit: () => { throw dbError("lock", sqlstate); } } });
      assert.deepEqual(await answer(await service.submit(post({}), { id: "9" }, ON)), [409, "CPO_BUSY"]);
    }
  });

  it("the store calls the cpo functions with their parameter names", async () => {
    const calls = [];
    const previous = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      calls.push([new URL(url).pathname.split("/").pop(), JSON.parse(init.body)]);
      return new Response("{}", { status: 200 });
    };
    try {
      const store = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://x.test", SUPABASE_SECRET_KEY: "k" }).customerPaidOrders;
      const ids = { actorUserId: 1, orderId: 2, idempotencyKey: KEY, fingerprint: "f", workerRequestId: "r" };
      await store.create({ ...ids, payload: {} });
      await store.submit(ids);
      await store.cancel({ ...ids, reason: "x" });
      await store.confirmPrice({ ...ids, expectedVersion: 3 });
      await store.read(ids);
      await store.listBySource({ sourceOrderId: 5 });
    } finally {
      globalThis.fetch = previous;
    }
    const common = ["p_actor_user_id", "p_idempotency_key", "p_fingerprint"];
    assert.deepEqual(calls.map(([name, body]) => [name, Object.keys(body).sort()]), [
      ["cpo_create_order", [...common, "p_payload", "p_worker_request_id"].sort()],
      ["cpo_submit_for_payment", [...common, "p_order_id", "p_worker_request_id"].sort()],
      ["cpo_cancel_order", [...common, "p_order_id", "p_reason"].sort()],
      ["cpo_confirm_customer_price", [...common, "p_order_id", "p_expected_version", "p_worker_request_id"].sort()],
      ["cpo_read_order", ["p_order_id"]],
      ["cpo_list_by_source", ["p_source_order_id"]],
    ]);
  });
});

describe("paid orders of one source order", () => {
  const list = (query) => new Request(`https://api.test/api/customer-paid-orders${query}`);
  const ORDERS = [{ orderId: 12, orderNumber: "CPO-2027-000002" }];

  it("matches GET on the collection path", () => {
    assert.equal(matchRoute("/api/customer-paid-orders", "GET").id, "customerPaidOrderList");
    assert.equal(matchRoute("/api/customer-paid-orders", "POST").id, "customerPaidOrderCreate");
  });

  it("lists for the read roles", async () => {
    for (const role of ["customer_service", "operations_manager", "admin", "accountant"]) {
      const { service, calls } = harness({ role, store: { listBySource: async () => ORDERS } });
      const response = await service.listBySource(list("?sourceOrderId=5"), {}, ON);
      assert.equal(response.status, 200, role);
      assert.deepEqual(await response.json(), { orders: ORDERS });
      assert.deepEqual(calls, [["listBySource", { sourceOrderId: 5 }]]);
    }
  });

  it("refuses a technician, a disabled flag and an invalid id before any RPC", async () => {
    for (const [role, env, query, expected] of [
      ["technician", ON, "?sourceOrderId=5", [403, "AW_ACTOR_INVALID"]],
      ["customer_service", {}, "?sourceOrderId=5", [404, "CPO_DISABLED"]],
      ...["", "?sourceOrderId=", "?sourceOrderId=abc", "?sourceOrderId=0", "?sourceOrderId=-5", "?sourceOrderId=1.5", "?sourceOrderId=99999999999999999999"]
        .map((query) => ["customer_service", ON, query, [422, "CPO_PAYLOAD_INVALID"]]),
    ]) {
      const { service, calls } = harness({ role });
      assert.deepEqual(await answer(await service.listBySource(list(query), {}, env)), expected, `${role} ${query}`);
      assert.equal(calls.length, 0);
    }
  });
});

describe("delivery-only source check", () => {
  it("mirrors isDeliveryOnlyTaskOrder", () => {
    for (const order of [
      { deliveryDate: "2026-12-20" }, { pickupDate: "20/12/2026" }, { importMeta: { taskDateBasis: "Delivery" } },
      { zamilStatus: "Delivered" }, { notes: "Delivery date: 2026-12-20" }, { notes: "Excel status: shipped" },
      // A provider order keeps its schedule date without counting as an installation appointment.
      { closurePolicy: "provider_otp", scheduledDate: "2026-12-20", deliveryDate: "2026-12-20" },
    ]) assert.equal(isDeliveryOnlyOrder(order), true, JSON.stringify(order));
    for (const order of [
      {}, { deliveryDate: "2026-12-20", installationDate: "2026-12-21" },
      { deliveryDate: "2026-12-20", notes: "Installation date: 21-12-2026" },
      { closurePolicy: "internal_direct", scheduledDate: "2026-12-20", deliveryDate: "2026-12-20" },
      { zamilStatus: "Installed" },
    ]) assert.equal(isDeliveryOnlyOrder(order), false, JSON.stringify(order));
  });
});

describe("guards raised under the ordinary order routes", () => {
  const completion = createServiceOrdersService({
    requireRoles: async () => ({ role: "technician", sub: "42" }),
    json,
    getDatabase: () => ({
      operations: {
        getTechnicianRowForUser: async () => ({ id: 3, status: "available" }),
        completeInternalOrder: async () => { throw dbError("CPO_PAYMENT_REQUIRED"); },
      },
      serviceOrders: {
        getById: async () => ({ id: 12, technician_id: 3, technician_user_id: 42, closure_policy: "internal_direct", scheduled_date: "2026-10-02" }),
      },
    }),
    now: () => new Date("2026-10-02T09:00:00.000Z"),
  });

  const throughWorker = (dispatch) => createWorkerFetchHandler({
    dispatch, createHandlers: () => ({}), getRouteHandlerDependencies: () => ({}), isProduction: () => false,
    isEnabled: () => true, isTrustedApi: () => true, rateLimit: async () => ({ allowed: true }),
  })(new Request("https://api.test/api/operations/orders/12", { method: "POST" }), {});

  it("answers 409 with the Arabic message when internal completion needs payment", async () => {
    const response = await throughWorker((_route, _handlers, { request, env }) =>
      completion.completeInternalServiceOrder(request, "12", env));
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { code: "CPO_PAYMENT_REQUIRED", message: "لا يمكن إنهاء الطلب قبل الدفع." });
  });

  it("answers 409 when a manual assignment hits the reassignment guard, and leaves other errors alone", async () => {
    const response = await throughWorker(async () => { throw dbError("CPO_REASSIGN_AFTER_SUBMIT"); });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { code: "CPO_REASSIGN_AFTER_SUBMIT", message: "ألغِ طلب الدفع قبل تغيير الفني." });
    assert.equal((await throughWorker(async () => { throw dbError("CPO_PAYMENT_REQUIRED", "XX000"); })).status, 500);
    assert.equal(orderGuardFailure(dbError("CPO_INVALID_STATE")), null);
  });

  it("answers 409 when an ordinary cancel hits a paid order whose payment request is live", async () => {
    const response = await throughWorker(async () => { throw dbError("CPO_ALREADY_SUBMITTED"); });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { code: "CPO_ALREADY_SUBMITTED", message: "أُرسل الطلب للدفع من قبل. ألغِ طلب الدفع أولاً." });
    assert.equal((await throughWorker(async () => { throw dbError("CPO_ALREADY_SUBMITTED", "XX000"); })).status, 500);
  });

  it("detects the reserved source on ordinary order bodies", () => {
    for (const body of [{ orderSourceCode: "customer_paid" }, { source: " Customer_Paid " }, { sourceChannel: "customer_paid" }]) {
      assert.equal(setsCustomerPaidSource(body), true);
    }
    assert.equal(setsCustomerPaidSource({ source: "phone", notes: "customer_paid" }), false);
    assert.equal(setsCustomerPaidSource(undefined), false);
  });
});

describe("ordinary create, update and import refuse the reserved source", () => {
  // applicationService cannot be built without the Worker runtime, so this pins the guard in each function's source.
  const source = readFileSync(new URL("../src/services/applicationService.js", import.meta.url), "utf8");
  const bodyOf = (name) => source.slice(source.indexOf(`function ${name}(`)).split(/\n}\n/)[0];

  it("checks before the order input is normalized or written", () => {
    for (const [name, guard, next] of [
      ["createServiceOrder", "if (setsCustomerPaidSource(body)) return customerPaidSourceRefused", "normalizeManualInstallationServiceOrderInput("],
      ["updateServiceOrder", "if (setsCustomerPaidSource(body)) return customerPaidSourceRefused", "validateLegacyOrderUpdateKeys("],
      ["normalizeServiceOrderInput", "if (setsCustomerPaidSource(body)) return { error", "const requestNumber"],
    ]) {
      const body = bodyOf(name);
      assert.ok(body.indexOf(guard) > 0 && body.indexOf(guard) < body.indexOf(next), name);
    }
    assert.match(source, /code: "CPO_SOURCE_RESERVED"[^\n]+422/);
  });
});

describe("automatic assignment and paid orders", () => {
  const locked = (items) => items.some((item) => item.orderId === 2);
  const apply = async (batch) => {
    if (locked(batch.assignments)) throw dbError("CPO_REASSIGN_AFTER_SUBMIT");
    return { assignments: batch.assignments.map(({ orderId }) => ({ orderId })), reviews: batch.reviews, skipped: [] };
  };

  it("skips and reports the locked order and still applies the rest and the reviews", async () => {
    const result = await applySkippingPaidOrders(apply, {
      assignments: [{ orderId: 1 }, { orderId: 2 }, { orderId: 3 }], reviews: [{ orderId: 4 }], actor: {},
    });
    assert.deepEqual(result, {
      assignments: [{ orderId: 1 }, { orderId: 3 }], reviews: [{ orderId: 4 }],
      skipped: [{ orderId: 2, operation: "assignment", reason: "CPO_REASSIGN_AFTER_SUBMIT" }],
    });
  });

  it("does not swallow other database errors", async () => {
    await assert.rejects(applySkippingPaidOrders(async () => { throw dbError("ASSIGNMENT_WRITE_BUSY"); }, { assignments: [] }), /WRITE_BUSY/);
  });

  it("automatic unassignment skips the locked order the same way", async () => {
    const audit = JSON.stringify([{ type: "assignment", source: "excel_code", autoAssigned: true }]);
    const rows = [1, 2].map((id) => ({ id, technician_id: 7, audit_log_json: audit }));
    const result = await executeAutoUnassignmentPage({
      db: { prepare: () => ({ bind: () => ({ all: async () => ({ results: rows }) }) }) },
      database: { operations: { applyAutoUnassignmentBatch: async ({ unassignments }) => {
        if (locked(unassignments)) throw dbError("CPO_REASSIGN_AFTER_SUBMIT");
        return { unassignments, skipped: [] };
      } } },
      dateFrom: "2026-12-01", dateTo: "2026-12-02", taskDateSql: "scheduled_date",
    });
    assert.equal(result.removedCount, 1);
    assert.deepEqual(result.skippedOrders, [{ orderId: 2, operation: "unassignment", reason: "CPO_REASSIGN_AFTER_SUBMIT" }]);
  });
});

describe("technician additional works on a paid order", () => {
  it("answers 409 and points at an increase on the paid request", async () => {
    const service = createAwV2Service({
      getDatabase: () => ({ awV2: { submit: async () => { throw dbError("CPO_QUOTE_REQUEST_ONLY"); } }, finance: {} }),
      requireRoles: async () => ({ sub: "11", role: "technician" }),
      json,
      systemAuthority: { isSystemOwner: async () => false },
    });
    const env = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
    const response = await service.technician.submit(
      post({ buyerKind: "individual", lines: [{ catalogItemId: 1, quantity: "1" }] }), { orderId: "41" }, env);
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { code: "CPO_QUOTE_REQUEST_ONLY", message: CPO_ERRORS.CPO_QUOTE_REQUEST_ONLY.message });
  });
});

describe("customer-paid order migrations", () => {
  const names = ["100000_customer_paid_orders_foundation", "101000_customer_paid_orders_commands",
    "102000_customer_paid_orders_money", "103000_customer_paid_orders_reads"];
  it("each sets a lock timeout before its first statement", () => {
    for (const name of names) {
      const sql = readFileSync(new URL(`../../supabase/migrations/20270102${name}.sql`, import.meta.url), "utf8");
      assert.ok(/^set lock_timeout = '5s';$/m.test(sql), `${name}: set lock_timeout`);
      assert.ok(sql.indexOf("set lock_timeout") < sql.search(/^(insert|alter|create|update|delete|drop|do)\b/m), `${name}: lock_timeout first`);
    }
  });
});
