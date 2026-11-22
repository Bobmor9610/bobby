import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import { buildAdditionalWorkPdf } from "../src/services/additionalWorksCertificate.js";
import { buildAdditionalWorksWorkbook } from "../src/services/additionalWorksExport.js";
import { createAdditionalWorksService } from "../src/services/additionalWorksService.js";
import { matchRoute } from "../src/routeMatcher.js";
import { createRouteHandlers } from "../src/routeHandlers.js";
import { additionalWorkDocumentFixture } from "./fixtures/additionalWorkDocumentFixture.js";

const env = { ADDITIONAL_WORKS_HTTP_ENABLED: "true", ADDITIONAL_WORKS_WRITES_ENABLED: "false" };
const request = (query = "") => new Request(`https://test/api/accounting/additional-works/export${query}`);
function service({ role = "accountant", list, detail = additionalWorkDocumentFixture() } = {}) {
  return createAdditionalWorksService({
    getDatabase: () => ({ additionalWorks: { get: async () => detail, list: list || (async () => ({ items: [], nextCursor: null })) } }),
    requireRoles: async (_request, _env, roles) => roles.includes(role) ? { sub: "22", role } : null,
    json: (body, status) => ({ body, status }),
  });
}

const row = (id) => ({ id, requestNumber: `AW-2026-${String(id).padStart(6, "0")}`, orderReference: "SO-41", customerName: "=2+2", city: "Riyadh", technicianName: "Team", status: "submitted", proposedTotal: 23, approvedTotal: null, collectedAmount: 20, lineCount: 1, hasOverride: false, hasCustom: false, submittedAt: "2026-11-11T08:00:00Z" });

describe("additional works documents", () => {
  it("generates a real server PDF and rejects final certificates without approval", () => {
    const detail = additionalWorkDocumentFixture();
    const bytes = buildAdditionalWorkPdf(detail, { final: true });
    assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
    for (const status of ["submitted", "returned_for_correction", "rejected", "voided"]) {
      assert.throws(() => buildAdditionalWorkPdf({ ...detail, status }, { final: true }), /CERTIFICATE_NOT_APPROVED/);
      assert.ok(buildAdditionalWorkPdf({ ...detail, status }, { final: false }).length > 5000);
    }
    assert.throws(() => buildAdditionalWorkPdf({ ...detail, approvedTotal: null }, { final: true }), /DOCUMENT_INVALID/);
    assert.throws(() => buildAdditionalWorkPdf({ ...detail, lines: [{ ...detail.lines[0], approvedUnitPrice: null }] }, { final: true }), /DOCUMENT_INVALID/);
  });

  it("never draws a text run that mixes Arabic and Latin letters, so bidi cannot scramble amounts", () => {
    // jsPDF's own Arabic plugin hooks the same event; ours runs after it, so
    // Arabic arrives as presentation forms. Mixed runs reorder labels, values
    // and parentheses (e.g. "(15.00%)" rendered as ")%15.00(").
    const arabic = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
    const latin = /[A-Za-z]/;
    const runs = [];
    const capture = (payload) => { runs.push(...[].concat(payload.text)); };
    jsPDF.API.events.push(["preProcessText", capture]);
    try {
      const detail = additionalWorkDocumentFixture();
      buildAdditionalWorkPdf(detail, { final: true });
      buildAdditionalWorkPdf({ ...detail, status: "submitted" }, { final: false });
    } finally {
      jsPDF.API.events.splice(jsPDF.API.events.findIndex(([, handler]) => handler === capture), 1);
    }
    assert.ok(runs.length > 40);
    const mixed = runs.map(String).filter((run) => arabic.test(run) && latin.test(run));
    assert.deepEqual(mixed, []);
  });

  it("serves scoped approved certificates and provisional receipts privately without enabling writes", async () => {
    const result = await service().certificate(request(), { id: "15" }, env);
    assert.ok(result instanceof Response);
    assert.equal(result.headers.get("content-type"), "application/pdf");
    assert.equal(result.headers.get("cache-control"), "private, no-store");
    assert.match(result.headers.get("content-disposition"), /AW-2026-000015-certificate\.pdf/);
    const provisional = await service({ role: "technician", detail: { ...additionalWorkDocumentFixture(), status: "submitted" } }).receipt(request(), { id: "15" }, env);
    assert.equal(provisional.status, 200);
    const rejected = await service({ detail: { ...additionalWorkDocumentFixture(), status: "voided" } }).certificate(request(), { id: "15" }, env);
    assert.deepEqual([rejected.status, rejected.body.code], [409, "ADDITIONAL_WORK_CERTIFICATE_NOT_APPROVED"]);
    const forbidden = await service({ role: "customer" }).certificate(request(), { id: "15" }, env);
    assert.equal(forbidden.status, 403);
  });

  it("exports a workbook with literal strings and numeric monetary cells", () => {
    const bytes = buildAdditionalWorksWorkbook([row(1)]);
    const book = XLSX.read(bytes, { type: "array" });
    const sheet = book.Sheets[book.SheetNames[0]];
    assert.equal(sheet.C2.t, "s"); assert.equal(sheet.C2.v, "=2+2"); assert.equal(sheet.C2.f, undefined);
    assert.equal(sheet.G2.t, "n"); assert.equal(sheet.G2.v, 23);
    assert.equal(sheet.H2.v, "");
  });

  it("keeps business filters across all keyset pages and never returns only the first page", async () => {
    const calls = [];
    const endpoint = service({ list: async (args) => {
      calls.push(args);
      return args.cursorId ? { items: [row(1)], nextCursor: null } : {
        items: Array.from({ length: 100 }, (_, index) => row(index + 2)), nextCursor: { submittedAt: "2026-11-11T08:00:00Z", id: 2 },
      };
    } });
    const result = await endpoint.exportAccounting(request("?status=submitted&city=Riyadh&from=2026-11-01"), {}, env);
    assert.ok(result instanceof Response);
    const book = XLSX.read(await result.arrayBuffer(), { type: "array" });
    assert.equal(XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]]).length, 101);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].city, "Riyadh"); assert.equal(calls[1].status, "submitted"); assert.equal(calls[1].from, "2026-11-01"); assert.equal(calls[1].cursorId, 2);
  });

  it("rejects oversized exports rather than issuing a truncated financial file", async () => {
    let offset = 0;
    const endpoint = service({ list: async () => {
      const items = Array.from({ length: 100 }, (_, index) => row(++offset));
      return { items, nextCursor: { submittedAt: "2026-11-11T08:00:00Z", id: offset } };
    } });
    const result = await endpoint.exportAccounting(request(), {}, env);
    assert.deepEqual([result.status, result.body.code], [413, "ADDITIONAL_WORK_EXPORT_LIMIT"]);
    const invalid = await service().exportAccounting(request("?limit=1"), {}, env);
    assert.equal(invalid.status, 400);
    assert.equal((await service({ role: "technician" }).exportAccounting(request(), {}, env)).status, 403);
  });

  it("routes documents/export through the service boundary", async () => {
    assert.deepEqual(matchRoute("/api/additional-works/15/receipt", "GET"), { id: "additionalWorksReceipt", params: { id: "15" } });
    assert.deepEqual(matchRoute("/api/additional-works/15/certificate", "GET"), { id: "additionalWorksCertificate", params: { id: "15" } });
    assert.deepEqual(matchRoute("/api/accounting/additional-works/export", "GET"), { id: "accountingAdditionalWorksExport", params: {} });
    const handlers = createRouteHandlers({ additionalWorks: { receipt: async () => "receipt", certificate: async () => "certificate", exportAccounting: async () => "export" } });
    assert.equal(await handlers.additionalWorksCertificate({ request: request(), params: {}, env }), "certificate");
    assert.equal(await handlers.accountingAdditionalWorksExport({ request: request(), params: {}, env }), "export");
  });
});
