import { jsPDF } from "jspdf";
import { additionalWorksFontBase64 } from "../assets/additionalWorksFont.js";
import { EXTERNAL_INVOICE_NOTICE_AR, EXTERNAL_INVOICE_NOTICE_EN } from "./awV2Receipt.js";

// Strip C0 control and bidi-override characters before they reach the PDF text layer.
// eslint-disable-next-line no-control-regex
const clean = (value) => String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g, "").trim();
const invalid = () => { throw new Error("ADDITIONAL_WORK_DOCUMENT_INVALID"); };

// Parse already-persisted two-decimal amounts exactly. Never recompute a price,
// subtotal or tax from the current catalog or from browser-provided totals.
function minor(value, { signed = false } = {}) {
  const text = String(value ?? "");
  if (!(signed ? /^-?\d{1,12}(?:\.\d{1,2})?$/ : /^\d{1,12}(?:\.\d{1,2})?$/).test(text)) invalid();
  const negative = text.startsWith("-");
  const [whole, fraction = ""] = text.replace(/^-/, "").split(".");
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return negative ? -result : result;
}

function displayMinor(value) {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  return `${negative ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

const money = (value) => displayMinor(minor(value));
const dateText = (value) => {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) invalid();
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(date);
};

export function buildAdditionalWorkPdf(detail, { final = false } = {}) {
  if (final && detail?.status !== "approved") throw new Error("ADDITIONAL_WORK_CERTIFICATE_NOT_APPROVED");
  if (!detail || !Array.isArray(detail.lines) || detail.lines.length < 1 || detail.lines.length > 20
    || !/^AW-\d{4}-\d{6,}$/.test(String(detail.requestNumber || "")) || !Number.isFinite(Number(detail.vatRate))
    || Number(detail.vatRate) < 0 || Number(detail.vatRate) > 1) invalid();
  const side = final ? "approved" : "proposed";
  for (const key of [`${side}Subtotal`, `${side}VatAmount`, `${side}Total`, "collectedAmount"]) minor(detail[key]);
  for (const line of detail.lines) {
    if (!clean(line.labelAr) || !clean(line.unitAr) || Number(line.quantity) <= 0) invalid();
    minor(line.quantity);
    minor(line[`${side}UnitPrice`]);
    minor(line[`${side}LineTotal`]);
  }
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true, putOnlyUsedFonts: true });
  doc.addFileToVFS("additional-works.ttf", additionalWorksFontBase64);
  doc.addFont("additional-works.ttf", "AdditionalWorks", "normal");
  doc.setFont("AdditionalWorks");
  doc.setR2L(false);
  doc.setProperties({ title: `${final ? "Final approval certificate" : "Provisional receipt - Not approved"} ${detail.requestNumber}` });
  const margin = 12;
  const width = 186;
  const bottom = 279;
  let y = margin;
  const newPage = () => { doc.addPage(); y = margin; };
  const ensure = (height) => { if (y + height > bottom) newPage(); };
  const setText = (size = 9, color = [25, 42, 52]) => { doc.setFontSize(size); doc.setTextColor(...color); };
  const linesFor = (text, maxWidth, size = 9) => {
    setText(size);
    return clean(text).split(/\r?\n/).flatMap((line) => doc.splitTextToSize(line, maxWidth));
  };
  const paragraph = (text, { size = 9, align = "right", color, band = false } = {}) => {
    for (const line of linesFor(text, width - 4, size)) {
      const height = size * 0.48 + 3;
      ensure(height);
      if (band) { doc.setFillColor(233, 242, 243); doc.rect(margin, y, width, height, "F"); }
      setText(size, color);
      doc.text(line, align === "right" ? margin + width - 2 : align === "center" ? 105 : margin + 2, y + size * 0.48 + 0.5, { align });
      y += height;
    }
    y += 1;
  };
  // One labelled line as three single-direction runs: English label (left),
  // value (middle), Arabic label (right). Mixing scripts in one jsPDF run lets
  // the bidi pass reorder labels, amounts and parentheses.
  const field = (en, ar, value, { size = 9, band = false } = {}) => {
    const columns = [
      { lines: linesFor(en, 52, size), x: margin + 2, align: "left" },
      { lines: linesFor(value, 62, size), x: margin + 56, align: "left" },
      { lines: linesFor(ar, 62, size), x: margin + width - 2, align: "right" },
    ];
    const step = size * 0.48 + 3;
    const height = Math.max(1, ...columns.map((column) => column.lines.length)) * step;
    ensure(height);
    if (band) { doc.setFillColor(233, 242, 243); doc.rect(margin, y, width, height, "F"); }
    setText(size);
    for (const column of columns) {
      column.lines.forEach((line, index) => doc.text(line, column.x, y + size * 0.48 + 0.5 + index * step, { align: column.align }));
    }
    y += height + 1;
  };
  paragraph(final ? "شهادة اعتماد الأعمال الإضافية" : "إيصال مبدئي للأعمال الإضافية", { size: 16, align: "center" });
  paragraph(final ? "Final additional works approval certificate" : "Provisional additional works receipt", { size: 11, align: "center" });
  if (!final) {
    paragraph("غير معتمد", { size: 15, align: "center", color: [164, 56, 31], band: true });
    paragraph("Not approved", { size: 13, align: "center", color: [164, 56, 31], band: true });
  }
  paragraph(EXTERNAL_INVOICE_NOTICE_AR, { size: 11, align: "center" });
  paragraph(EXTERNAL_INVOICE_NOTICE_EN, { size: 10, align: "center" });
  field("Reference", "المرجع", detail.requestNumber);
  field("Service order", "طلب الخدمة", clean(detail.order?.reference) || String(detail.serviceOrderId || "-"));
  field("Customer", "العميل", clean(detail.order?.customerName) || "-");
  field("City", "المدينة", clean(detail.order?.city) || "-");
  field("Technician", "الفني", clean(detail.technician?.name) || "-");
  field("Submitted by", "رافع الطلب", clean(detail.submittedBy?.name) || "-");
  field("Submitted (Riyadh)", "تاريخ الرفع", dateText(detail.submittedAt));
  if (final) {
    field("Approved by", "المعتمد", clean(detail.decidedBy?.name) || clean(detail.decidedBy?.id) || "-");
    field("Approval (Riyadh)", "تاريخ الاعتماد", dateText(detail.decidedAt));
  } else field("Current status", "حالة الطلب", clean(detail.status));
  y += 3;
  const widths = [28, 28, 24, 106]; // Physical LTR layout, bilingual work description at right.
  const headers = ["المبلغ\nAmount", "سعر الوحدة\nUnit price", "الكمية\nQuantity", "العمل الإضافي\nAdditional work"];
  function row(cells, header = false) {
    const size = header ? 8 : 8.5;
    const lines = cells.map((value, index) => linesFor(value, widths[index] - 4, size));
    const count = Math.max(1, ...lines.map((value) => value.length));
    let offset = 0;
    while (offset < count) {
      if (y + 9 > bottom) { newPage(); if (!header) row(headers, true); }
      const take = Math.min(count - offset, Math.max(1, Math.floor((bottom - y - 4) / 4.2)));
      const height = take * 4.2 + 4;
      let x = margin;
      for (let index = 0; index < widths.length; index += 1) {
        if (header) { doc.setFillColor(233, 242, 243); doc.rect(x, y, widths[index], height, "F"); }
        doc.setDrawColor(190, 207, 211); doc.rect(x, y, widths[index], height);
        setText(size);
        const align = index === 3 ? "right" : "center";
        lines[index].slice(offset, offset + take).forEach((line, lineIndex) => {
          doc.text(line, align === "right" ? x + widths[index] - 2 : x + widths[index] / 2, y + 4.2 + lineIndex * 4.2, { align });
        });
        x += widths[index];
      }
      y += height; offset += take;
      if (offset < count) { newPage(); if (!header) row(headers, true); }
    }
  }
  ensure(16); row(headers, true);
  for (const line of detail.lines) row([
    money(line[`${side}LineTotal`]), money(line[`${side}UnitPrice`]), [`${line.quantity} ${clean(line.unitAr)}`, clean(line.unitEn) ? `${line.quantity} ${clean(line.unitEn)}` : ""].filter(Boolean).join("\n"),
    [clean(line.labelAr), clean(line.labelEn)].filter(Boolean).join("\n"),
  ]);
  y += 4;
  const currency = clean(detail.currency) || "SAR";
  const vatPercent = `${(Number(detail.vatRate) * 100).toFixed(2)}%`;
  field("Subtotal (excl. VAT)", "المجموع قبل الضريبة", `${money(detail[`${side}Subtotal`])} ${currency}`);
  // The rate stays in the Latin run; a "%" in the Arabic run is placed on the wrong side.
  field(`VAT ${vatPercent}`, "ضريبة القيمة المضافة", `${money(detail[`${side}VatAmount`])} ${currency}`);
  field(final ? "Approved total" : "Proposed total", final ? "الإجمالي المعتمد" : "الإجمالي المقترح", `${money(detail[`${side}Total`])} ${currency}`, { size: 11, band: true });
  field("Collected incl. VAT", "المبلغ المستلم شامل الضريبة", `${money(detail.collectedAmount)} ${currency}`);
  if (final) field("Collected minus approved", "فرق المستلم عن المعتمد", `${displayMinor(minor(detail.collectedAmount) - minor(detail.approvedTotal))} ${currency}`);
  if (clean(detail.technicianNote)) field("Technician note", "ملاحظة الفني", detail.technicianNote);
  if (final && clean(detail.decisionNote)) field("Approval note", "ملاحظة الاعتماد", detail.decisionNote);
  if (!final) paragraph("هذا إيصال مبدئي بالسعر المقترح والمبلغ المسجل؛ لا يمثل اعتماد المحاسبة النهائي.\nThis receipt records proposed work and collected money; it is not final accounting approval.", { size: 8, color: [130, 57, 34] });
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page); setText(8, [85, 104, 111]);
    doc.text(`${detail.requestNumber}  |  ${final ? "Approved" : "Not approved"}  |  ${page} / ${pages}`, 105, 289, { align: "center" });
  }
  return new Uint8Array(doc.output("arraybuffer"));
}
