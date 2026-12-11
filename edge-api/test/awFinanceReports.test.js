import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { readFile } from "node:fs/promises";
import { buildFinanceWorkbook, REPORTS } from "../src/services/awFinanceReports.js";
import { matchRoute } from "../src/routeMatcher.js";
import { createAwV2Service } from "../src/services/awV2Service.js";

const cellsOf = (bytes) => {
  const book = XLSX.read(bytes, { type: "array" });
  return Object.entries(book.Sheets[book.SheetNames[0]]).filter(([k]) => !k.startsWith("!")).map(([, v]) => v);
};

test("statement workbook keeps money as text, never formulas", () => {
  const bytes = buildFinanceWorkbook("customer-statement", {
    account: { legalName: "=HYPERLINK(\"x\")" }, invoices: [{ number: "EXT-1", issueDate: "2026-12-09", requestNumber: "AWR-2026-000001", grossAmount: "115.00", due: "0.00", kind: "invoice" }],
    credits: [{ kind: "bank_transaction", reference: "CO-T1", date: "2026-12-08", amount: "315.00", available: "200.00" }],
    totals: { invoiced: "115.00", credited: "0.00", outstanding: "0.00", unallocated: "200.00" } }, { exportedAt: "2026-12-09T00:00:00Z" });
  const cells = cellsOf(bytes);
  assert.ok(cells.every((cell) => !cell.f), "no formulas");
  assert.ok(cells.some((cell) => cell.v === "115.00" && cell.t === "s"), "money as exact text");
  assert.ok(cells.some((cell) => String(cell.v).startsWith("'=HYPERLINK")), "leading = is neutralised");
});

// Finding 2 of the PR 6 final review: the export carries each credit's purpose and the unclassified total, as the screen does.
test("statement workbook lists each credit's purpose and the unclassified total", () => {
  const bytes = buildFinanceWorkbook("customer-statement", {
    account: { legalName: "Co" }, invoices: [],
    credits: [
      { kind: "bank_transaction", purpose: "customer_receipt", reference: "RCP-1", date: "2026-12-08", amount: "100.00", available: "100.00" },
      { kind: "bank_transaction", purpose: "contractor_remittance", reference: "RMT-2", date: "2026-12-08", amount: "40.00", available: "40.00" },
      { kind: "bank_transaction", purpose: "unknown", reference: "UNK-3", date: "2026-12-08", amount: "7.00", available: "7.00" },
      { kind: "bank_transaction", reference: "NOP-4", date: "2026-12-08", amount: "3.00", available: "3.00" },
      { kind: "credit_note", reference: "CN-5", date: "2026-12-08", amount: "11.50", available: "11.50" },
    ],
    totals: { invoiced: "0.00", credited: "11.50", outstanding: "0.00", unallocated: "111.50", unclassified: "50.00" } }, { exportedAt: "2026-12-09T00:00:00Z" });
  const book = XLSX.read(bytes, { type: "array" });
  const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, defval: "" });
  const header = rows.find((row) => row[0] === "أرصدة دائنة / Credits");
  assert.deepEqual(header, ["أرصدة دائنة / Credits", "الغرض / Purpose", "المرجع / Reference", "التاريخ / Date", "المبلغ / Amount", "المتاح / Available"]);
  const purposeOf = (reference) => rows.find((row) => row[2] === reference)?.[1];
  assert.equal(purposeOf("RCP-1"), "تحويل من عميل / Customer receipt");
  assert.equal(purposeOf("RMT-2"), "توريد من مقاول / Contractor remittance");
  assert.equal(purposeOf("UNK-3"), "غير مصنّفة / Unclassified");
  assert.equal(purposeOf("NOP-4"), "غير مصنّفة / Unclassified");
  assert.equal(purposeOf("CN-5"), "");
  const totalRow = (label) => rows.find((row) => row[0] === label);
  assert.deepEqual(totalRow("غير مخصص / Unallocated").slice(0, 2), ["غير مخصص / Unallocated", "111.50"]);
  assert.deepEqual(totalRow("غير قابلة للرد أو التخصيص / Unclassified").slice(0, 2), ["غير قابلة للرد أو التخصيص / Unclassified", "50.00"]);
});

test("every formula trigger in user text is neutralised, negative money stays exact", () => {
  const bytes = buildFinanceWorkbook("customer-statement", {
    account: { legalName: "+1" },
    invoices: [{ number: "-2", issueDate: "2026-12-09", requestNumber: "@x", grossAmount: "-5.00", due: "0.00", kind: "credit_note" }],
    credits: [{ kind: "bank_transaction", reference: "\tcmd", date: "2026-12-08", amount: "1.00", available: "1.00" }, { kind: "bank_transaction", reference: "\rcmd", date: "d", amount: "1.00", available: "1.00" }],
    totals: {} }, {});
  const values = cellsOf(bytes).map((c) => String(c.v));
  for (const raw of ["+1", "-2", "@x", "\tcmd", "\rcmd"]) assert.ok(values.includes(`'${raw}`), JSON.stringify(raw));
  assert.ok(values.includes("-5.00"), "money is not prefixed");
});

test("awaiting-external-invoice and reconciliation workbooks neutralise names", () => {
  const a = cellsOf(buildFinanceWorkbook("awaiting-external-invoice", { items: [{ requestNumber: "AWR-1", status: "x", buyerKind: "customer", finalGrossTotal: "10.00", customerName: "=1+1", city: "@c" }] }, {}));
  assert.ok(a.some((c) => c.v === "'=1+1") && a.some((c) => c.v === "'@c") && a.some((c) => c.v === "10.00"));
  const r = cellsOf(buildFinanceWorkbook("reconciliation", { unverifiedReceipts: { count: 2, items: [] }, openReceivables: { count: 1, total: "5.00" } }, {}));
  assert.ok(r.some((c) => c.v === "5.00"));
  assert.throws(() => buildFinanceWorkbook("nope", {}, {}), /AW_QUERY_INVALID/);
});

test("every report has a route, and xlsx paths are rate limited as excel", async () => {
  for (const report of REPORTS) {
    assert.deepEqual(matchRoute(`/api/accounting/aw-reports/${report}`, "GET"), { id: "financeReport", params: { report } });
    assert.deepEqual(matchRoute(`/api/accounting/aw-reports/${report}.xlsx`, "GET"), { id: "financeReportXlsx", params: { report } });
  }
  assert.equal(matchRoute("/api/accounting/aw-reports/other", "GET").id, "notFound");
  const gateway = await readFile(new URL("../src/modules/securityGateway.js", import.meta.url), "utf8");
  for (const report of REPORTS) assert.ok(gateway.includes(`/api/accounting/aw-reports/${report}.xlsx`), report);
});

const ON = { AW_V2_HTTP_ENABLED: "true", FINANCE_HTTP_ENABLED: "true" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const setup = (role, { pages = [] } = {}) => {
  const calls = []; let n = 0;
  const finance = { reconciliation: async (a) => (calls.push(["reconciliation", a]), { openReceivables: { count: 0, total: "0.00" } }),
    invariants: async () => ({ ok: true }), customerStatement: async (a) => (calls.push(["customerStatement", a]), { account: { legalName: "A" }, invoices: [], credits: [], totals: {} }) };
  const awV2 = { contractorStatement: async (a) => (calls.push(["contractorStatement", a]), { custody: [], payables: [], receivables: [] }),
    list: async (a) => (calls.push(["list", a]), pages[n++] ?? { items: [], nextCursor: null }) };
  const service = createAwV2Service({ getDatabase: () => ({ awV2, finance }), json, systemAuthority: { isSystemOwner: async () => false },
    requireRoles: async (_r, _e, roles) => (roles.includes(role) ? { sub: "22", role } : null), createStorage: () => ({}) });
  return { service, calls };
};
const get = (path) => new Request(`https://api.test${path}`);

test("xlsx response is an attachment with hardened headers; json is plain", async () => {
  const { service, calls } = setup("accountant");
  const res = await service.finance.reportXlsx(get("/x?accountId=9&branchId=2"), { report: "customer-statement" }, ON);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(res.headers.get("Content-Disposition"), 'attachment; filename="customer-statement.xlsx"');
  assert.match(res.headers.get("Cache-Control"), /no-store/);
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(XLSX.read(new Uint8Array(await res.arrayBuffer()), { type: "array" }).SheetNames.length, 2);
  assert.deepEqual(calls[0], ["customerStatement", { accountId: 9, branchId: 2 }]);
  const js = await service.finance.reportJson(get("/x"), { report: "reconciliation" }, ON);
  assert.equal(js.status, 200);
  assert.equal((await js.json()).openReceivables.total, "0.00");
});

test("report parameters are validated; admin allowed; flag off refuses", async () => {
  const { service, calls } = setup("admin");
  assert.equal((await (await service.finance.reportJson(get("/x"), { report: "customer-statement" }, ON)).json()).code, "AW_QUERY_INVALID");
  assert.equal((await (await service.finance.reportJson(get("/x?accountId=abc"), { report: "customer-statement" }, ON)).json()).code, "AW_QUERY_INVALID");
  assert.equal((await (await service.finance.reportJson(get("/x"), { report: "contractor-statement" }, ON)).json()).code, "AW_QUERY_INVALID");
  assert.equal((await (await service.finance.reportJson(get("/x"), { report: "bogus" }, ON)).json()).code, "AW_QUERY_INVALID");
  assert.equal((await service.finance.reportJson(get("/x?contractorId=3"), { report: "contractor-statement" }, ON)).status, 200);
  assert.deepEqual(calls.at(-1)[1], { contractorTechnicianId: 3, actorUserId: 22, actorRole: "admin" });
  const off = await service.finance.reportXlsx(get("/x"), { report: "invariants" }, { ...ON, FINANCE_HTTP_ENABLED: "false" });
  assert.equal((await off.json()).code, "FINANCE_DISABLED");
});

test("awaiting-external-invoice pages the list and refuses above 5000 rows with 413", async () => {
  const page = (from, count, next) => ({ items: Array.from({ length: count }, (_, i) => ({ id: from + i, requestNumber: `R${from + i}` })), nextCursor: next });
  const ok = setup("accountant", { pages: [page(1, 100, 100), page(101, 3, null)] });
  const res = await ok.service.finance.reportJson(get("/x"), { report: "awaiting-external-invoice" }, ON);
  assert.equal((await res.json()).items.length, 103);
  assert.equal(ok.calls[1][1].cursorId, 100);
  assert.equal(ok.calls[0][1].queue, "awaiting_external_invoice");
  const pages = Array.from({ length: 60 }, (_, i) => page(i * 100 + 1, 100, (i + 1) * 100));
  const big = await setup("accountant", { pages }).service.finance.reportXlsx(get("/x"), { report: "awaiting-external-invoice" }, ON);
  assert.equal(big.status, 413); assert.equal((await big.json()).code, "AW_EXPORT_LIMIT");
  const stuck = await setup("accountant", { pages: Array.from({ length: 70 }, () => page(1, 1, 1)) }).service.finance.reportJson(get("/x"), { report: "awaiting-external-invoice" }, ON);
  assert.equal(stuck.status, 200);
});
