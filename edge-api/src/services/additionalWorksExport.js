import * as XLSX from "xlsx";

// Export only the authorized queue DTO. XLSX cells are text or numbers, never
// spreadsheet formulas, including customer-entered names beginning with '='.
export function buildAdditionalWorksWorkbook(items, { filters = {}, exportedAt = new Date().toISOString() } = {}) {
  const headings = ["رقم الطلب / Request", "مرجع الخدمة / Service order", "العميل / Customer", "المدينة / City", "الفني / Technician", "الحالة / Status", "المقترح / Proposed", "المعتمد / Approved", "المستلم / Collected", "عدد البنود / Lines", "تعديل سعر / Override", "بند مخصص / Custom", "تاريخ الرفع / Submitted", "تاريخ القرار / Decided"];
  const rows = items.map((item) => [
    String(item.requestNumber ?? ""), String(item.orderReference ?? ""), String(item.customerName ?? ""),
    String(item.city ?? ""), String(item.technicianName ?? ""), String(item.status ?? ""),
    item.proposedTotal, item.approvedTotal ?? "", item.collectedAmount, item.lineCount,
    item.hasOverride ? "Yes" : "No", item.hasCustom ? "Yes" : "No", String(item.submittedAt ?? ""), String(item.decidedAt ?? ""),
  ]);
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([headings, ...rows]);
  sheet["!cols"] = headings.map((_, index) => ({ wch: [2, 3, 4].includes(index) ? 26 : 22 }));
  for (let row = 1; row <= rows.length; row += 1) for (const column of [6, 7, 8]) {
    const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
    if (cell?.t === "n") cell.z = "0.00";
  }
  book.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(book, sheet, "الأعمال الإضافية");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["Exported at (UTC)", exportedAt], ["Rows", items.length],
    ["Scope", "Authorized accounting queue; current values read with keyset pagination"],
    ...Object.entries(filters).filter(([key, value]) => !["cursorSubmittedAt", "cursorId", "limit"].includes(key) && value !== null).map(([key, value]) => [key, String(value)]),
  ]), "بيانات التصدير");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx", compression: true }));
}
