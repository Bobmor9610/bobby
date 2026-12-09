import assert from "node:assert/strict";
import test from "node:test";
import { jsPDF } from "jspdf";
import { EXTERNAL_INVOICE_NOTICE_AR, RECEIPT_VALUE_WIDTH_MM, awV2ReceiptTextLines, buildAwV2ReceiptPdf, wrapReceiptValue } from "../src/services/awV2Receipt.js";
import { buildAdditionalWorkPdf } from "../src/services/additionalWorksCertificate.js";
import { additionalWorkDocumentFixture } from "./fixtures/additionalWorkDocumentFixture.js";
import { matchRoute } from "../src/routeMatcher.js";
import { createRouteHandlers } from "../src/routeHandlers.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const supplier = { configured: true, legalNameAr: "شركة التركيب المحترف السريع", legalNameEn: "Altarkib Almuharif Alsarie Company", vatNumber: "313011062100003", crNumber: "7050108765" };
const detail = { requestNumber: "AWR-2026-000001", status: "ready_to_execute", grossTotal: "103.50", netTotal: "90.00", vatTotal: "13.50", vatRate: "0.1500",
  executionSite: { customerName: "عميل", city: "الرياض" },
  receipt: { amount: "103.50", receivedAt: "2026-12-09T20:50:00Z", method: "contractor_collected" },
  lines: [{ lineNo: 1, pricingKind: "list", listUnitPrice: "10.00", orderedQuantity: "10", discountApproved: "10.00", lineNet: "90.00", lineVat: "13.50", lineGross: "103.50" }] };
// Same capture as additionalWorksDocuments.test.js (jsPDF preProcessText event).
const captureRuns = (fn) => {
  const runs = []; const capture = (payload) => { runs.push(...[].concat(payload.text).map(String)); };
  jsPDF.API.events.push(["preProcessText", capture]);
  try { fn(); } finally { jsPDF.API.events.splice(jsPDF.API.events.findIndex(([, handler]) => handler === capture), 1); }
  return runs;
};
const captureText = (fn) => captureRuns(fn).join("\n");

test("the v2 receipt is a receipt, names the company, shows original price, discount, net, VAT and total, and the external-invoice notice", () => {
  const lines = awV2ReceiptTextLines(detail, supplier).join("\n");
  for (const expected of ["إيصال استلام", "Altarkib Almuharif Alsarie Company", "313011062100003", "10.00", "103.50", "13.50", "90.00", EXTERNAL_INVOICE_NOTICE_AR]) {
    assert.ok(lines.includes(expected), expected);
  }
  assert.doesNotMatch(lines, /^(فاتورة|Tax invoice)/m, "the document never titles itself an invoice");
  assert.doesNotMatch(lines, /فاتورة ضريبية|QR|ZATCA/i, "no tax-invoice wording or QR/ZATCA fields");
  assert.equal(new TextDecoder().decode(buildAwV2ReceiptPdf(detail, supplier).slice(0, 5)), "%PDF-");
  assert.throws(() => buildAwV2ReceiptPdf({ ...detail, receipt: null }, supplier), /AW_INVALID_STATE/);
  assert.throws(() => buildAwV2ReceiptPdf(detail, { configured: false }), /FIN_SUPPLIER_PROFILE_REQUIRED/);
  assert.throws(() => buildAwV2ReceiptPdf({ ...detail, grossTotal: "103.5" }, supplier), /AW_DOCUMENT_INVALID/);
  const mixed = captureRuns(() => buildAwV2ReceiptPdf(detail, supplier))
    .filter((run) => /[؀-ۿﭐ-﷿ﹰ-﻿]/.test(run) && /[A-Za-z]/.test(run));
  assert.deepEqual(mixed, [], "no run mixes Arabic and Latin letters");
});

test("the November provisional receipt now states that the tax invoice comes from the billing system", () => {
  const text = captureText(() => buildAdditionalWorkPdf(additionalWorkDocumentFixture(), { final: false }));
  assert.ok(text.includes(EXTERNAL_INVOICE_NOTICE_AR));
  const finalText = captureText(() => buildAdditionalWorkPdf(additionalWorkDocumentFixture(), { final: true }));
  assert.ok(finalText.includes(EXTERNAL_INVOICE_NOTICE_AR), "the final certificate carries the notice too");
});

test("long values wrap inside the value column and the date is labelled Riyadh time", async () => {
  const { additionalWorksFontBase64 } = await import("../src/assets/additionalWorksFont.js");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.addFileToVFS("additional-works.ttf", additionalWorksFontBase64); doc.addFont("additional-works.ttf", "AdditionalWorks", "normal");
  doc.setFont("AdditionalWorks"); doc.setFontSize(10);
  const spaced = Array.from({ length: 40 }, () => "عميل").join(" ");
  const unbroken = "ع".repeat(200);
  for (const value of [spaced, unbroken]) {
    const parts = wrapReceiptValue(doc, value);
    assert.ok(parts.length > 1);
    for (const part of parts) assert.ok(doc.getTextWidth(part) <= RECEIPT_VALUE_WIDTH_MM + 0.01, `${doc.getTextWidth(part)} mm`);
    assert.equal(parts.join("").replace(/ /g, ""), value.replace(/ /g, ""));
  }
  const long = { ...detail, executionSite: { customerName: spaced, city: "الرياض" } };
  const runs = captureRuns(() => buildAwV2ReceiptPdf(long, supplier));
  assert.ok(runs.filter((run) => run.includes("عميل")).length > 1, "the long name is drawn as several runs");
  assert.ok(awV2ReceiptTextLines(detail, supplier).some((line) => line.startsWith("تاريخ الاستلام (توقيت الرياض)")));
});

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function setup(role, { get = async () => detail, readSupplierProfile = async () => supplier } = {}) {
  const calls = [];
  const service = createAwV2Service({
    getDatabase: () => ({ awV2: { get: async (a) => (calls.push(["get", a]), get(a)) }, finance: { readSupplierProfile: async (a) => (calls.push(["profile", a]), readSupplierProfile(a)) } }),
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "11", role } : null), json,
    systemAuthority: { isSystemOwner: async () => false }, createStorage: () => ({}),
  });
  return { service, calls };
}
const ON = { AW_V2_HTTP_ENABLED: "true", FINANCE_HTTP_ENABLED: "true" };
const get = (qs = "") => new Request(`https://api.test/x${qs}`);

test("receipt routes resolve and are wired to handlers", () => {
  assert.deepEqual(matchRoute("/api/technician/aw-requests/7/receipt", "GET"), { id: "awTechnicianReceipt", params: { id: "7" } });
  assert.deepEqual(matchRoute("/api/accounting/aw-requests/7/receipt", "GET"), { id: "awAccountingReceipt", params: { id: "7" } });
  assert.equal(matchRoute("/api/technician/aw-requests/abc/receipt", "GET").id, "notFound");
  assert.equal(matchRoute("/api/technician/aw-requests/7/receipt", "POST").id, "notFound");
  const handlers = createRouteHandlers({ awV2: { technician: { receipt: () => "tech" }, accounting: { receipt: () => "acct" } } });
  assert.equal(handlers.awTechnicianReceipt({ request: 1, params: {}, env: {} }), "tech");
  assert.equal(handlers.awAccountingReceipt({ request: 1, params: {}, env: {} }), "acct");
});

test("technician receipt: own request only (actor from the token, SQL scope), safe PDF headers, no actor from the query", async () => {
  const { service, calls } = setup("technician");
  const res = await service.technician.receipt(get("?actorUserId=999&actorRole=admin"), { id: "7" }, ON);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.match(res.headers.get("cache-control"), /no-store/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("content-disposition"), 'attachment; filename="AWR-2026-000001-receipt.pdf"');
  assert.equal(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 5)), "%PDF-");
  const [, args] = calls.find((c) => c[0] === "get");
  assert.deepEqual(args, { requestId: 7, actorUserId: 11, actorRole: "technician" });
});

test("technician receipt: someone else's request is a 404 from the SQL scope and builds nothing", async () => {
  const { service, calls } = setup("technician", { get: async () => { throw Object.assign(new Error("AW_REQUEST_NOT_FOUND"), { code: "P0001" }); } });
  const res = await service.technician.receipt(get(), { id: "7" }, ON);
  assert.equal(res.status, 404);
  assert.equal(calls.some((c) => c[0] === "profile"), false);
});

test("receipt: no receipt yet is 409 AW_INVALID_STATE, no company profile is 409 FIN_SUPPLIER_PROFILE_REQUIRED, bad stored money is 503", async () => {
  const a = await setup("technician", { get: async () => ({ ...detail, receipt: null }) }).service.technician.receipt(get(), { id: "7" }, ON);
  assert.deepEqual([a.status, (await a.json()).code], [409, "AW_INVALID_STATE"]);
  const b = await setup("technician", { readSupplierProfile: async () => ({ configured: false }) }).service.technician.receipt(get(), { id: "7" }, ON);
  assert.deepEqual([b.status, (await b.json()).code], [409, "FIN_SUPPLIER_PROFILE_REQUIRED"]);
  const c = await setup("technician", { get: async () => ({ ...detail, grossTotal: "103.5" }) }).service.technician.receipt(get(), { id: "7" }, ON);
  assert.equal(c.status, 503);
});

test("receipt access table: technician route is technician-only; accounting route is accountant/admin; OM and others get 403 with no database call", async () => {
  for (const role of ["accountant", "admin", "operations_manager", "customer"]) {
    const { service, calls } = setup(role);
    assert.equal((await service.technician.receipt(get(), { id: "7" }, ON)).status, 403, `${role} technician route`);
    assert.equal(calls.length, 0);
  }
  for (const role of ["technician", "operations_manager", "customer"]) {
    const { service, calls } = setup(role);
    assert.equal((await service.accounting.receipt(get(), { id: "7" }, ON)).status, 403, `${role} accounting route`);
    assert.equal(calls.length, 0);
  }
  for (const role of ["accountant", "admin"]) {
    const { service, calls } = setup(role);
    const res = await service.accounting.receipt(get(), { id: "7" }, ON);
    assert.equal(res.status, 200, role);
    assert.deepEqual(calls.find((c) => c[0] === "get")[1], { requestId: 7, actorUserId: 11, actorRole: role });
  }
});

test("receipt routes are closed while the AW flag is off", async () => {
  const { service, calls } = setup("technician");
  assert.equal((await service.technician.receipt(get(), { id: "7" }, {})).status, 503);
  assert.equal(calls.length, 0);
});
