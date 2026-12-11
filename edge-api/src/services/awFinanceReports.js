// edge-api/src/services/awFinanceReports.js
// Finance report workbooks. Every cell is text (money stays the exact SQL string, no float parsing) except integer counts;
// user-supplied text is neutralised so a spreadsheet application never evaluates it as a formula.
import * as XLSX from "xlsx";

export const REPORTS = Object.freeze(["reconciliation", "invariants", "customer-statement", "contractor-statement", "awaiting-external-invoice"]);
const MONEY_TEXT = /^-?\d{1,10}\.\d{2}$/;
const FORMULA_START = /^[=+\-@\t\r]/;
const blank = (value) => value === null || value === undefined;

// Text from users or the database (names, notes, references, ids): prefix a quote when a formula trigger leads it.
const t = (value) => { const text = blank(value) ? "" : String(value); return FORMULA_START.test(text) ? `'${text}` : text; };
// Money comes from aw_money() as "123.45" (a refund or credit may legitimately be negative): keep it exact; anything else is treated as text.
const m = (value) => (typeof value === "string" && MONEY_TEXT.test(value) ? value : t(value));
const count = (value) => (Number.isSafeInteger(value) ? value : t(value));
const sheetFrom = (rows) => XLSX.utils.aoa_to_sheet(rows);
// Statement credit purposes, the same words as the screen (frontend bankLineRules.js PURPOSES and creditTypeWords): a known
// purpose by name, «غير مصنّفة» only for a bank line whose purpose is missing, "unknown" or not in this list; credit notes have none.
const CREDIT_PURPOSES = Object.freeze({
  customer_receipt: "تحويل من عميل / Customer receipt",
  contractor_remittance: "توريد من مقاول / Contractor remittance",
  contractor_payout: "صرف لمقاول / Contractor payout",
  customer_refund: "رد لعميل / Customer refund",
});
const creditPurpose = (credit) => (credit?.kind === "credit_note" ? ""
  : Object.hasOwn(CREDIT_PURPOSES, String(credit?.purpose)) ? CREDIT_PURPOSES[credit.purpose] : "غير مصنّفة / Unclassified");

const LAYOUTS = {
  "customer-statement": (d) => [
    [["الحساب / Account", t(d.account?.legalName)], [], ["رقم / Number", "النوع / Kind", "التاريخ / Date", "الطلب / Request", "الإجمالي / Gross", "المتبقي / Due"],
      ...(d.invoices || []).map((i) => [t(i.number), t(i.kind), t(i.issueDate), t(i.requestNumber), m(i.grossAmount), m(i.due)]),
      [], ["أرصدة دائنة / Credits", "الغرض / Purpose", "المرجع / Reference", "التاريخ / Date", "المبلغ / Amount", "المتاح / Available"],
      ...(d.credits || []).map((c) => [t(c.kind), creditPurpose(c), t(c.reference), t(c.date), m(c.amount), m(c.available)]),
      [], ["مفوتر / Invoiced", m(d.totals?.invoiced)], ["إشعارات دائنة / Credited", m(d.totals?.credited)],
      ["مستحق / Outstanding", m(d.totals?.outstanding)], ["غير مخصص / Unallocated", m(d.totals?.unallocated)],
      ["غير قابلة للرد أو التخصيص / Unclassified", m(d.totals?.unclassified)]], "كشف العميل"],
  "contractor-statement": (d) => [
    [["العهدة / Custody", m(d.custodyTotal)], [], ["الطلب / Request", "العهدة / Balance"], ...(d.custody || []).map((c) => [t(c.requestNumber), m(c.balance)]),
      [], ["المستحق / Payable", "الحالة / Status", "المبلغ / Amount", "القاعدة / Rule"], ...(d.payables || []).map((p) => [t(p.requestNumber), t(p.status), m(p.amount), t(p.rule)]),
      [], ["الذمة / Receivable", "المبلغ / Amount", "المتبقي / Remaining", "الحالة / Status"], ...(d.receivables || []).map((r) => [t(r.requestNumber), m(r.amount), m(r.remaining), t(r.status)])], "كشف المقاول"],
  reconciliation: (d) => [[["البند / Item", "العدد / Count", "الإجمالي / Total"],
    ...Object.entries(d).map(([key, value]) => (value && typeof value === "object"
      ? [t(key), count(value.count), blank(value.total) ? "" : m(value.total)] : [t(key), "", m(value)]))], "المطابقة"],
  invariants: (d) => [[["الفحص / Check", "النتيجة / Result"], ...Object.entries(d).map(([key, value]) => [t(key), t(JSON.stringify(value))])], "الفحوص"],
  "awaiting-external-invoice": (d) => [[["الطلب / Request", "الحالة / Status", "المشتري / Buyer", "الإجمالي النهائي / Final gross", "العميل / Customer", "المدينة / City"],
    ...(d.items || []).map((i) => [t(i.requestNumber), t(i.status), t(i.buyerKind), m(i.finalGrossTotal ?? i.grossTotal), t(i.customerName), t(i.city)])], "بانتظار فاتورة خارجية"],
};

export function buildFinanceWorkbook(report, data, { exportedAt = new Date().toISOString() } = {}) {
  const layout = Object.hasOwn(LAYOUTS, report) ? LAYOUTS[report] : null;
  if (!layout) throw Object.assign(new Error("AW_QUERY_INVALID"), { code: "AW_QUERY_INVALID" });
  const [rows, name] = layout(data || {});
  const book = XLSX.utils.book_new();
  book.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(book, sheetFrom(rows), name);
  XLSX.utils.book_append_sheet(book, sheetFrom([["Exported at (UTC)", t(exportedAt)], ["Report", report],
    ["Note", "RentIT does not issue tax invoices; invoice numbers are references from the external billing system."]]), "بيانات التصدير");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx", compression: true }));
}
