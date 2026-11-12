export function additionalWorkDocumentFixture({ long = false } = {}) {
  const count = long ? 20 : 2;
  return {
    id: 15, requestNumber: "AW-2026-000015", serviceOrderId: 41, status: "approved", currency: "SAR", vatRate: 0.15,
    submittedAt: "2026-11-10T10:00:00Z", decidedAt: "2026-11-11T08:30:00Z",
    proposedSubtotal: count * 20, proposedVatAmount: count * 3, proposedTotal: count * 23,
    approvedSubtotal: count * 17, approvedVatAmount: count * 2.55, approvedTotal: count * 19.55,
    collectedAmount: 50, technicianNote: "أقر برفع الأعمال المنفذة والمبلغ المستلم للمراجعة.", decisionNote: "اعتماد الأسعار بعد المراجعة المحاسبية.",
    order: { reference: "SYNTHETIC-SO-41", customerName: "عميل اختبار اصطناعي", city: "الرياض" },
    technician: { id: 5, name: "فني الاختبار" }, submittedBy: { id: 11, name: "رافع طلب الاختبار" }, decidedBy: { id: 22, name: "محاسب الاختبار" },
    lines: Array.from({ length: count }, (_, index) => ({
      id: index + 1, labelAr: `${index + 1} - تمديد أنابيب النحاس وعزل التوصيلات${long ? " وربط وحدات التكييف وفحص جودة التركيب وضبط مستوى التشغيل وفق الأعمال المنفذة والمراجعة الفنية".repeat(3) : ""}`,
      labelEn: `${index + 1} - Additional copper pipe installation${long ? " with insulation, connection quality inspection and installed-unit alignment".repeat(3) : ""}`,
      unitAr: "متر", unitEn: "m", quantity: 1, proposedUnitPrice: 20, approvedUnitPrice: 17,
      proposedLineTotal: 20, approvedLineTotal: 17,
    })),
  };
}
