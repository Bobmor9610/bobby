import assert from "node:assert/strict";
import test from "node:test";
import { matchRoute } from "../src/routeMatcher.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true", FINANCE_WRITES_ENABLED: "true" };
const KEY = "3f1c2b7a-1d2e-4f3a-9b8c-0123456789ab";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const SUMMARY_ROW = { requestNumber: "AW-1", status: "closed", buyerKind: "company", grossTotal: "115.00", paymentState: "closed" };
const setup = (role, owner = false) => {
  const calls = [];
  const store = new Proxy({}, { get: (_t, m) => async (args) => (calls.push([m, args]),
    m === "orderSummary" ? { items: [{ ...SUMMARY_ROW, customerPhone: "0500000000", netTotal: "100.00", lines: [] }], leak: 1 } : { ok: true, replayed: false }) });
  return { calls, service: createAwV2Service({ getDatabase: () => ({ awV2: store, finance: store }), json, createStorage: () => ({}),
    systemAuthority: { isSystemOwner: async () => owner },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "1", role } : null) }) };
};
const PROFILE = { legalNameAr: "شركة التركيب المحترف السريع", legalNameEn: "Altarkib Almuharif Alsarie Company", brandNameAr: "تركيب برو",
  vatNumber: "313011062100003", crNumber: "7050108765", addressLine: "حي الغدير، اللؤلؤ", city: "سيهات/القطيف", postalCode: "32451", phone: "", email: "" };
const SETTINGS = { expectedVersion: 1, payoutOwnerThreshold: "5000.00", lateCollectionMinutes: 60 };
const post = (body) => new Request("https://api.test/x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "idempotency-key": KEY } });
const get = () => new Request("https://api.test/x");

test("settings routes resolve", () => {
  assert.equal(matchRoute("/api/admin/finance/supplier-profile", "GET").id, "financeSupplierProfileGet");
  assert.equal(matchRoute("/api/admin/finance/supplier-profile", "POST").id, "financeSupplierProfileSave");
  assert.equal(matchRoute("/api/admin/finance/settings", "GET").id, "financeSettingsGet");
  assert.equal(matchRoute("/api/admin/finance/settings", "POST").id, "financeSettingsSave");
  assert.deepEqual(matchRoute("/api/operations/orders/41/aw-summary", "GET"), { id: "awOperationsOrderSummary", params: { orderId: "41" } });
});

test("only the system owner saves the company profile; accountants read it", async () => {
  for (const [role, owner] of [["admin", false], ["accountant", false], ["operations_manager", false], ["technician", false]]) {
    const s = setup(role, owner);
    assert.equal((await s.service.finance.supplierProfileSave(post(PROFILE), {}, ON)).status, 403, role);
    assert.equal(s.calls.length, 0, role);
  }
  const owner = setup("admin", true);
  assert.equal((await owner.service.finance.supplierProfileSave(post(PROFILE), {}, ON)).status, 200);
  assert.deepEqual(owner.calls[0][1].payload, PROFILE);
  assert.equal(owner.calls[0][1].actorUserId, 1);
  assert.equal((await setup("accountant").service.finance.supplierProfileGet(get(), {}, ON)).status, 200);
  assert.equal((await owner.service.finance.supplierProfileSave(post({ ...PROFILE, extra: 1 }), {}, ON)).status, 400);
  assert.equal((await owner.service.finance.supplierProfileSave(post({ ...PROFILE, actorUserId: 9 }), {}, ON)).status, 400);
});

test("supplier profile limits match SQL", async () => {
  const owner = setup("admin", true);
  const code = async (patch) => { const r = await owner.service.finance.supplierProfileSave(post({ ...PROFILE, ...patch }), {}, ON); return r.status; };
  assert.equal(await code({ brandNameAr: "ب".repeat(120) }), 200);
  assert.equal(await code({ brandNameAr: "ب".repeat(121) }), 400);
  assert.equal(await code({ city: "س".repeat(121) }), 400);
  assert.equal(await code({ city: "س" }), 400);
  assert.equal(await code({ postalCode: "1234" }), 400);
  assert.equal(await code({ postalCode: "123456" }), 400);
  assert.equal(await code({ postalCode: "12a45" }), 400);
  assert.equal(await code({ phone: "1".repeat(41) }), 400);
  assert.equal(await code({ phone: "1".repeat(40) }), 200);
  assert.equal(await code({ email: "e".repeat(201) }), 400);
  assert.equal(await code({ vatNumber: "123" }), 400);
  assert.equal(await code({ crNumber: "123" }), 400);
  assert.equal(await code({ legalNameAr: "" }), 400);
});

test("only the system owner saves settings; accountants read them", async () => {
  for (const role of ["accountant", "operations_manager", "technician"]) {
    const s = setup(role);
    assert.equal((await s.service.finance.settingsSave(post(SETTINGS), {}, ON)).status, 403, role);
    assert.equal(s.calls.length, 0, role);
  }
  const plain = setup("admin");
  const refused = await plain.service.finance.settingsSave(post(SETTINGS), {}, ON);
  assert.equal(refused.status, 403); assert.equal((await refused.json()).code, "FIN_OWNER_REQUIRED");
  assert.equal(plain.calls.length, 0);
  const owner = setup("admin", true);
  assert.equal((await owner.service.finance.settingsSave(post(SETTINGS), {}, ON)).status, 200);
  assert.deepEqual(owner.calls[0][0], "saveSettings");
  assert.equal(owner.calls[0][1].payoutOwnerThreshold, "5000.00");
  for (const bad of [{ payoutOwnerThreshold: 5000 }, { payoutOwnerThreshold: "5000.5" }, { lateCollectionMinutes: 0 }, { lateCollectionMinutes: 1441 },
    { lateCollectionMinutes: "60" }, { expectedVersion: 0 }, { extra: 1 }]) {
    assert.equal((await owner.service.finance.settingsSave(post({ ...SETTINGS, ...bad }), {}, ON)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await setup("accountant").service.finance.settingsGet(get(), {}, ON)).status, 200);
});

test("profile and settings routes refuse when finance flags are off", async () => {
  const off = { ...ON, FINANCE_HTTP_ENABLED: "false" };
  assert.equal((await setup("accountant").service.finance.supplierProfileGet(get(), {}, off)).status, 503);
  assert.equal((await setup("admin", true).service.finance.settingsSave(post(SETTINGS), {}, { ...ON, FINANCE_WRITES_ENABLED: "false" })).status, 503);
});

test("operations managers read only the order summary, projected to the contract", async () => {
  const om = setup("operations_manager");
  const res = await om.service.accounting.orderSummary(get(), { orderId: "41" }, ON);
  assert.equal(res.status, 200);
  assert.deepEqual(om.calls[0], ["orderSummary", { serviceOrderId: 41 }]);
  assert.deepEqual(await res.json(), { items: [SUMMARY_ROW] });
  assert.equal((await om.service.accounting.orderSummary(get(), { orderId: "ORD-41" }, ON)).status, 200);
  assert.equal((await om.service.accounting.orderSummary(get(), { orderId: "abc" }, ON)).status, 404);
  for (const role of ["admin", "accountant"]) assert.equal((await setup(role).service.accounting.orderSummary(get(), { orderId: "41" }, ON)).status, 200, role);
});

test("technician gets 403 on the order summary with no database call", async () => {
  const s = setup("technician");
  assert.equal((await s.service.accounting.orderSummary(get(), { orderId: "41" }, ON)).status, 403);
  assert.equal(s.calls.length, 0);
});
