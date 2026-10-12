import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ORDER_CLOSURE_DATE_CODES,
  evaluateOrderClosureDate,
  getClosureTodayString,
  resolveZamilAuthoritativeScheduleDate,
} from "../src/services/orderClosureDatePolicy.js";
import { createServiceOrdersService } from "../src/services/ordersService.js";
import { evaluateZamilRecordClosureDate } from "../src/services/zamilTechnicianService.js";

const FIXED_NOW = () => new Date("2026-10-02T09:00:00.000Z");
const TODAY = "2026-10-02";
const YESTERDAY = "2026-10-01";

function requestFor(path, body = {}) {
  return new Request(`https://api.example.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("order closure date policy", () => {
  it("uses the Riyadh calendar day, not UTC", () => {
    assert.equal(getClosureTodayString(new Date("2026-10-01T21:30:00.000Z")), "2026-10-02");
    assert.equal(getClosureTodayString(new Date("2026-10-01T20:59:00.000Z")), "2026-10-01");
  });

  it("allows only today's scheduled date", () => {
    assert.equal(evaluateOrderClosureDate({ scheduledDate: TODAY, today: TODAY }), null);
    assert.equal(evaluateOrderClosureDate({ scheduledDate: `${TODAY}T00:00:00Z`, today: TODAY }), null);

    const past = evaluateOrderClosureDate({ scheduledDate: YESTERDAY, today: TODAY });
    assert.equal(past.status, 409);
    assert.equal(past.body.code, ORDER_CLOSURE_DATE_CODES.notToday);
    assert.match(past.body.message, /الرجاء تحديث تاريخ الطلب أولاً/);

    const future = evaluateOrderClosureDate({ scheduledDate: "2026-10-05", today: TODAY, providerSource: true });
    assert.equal(future.body.code, ORDER_CLOSURE_DATE_CODES.notToday);
    assert.equal(future.body.dateSource, "zamil");
    assert.match(future.body.message, /موقع الزامل/);

    const attemptedOverride = evaluateOrderClosureDate({
      scheduledDate: YESTERDAY,
      today: TODAY,
      ownerOverride: true,
    });
    assert.equal(attemptedOverride.body.code, ORDER_CLOSURE_DATE_CODES.notToday);
  });

  it("blocks orders without a valid scheduled date", () => {
    for (const value of ["", null, undefined, "not-a-date", "2026-02-30"]) {
      const rejection = evaluateOrderClosureDate({ scheduledDate: value, today: TODAY });
      assert.equal(rejection.body.code, ORDER_CLOSURE_DATE_CODES.missing, String(value));
    }
  });

  it("treats a Zamil record without a real date as missing", () => {
    const now = FIXED_NOW();
    assert.equal(evaluateZamilRecordClosureDate({ selectedInstallationDate: TODAY }, now), null);
    assert.equal(
      evaluateZamilRecordClosureDate({ selectedInstallationDate: YESTERDAY }, now).body.code,
      ORDER_CLOSURE_DATE_CODES.notToday,
    );
    assert.equal(evaluateZamilRecordClosureDate({}, now).body.code, ORDER_CLOSURE_DATE_CODES.missing);
  });

  it("makes real Zamil dates authoritative during sync for open orders only", () => {
    const zamil = { providerId: "zamil", preferredDate: "2026-10-04", sourceDateBasis: "installation" };
    assert.equal(resolveZamilAuthoritativeScheduleDate(zamil, "scheduled"), "2026-10-04");
    assert.equal(resolveZamilAuthoritativeScheduleDate({ ...zamil, sourceDateBasis: "fallback" }, "scheduled"), "");
    assert.equal(resolveZamilAuthoritativeScheduleDate({ ...zamil, sourceDateBasis: "" }, "scheduled"), "");
    assert.equal(resolveZamilAuthoritativeScheduleDate(zamil, "completed"), "");
    assert.equal(resolveZamilAuthoritativeScheduleDate({ ...zamil, providerId: "", importSource: "excel" }, "scheduled"), "");
  });
});

describe("order closure date enforcement", () => {
  function providerOrder(overrides = {}) {
    return {
      id: 12,
      status: "in_transit",
      technician_user_id: 42,
      external_work_order_id: "52216241355",
      closure_policy: "provider_otp",
      scheduled_date: TODAY,
      audit_log_json: "[]",
      ...overrides,
    };
  }

  function createService({ order, zamilDate, role = "technician", writes, providerCalls, rpcCalls }) {
    let reads = 0;
    return createServiceOrdersService({
      requireRoles: async () => ({ role, sub: "42" }),
      requireAdmin: async () => ({ role: "admin", sub: "1", email: "owner@example.test" }),
      readJson: async () => ({ otpCode: "123456" }),
      parseJsonArray: (value) => (Array.isArray(value) ? value : JSON.parse(value || "[]")),
      normalizeAuditLogEntries: (entries) => entries.filter(Boolean),
      readInternalAreaClusters: async () => [],
      json: (data, status) => ({ data, status }),
      now: FIXED_NOW,
      requestProvider: async (_env, path, options) => {
        providerCalls?.push({ path, method: options.method });
        if (options.method === "GET") {
          return { body: { workOrder: zamilDate === undefined
            ? { id: 52216241355, status: "assigned" }
            : { id: 52216241355, status: "assigned", selectedInstallationDate: zamilDate } } };
        }
        return {};
      },
      getDatabase: () => ({
        provider: "supabase",
        serviceOrders: {
          getById: async () => (++reads === 1 ? order : null),
          updateById: async (_id, patch) => { writes?.push(patch); return order; },
        },
        operations: {
          listServiceOrderPhotoRows: async () => [],
          getTechnicianRowForUser: async () => ({ id: 7, user_id: 42, status: "busy" }),
          completeInternalOrder: async () => {
            rpcCalls?.push(true);
            return { outcome: "completed", order: { ...order, status: "completed" } };
          },
        },
      }),
    });
  }

  it("syncs the live Zamil date and blocks closure when it is not today", async () => {
    const writes = [];
    const providerCalls = [];
    const service = createService({
      order: providerOrder({ scheduled_date: TODAY }),
      zamilDate: "2026-10-05",
      writes,
      providerCalls,
    });

    const response = await service.requestServiceOrderClosure(
      requestFor("/api/operations/orders/12/close-request"),
      "12",
      {},
    );

    assert.equal(response.status, 409);
    assert.equal(response.data.code, ORDER_CLOSURE_DATE_CODES.notToday);
    assert.equal(response.data.scheduledDate, "2026-10-05");
    assert.deepEqual(providerCalls.map((call) => call.method), ["GET"], "provider status must not change");
    assert.equal(writes.length, 1);
    assert.equal(writes[0].scheduled_date, "2026-10-05");
    assert.equal(writes[0].audit_log_json.at(-1).type, "zamil_date_sync");
  });

  it("accepts a Zamil reschedule to today even when the stored date is stale", async () => {
    const writes = [];
    const providerCalls = [];
    const service = createService({
      order: providerOrder({ scheduled_date: YESTERDAY }),
      zamilDate: TODAY,
      writes,
      providerCalls,
    });

    const response = await service.requestServiceOrderClosure(
      requestFor("/api/operations/orders/12/close-request"),
      "12",
      {},
    );

    assert.equal(response.status, 200);
    assert.equal(writes[0].scheduled_date, TODAY);
    assert.deepEqual(providerCalls.map((call) => call.method), ["GET", "POST"]);
  });

  it("blocks closure when Zamil has no schedule date", async () => {
    const service = createService({
      order: providerOrder({ scheduled_date: TODAY, zamil_closure_status: "requested" }),
      zamilDate: undefined,
    });
    const response = await service.submitServiceOrderClosureOtp(
      requestFor("/api/operations/orders/12/close-otp", { otpCode: "123456" }),
      "12",
      {},
    );
    assert.equal(response.status, 409);
    assert.equal(response.data.code, ORDER_CLOSURE_DATE_CODES.missing);
  });

  it("blocks direct internal completion on another day without calling the database operation", async () => {
    const rpcCalls = [];
    const service = createService({
      order: { id: 12, technician_user_id: 42, closure_policy: "internal_direct", scheduled_date: YESTERDAY },
      rpcCalls,
    });
    const response = await service.completeInternalServiceOrder(
      requestFor("/api/operations/orders/12/complete-internal"),
      "12",
      {},
    );
    assert.equal(response.status, 409);
    assert.equal(response.data.code, ORDER_CLOSURE_DATE_CODES.notToday);
    assert.equal(rpcCalls.length, 0);
  });

  it("blocks admin approval on another day including the system owner", async () => {
    const order = providerOrder({ technician_user_id: null, zamil_closure_status: "otp_submitted" });

    const blocked = await createService({ order, zamilDate: YESTERDAY }).approveServiceOrderClosure(
      requestFor("/api/operations/orders/12/close-approve"),
      "12",
      {},
    );
    assert.equal(blocked.status, 409);

    const writes = [];
    const ownerBlocked = await createService({ order, zamilDate: YESTERDAY, writes }).approveServiceOrderClosure(
      requestFor("/api/operations/orders/12/close-approve"),
      "12",
      {},
    );
    assert.equal(ownerBlocked.status, 409);
    assert.equal(ownerBlocked.data.code, ORDER_CLOSURE_DATE_CODES.notToday);
    assert.equal(writes.length, 1, "only the authoritative Zamil date sync may be written");
    assert.equal(writes[0].scheduled_date, YESTERDAY);
    assert.equal(writes.some((patch) => patch.status === "completed"), false);
  });
});
