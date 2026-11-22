import {fixtureCaptureRpc,fixtureZamilProvider} from './helpers/zamilCaptureFixture.js';
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

const FIXED_NOW = () => new Date("2026-10-02T09:00:00.000Z");
const TODAY = "2026-10-02";
const SYNTHETIC_OTP = "987654";
const INSTALLED = { body: { workOrder: { selectedInstallationDate: TODAY, status: "installed", statusText: "Installed" } } };

function storedRow(overrides = {}) {
  return {
    id: 12,
    status: "in_transit",
    technician_id: 7,
    technician_user_id: 42,
    technician_name: "Synthetic technician",
    external_work_order_id: "52216241355",
    closure_policy: "provider_otp",
    scheduled_date: TODAY,
    work_started_at: "2020-01-01T00:00:00.000Z",
    standard_duration_minutes: 1,
    photo_count: 0,
    audit_log_json: "[]",
    zamil_closure_status: "requested",
    zamil_otp_code: SYNTHETIC_OTP,
    zamil_otp_submitted_at: "2026-10-02T08:00:00.000Z",
    ...overrides,
  };
}

function assertNoOtp(payload, label) {
  const serialized = JSON.stringify(payload);
  assert.equal(/zamilOtpCode|zamil_otp_code/i.test(serialized), false, `${label}: OTP key leaked`);
  assert.equal(serialized.includes(SYNTHETIC_OTP), false, `${label}: OTP value leaked`);
}

function createHarness({ row = storedRow(), body = {}, requestProvider = async () => INSTALLED, role = "technician" } = {}) {
  const user = { role, roles: [role], sub: "42", id: "42" };
  let current = row;
  const technician = { id: 7, user_id: 42, team_role: "manager", manager_technician_id: null };
  const operations = {
    getTechnicianRowForUser: async () => technician,
    listTeamTechnicianRows: async () => ({ results: [] }),
    listServiceOrderRowsForApi: async () => ({ results: [current], hasMore: false }),
    listTechnicianImportedExceptionRows: async () => ({ results: [] }),
    listServiceOrderPhotoRows: async () => ({ results: [] }),
    setTechnicianWarehouseReceipt: async () => ({ changed: true, previousReceived: false, received: true }),
  };
  return createServiceOrdersService({
    json: (data, status) => ({ data, status }),
    requireRoles: async () => user,
    readActiveUser: async () => user,
    readJson: async () => body,
    writeAuditLog: async () => {},
    now: FIXED_NOW,
    requestProvider:fixtureZamilProvider(requestProvider),
    getDatabase: () => ({
      provider: "supabase",
      requestRpc:fixtureCaptureRpc(()=>current,async patch=>{current={...current,...patch,zamil_otp_code:SYNTHETIC_OTP};}),
      operations,
      serviceOrders: {
        getById: async () => current,
        updateById: async (_id, patch) => {
          // Keep the stored code in place so each result is proven to filter it,
          // rather than passing only because a closure write cleared the column.
          current = { ...current, ...patch, zamil_otp_code: SYNTHETIC_OTP };
          return current;
        },
      },
      serviceOrderPhotos: { listByOrderIds: async () => ({ results: [] }) },
    }),
    readInternalAreaClusters: async () => [],
    readServiceTimeStandards: async () => [],
    mapTechnician: (value) => value,
    mapOrderStatusLabel: (value) => value,
    readImportedTechnicianAssignment: () => ({ techId: "", techCode: "" }),
    readServiceOrderReferenceIds: () => ({}),
    extractImportReferenceValue: () => "",
    extractExcelStatusFromNotes: () => "",
    parseJsonArray: () => [],
    deriveOrderAssignmentPresentation: () => ({}),
    resolveInternalAreaCluster: () => null,
    resolveOrderRegionFields: () => ({}),
    normalizeDeliveryType: (value) => value,
    normalizeServiceItems: () => [],
    parseStoredServiceItems: () => [],
    normalizeAuditLogEntries: (entries) => entries.filter(Boolean),
  });
}

const get = (path) => new Request(`https://api.example.test${path}`);
const post = (path) => new Request(`https://api.example.test${path}`, { method: "POST" });
const closeOtp = (service) => service.submitServiceOrderClosureOtp(post("/api/operations/orders/12/close-otp"), "12", {});

describe("provider OTP never appears in order responses", () => {
  it("keeps non-secret closure state in the shared mapper for every role", () => {
    for (const role of ["technician", "operations_manager", "admin"]) {
      const mapped = createHarness({ role }).mapServiceOrderRow(storedRow(), [], []);
      assertNoOtp(mapped, `mapper:${role}`);
      assert.equal(mapped.zamilClosureStatus, "requested");
      assert.equal(mapped.closurePolicy, "provider_otp");
      assert.equal(mapped.zamilOtpSubmittedAt, "2026-10-02T08:00:00.000Z");
    }
  });

  it("omits the code from the technician list", async () => {
    const response = await createHarness().getTechnicianOrders(get("/api/technician/orders"), {});
    assert.equal(response.status, 200);
    assert.equal(response.data.orders.length, 1);
    assertNoOtp(response.data, "list");
  });

  it("omits the code from the technician detail", async () => {
    const response = await createHarness().getTechnicianOrderById(get("/api/technician/orders/12"), "12", {});
    assert.equal(response.status, 200);
    assert.equal(response.data.order.zamilClosureStatus, "requested");
    assertNoOtp(response.data, "detail");
  });

  it("omits the code from the warehouse receipt result", async () => {
    const service = createHarness({ body: { received: true } });
    const response = await service.updateTechnicianWarehouseReceipt(post("/api/technician/orders/12/warehouse-receipt"), "12", {});
    assert.equal(response.status, 200);
    assertNoOtp(response.data, "warehouse-receipt");
  });

  it("omits the code from close-request results", async () => {
    const service = createHarness({
      row: storedRow({ zamil_closure_status: "idle" }),
      requestProvider: async (_env, _path, options) => (options.method === "GET" ? { body: { workOrder: { selectedInstallationDate: TODAY, status: "scheduled" } } } : {}),
    });
    const response = await service.requestServiceOrderClosure(post("/api/operations/orders/12/close-request"), "12", {});
    assert.equal(response.status, 200);
    assert.ok(response.data.order);
    assertNoOtp(response.data, "close-request");
  });

  it("omits the code from the already-closed OTP result", async () => {
    const response = await closeOtp(createHarness({ row: storedRow({ zamil_closure_status: "closed" }), body: { otpCode: "123456" } }));
    assert.equal(response.status, 200);
    assert.equal(response.data.closed, true);
    assertNoOtp(response.data, "already-closed");
  });

  it("omits the stored and submitted code from every OTP outcome", async () => {
    const provider = (failure) => async (_env, _path, options) => {
      if (options.method === "GET") return INSTALLED;
      if (failure) throw failure;
      return {};
    };
    const cases = [
      ["accepted", provider(null), 200],
      ["outcome unknown", provider(Object.assign(new Error(`network failed for ${SYNTHETIC_OTP}`), { retryable: true })), 503],
      ["rejected code", provider(Object.assign(new Error(`invalid otp ${SYNTHETIC_OTP}`), { httpStatus: 422 })), 422],
      ["provider failure", provider(Object.assign(new Error(`upstream said ${SYNTHETIC_OTP}`), { httpStatus: 418 })), 502],
    ];
    for (const [label, requestProvider, status] of cases) {
      const response = await closeOtp(createHarness({ body: { otpCode: SYNTHETIC_OTP }, requestProvider }));
      assert.equal(response.status, status, label);
      assertNoOtp(response.data, label);
    }
  });

  it("omits the code from the provider-reset conflict", async () => {
    const response = await closeOtp(createHarness({
      body: { otpCode: SYNTHETIC_OTP },
      requestProvider: async () => ({ body: { workOrder: { selectedInstallationDate: TODAY, status: "scheduled" } } }),
    }));
    assert.equal(response.status, 409);
    assert.equal(response.data.code, "ZAMIL_OTP_REQUEST_REQUIRED");
    assertNoOtp(response.data, "reset conflict");
  });
});
