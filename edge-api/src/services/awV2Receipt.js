// edge-api/src/services/awV2Receipt.js
// «إيصال استلام» for v2 requests. RentIT is not the invoicing system in phase 1 (owner decision 15):
// this document confirms money received and points to the external billing system for the tax invoice.
// It is not a tax invoice: no QR code and no ZATCA fields.
import { jsPDF } from "jspdf";
import { additionalWorksFontBase64 } from "../assets/additionalWorksFont.js";
import { MONEY_PATTERN, QUANTITY_PATTERN } from "./awMoney.js";
import { AwV2Error } from "./awV2Common.js";

export const EXTERNAL_INVOICE_NOTICE_AR = "الفاتورة الضريبية تصدر من نظام الفوترة المعتمد";
export const EXTERNAL_INVOICE_NOTICE_EN = "The tax invoice is issued by the approved billing system";
// eslint-disable-next-line no-control-regex
const clean = (value) => String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g, "").trim();
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const money = (value) => (MONEY_PATTERN.test(String(value ?? "")) ? String(value) : fail("AW_DOCUMENT_INVALID"));
const when = (value) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) fail("AW_DOCUMENT_INVALID");
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
};

// Rows are single-script runs: a title, a plain text line, or an Arabic label with a Latin/numeric value.
export function awV2ReceiptRows(detail, supplier) {
  if (!supplier?.configured) fail("FIN_SUPPLIER_PROFILE_REQUIRED");
  if (!detail?.receipt) fail("AW_INVALID_STATE");
  if (!/^AWR-\d{4}-\d{6,}$/.test(String(detail.requestNumber || "")) || !Array.isArray(detail.lines) || detail.lines.length < 1) fail("AW_DOCUMENT_INVALID");
  const rows = [
    { title: "إيصال استلام" }, { title: "Payment receipt" },
    { text: clean(supplier.legalNameAr) }, { text: clean(supplier.legalNameEn) },
    { label: "الرقم الضريبي", value: clean(supplier.vatNumber) }, { label: "السجل التجاري", value: clean(supplier.crNumber) },
    { label: "المرجع", value: detail.requestNumber }, { label: "العميل", value: clean(detail.executionSite?.customerName) },
    { label: "المدينة", value: clean(detail.executionSite?.city) }, { label: "تاريخ الاستلام (توقيت الرياض)", value: when(detail.receipt.receivedAt) },
    { label: "الكمية × السعر الأصلي − الخصم = الصافي + الضريبة = الإجمالي", value: "" },
  ];
  for (const line of detail.lines) {
    if (!QUANTITY_PATTERN.test(String(line.orderedQuantity))) fail("AW_DOCUMENT_INVALID");
    const unit = line.pricingKind === "list" ? money(line.listUnitPrice) : money(line.customUnitPrice);
    rows.push({ label: `البند ${line.lineNo}`, value: `${line.orderedQuantity} x ${unit} - ${money(line.discountApproved || "0.00")}`
      + ` = ${money(line.lineNet)} + ${money(line.lineVat)} = ${money(line.lineGross)}` });
  }
  rows.push({ label: "الصافي", value: money(detail.netTotal) }, { label: "ضريبة القيمة المضافة", value: money(detail.vatTotal) },
    { label: "الإجمالي", value: money(detail.grossTotal) }, { label: "المبلغ المستلم", value: money(detail.receipt.amount) },
    { text: EXTERNAL_INVOICE_NOTICE_AR }, { text: EXTERNAL_INVOICE_NOTICE_EN });
  return rows;
}

export const awV2ReceiptTextLines = (detail, supplier) =>
  awV2ReceiptRows(detail, supplier).map((row) => row.title ?? row.text ?? `${row.label} ${row.value}`.trim());

// Values sit left of the Arabic labels; keep them inside this width so a long customer name or line formula
// wraps onto more lines instead of running under the right-aligned label. Unbreakable strings are cut by character.
export const RECEIPT_VALUE_WIDTH_MM = 100;
export function wrapReceiptValue(doc, value, width = RECEIPT_VALUE_WIDTH_MM) {
  const out = [];
  for (const piece of doc.splitTextToSize(String(value), width)) {
    let rest = String(piece);
    while (rest && doc.getTextWidth(rest) > width) {
      let n = rest.length;
      while (n > 1 && doc.getTextWidth(rest.slice(0, n)) > width) n -= 1;
      out.push(rest.slice(0, n)); rest = rest.slice(n);
    }
    if (rest) out.push(rest);
  }
  return out;
}

export function buildAwV2ReceiptPdf(detail, supplier) {
  const rows = awV2ReceiptRows(detail, supplier);
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true, putOnlyUsedFonts: true });
  doc.addFileToVFS("additional-works.ttf", additionalWorksFontBase64);
  doc.addFont("additional-works.ttf", "AdditionalWorks", "normal");
  doc.setFont("AdditionalWorks");
  doc.setProperties({ title: `Payment receipt ${detail.requestNumber}` });
  let y = 16;
  const next = (height) => { y += height; if (y > 280) { doc.addPage(); y = 16; } };
  for (const row of rows) {
    if (row.title) { doc.setFontSize(15); doc.text(row.title, 105, y, { align: "center" }); next(9); continue; }
    doc.setFontSize(10);
    if (row.text !== undefined) {
      const latin = /[A-Za-z]/.test(row.text);
      for (const part of doc.splitTextToSize(row.text, 180)) { doc.text(part, latin ? 14 : 196, y, { align: latin ? "left" : "right" }); next(6); }
      continue;
    }
    doc.text(row.label, 196, y, { align: "right" });
    const parts = row.value ? wrapReceiptValue(doc, row.value) : [""];
    parts.forEach((part, index) => { if (index > 0) next(5); if (part) doc.text(part, 14, y, { align: "left" }); });
    next(7);
  }
  return new Uint8Array(doc.output("arraybuffer"));
}

// Shared by the technician and accounting receipt routes. `a` is the checked access context; `detail` was read with
// the actor's own scope. Only the PDF leaves: the supplier profile is never echoed.
export async function receiptResponse(a, detail) {
  const supplier = await a.finance.readSupplierProfile({});
  let bytes;
  try { bytes = buildAwV2ReceiptPdf(detail, supplier); } catch (error) {
    if (error?.code === "AW_DOCUMENT_INVALID") throw new AwV2Error("AW_V2_UNAVAILABLE", 503);
    if (error?.code === "AW_INVALID_STATE" || error?.code === "FIN_SUPPLIER_PROFILE_REQUIRED") throw new AwV2Error(error.code, 409);
    throw error;
  }
  return new Response(bytes, { headers: { "Content-Type": "application/pdf", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `attachment; filename="${detail.requestNumber}-receipt.pdf"` } });
}
