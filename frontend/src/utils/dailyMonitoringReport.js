import { forceLightClone } from './pdfExportDom';
import {
  formatDateTimeLabel,
  formatOrderReturnSlaLabel,
  formatOrderSourceLabel,
  getOrderDeviceCount,
  getOrderDeviceLines,
  getOrderDisplayStatus,
  getOrderExternalStatus,
  getOrderExceedSLA,
  getOrderInstallationDate,
  getOrderDeliveryDate,
  getOrderPickupDate,
  getOrderPrimaryReference,
  getOrderSoId,
  getOrderWoId,
  getOrderTechId,
  getOrderAreaCode,
  getOrderTechCode,
  getOrderAreaName,
  getOrderTechShortName,
  getOrderReturnDeadline,
  getOrderReturnPhase,
  getOrderServiceTypeLabel,
  getOrderWithinSLA,
  isOrderOpenReturn,
  normalizeOrderStatus,
  orderMatchesDailyTaskDate,
} from './internalOrders';

const labels = {
  ar: {
    title: 'تقرير متابعة اليوم',
    subtitle: 'متابعة تشغيلية لحظية — ليس تقرير إغلاق يوم.',
    generatedAt: 'وقت الإنشاء',
    period: 'تاريخ المتابعة',
    kpiSection: 'مؤشرات KPI',
    totalToday: 'مهام اليوم',
    completedToday: 'المكتمل',
    remainingToday: 'المتبقي',
    progressRate: 'نسبة التقدم',
    assignmentRate: 'جاهزية التعيين',
    slaCompliance: 'ضمن SLA',
    unassignedOpen: 'مفتوح غير معيّن',
    urgentOpen: 'عاجل مفتوح',
    returnOpen: 'مسترجعات مفتوحة',
    technicianSection: 'أداء الفنيين',
    technician: 'الفني',
    assigned: 'معيّن',
    completed: 'مكتمل',
    remaining: 'متبقي',
    devicesRemaining: 'أجهزة متبقية',
    closureRate: 'نسبة الإغلاق',
    statusFlag: 'الحالة',
    attentionSection: 'طلبات تحتاج متابعة',
    reference: 'المرجع',
    customer: 'العميل',
    city: 'المدينة',
    orderStatus: 'حالة الطلب',
    devices: 'الأجهزة',
    reasons: 'سبب المتابعة',
    ordersSection: 'تفاصيل مهام اليوم',
    unassigned: 'غير معيّن',
    healthy: 'منتظم',
    watch: 'يحتاج متابعة',
    critical: 'تأخير إغلاق',
    noTechnicians: 'لا توجد مهام معيّنة على فنيين اليوم.',
    noAttention: 'لا توجد طلبات تحتاج متابعة مباشرة ضمن هذا التاريخ.',
    noOrders: 'لا توجد مهام لهذا التاريخ.',
    reasonUnassigned: 'غير معيّن',
    reasonDelayed: 'متأخر أو معلّق',
    reasonUrgent: 'أولوية عاجلة',
    reasonSla: 'تجاوز SLA',
    reasonReturn: 'مسترجع مفتوح',
    reasonUnscheduled: 'بلا موعد منسق',
    sheetKpi: 'KPI',
    sheetTechnicians: 'Technicians',
    sheetAttention: 'Attention',
    sheetOrders: 'Today Orders',
  },
  en: {
    title: 'Daily monitoring report',
    subtitle: 'Live operational follow-up — not an end-of-day close export.',
    generatedAt: 'Generated at',
    period: 'Monitoring date',
    kpiSection: 'KPI snapshot',
    totalToday: 'Today tasks',
    completedToday: 'Completed',
    remainingToday: 'Remaining',
    progressRate: 'Progress rate',
    assignmentRate: 'Assignment readiness',
    slaCompliance: 'Within SLA',
    unassignedOpen: 'Open unassigned',
    urgentOpen: 'Open urgent',
    returnOpen: 'Open returns',
    technicianSection: 'Technician performance',
    technician: 'Technician',
    assigned: 'Assigned',
    completed: 'Completed',
    remaining: 'Remaining',
    devicesRemaining: 'Devices remaining',
    closureRate: 'Closure rate',
    statusFlag: 'Status',
    attentionSection: 'Orders needing follow-up',
    reference: 'Reference',
    customer: 'Customer',
    city: 'City',
    orderStatus: 'Order status',
    devices: 'Devices',
    reasons: 'Follow-up reason',
    ordersSection: 'Today task details',
    unassigned: 'Unassigned',
    healthy: 'On track',
    watch: 'Needs follow-up',
    critical: 'Closure delay',
    noTechnicians: 'No technician-assigned tasks for this date.',
    noAttention: 'No orders need direct follow-up for this date.',
    noOrders: 'No tasks found for this date.',
    reasonUnassigned: 'Unassigned',
    reasonDelayed: 'Delayed or suspended',
    reasonUrgent: 'Urgent priority',
    reasonSla: 'Exceeded SLA',
    reasonReturn: 'Open return',
    reasonUnscheduled: 'Missing schedule',
    sheetKpi: 'KPI',
    sheetTechnicians: 'Technicians',
    sheetAttention: 'Attention',
    sheetOrders: 'Today Orders',
  },
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const isOpenOrder = (order) =>
  !['completed', 'canceled', 'cancelled', 'returned', 'refunded'].includes(String(order?.status || '').trim().toLowerCase());

const getAttentionReasons = (order, t) => {
  const reasons = [];
  if (isOpenOrder(order) && !order.technicianId) {
    reasons.push(t.reasonUnassigned);
  }
  if (['delayed', 'suspended'].includes(String(order.status || '').trim())) {
    reasons.push(t.reasonDelayed);
  }
  if (String(order.priority || '').trim() === 'urgent' && isOpenOrder(order)) {
    reasons.push(t.reasonUrgent);
  }
  if (getOrderExceedSLA(order) === 'Yes' && isOpenOrder(order)) {
    reasons.push(t.reasonSla);
  }
  if (isOrderOpenReturn(order)) {
    reasons.push(t.reasonReturn);
  }
  if (!String(order.scheduledDate || '').trim() && isOpenOrder(order)) {
    reasons.push(t.reasonUnscheduled);
  }
  return reasons;
};

const getTechnicianStatusFlag = (row, t) => {
  if (row.remaining >= 4 && row.closureRate < 45) {
    return t.critical;
  }
  if (row.remaining >= 2 && row.closureRate < 70) {
    return t.watch;
  }
  if (row.slaRiskCount > 0 || row.urgentRemaining > 0) {
    return t.watch;
  }
  return t.healthy;
};

export const buildMonitoringDetailedOrderHeader = (lang = 'ar') =>
  lang === 'ar'
    ? [
        'المرجع',
        'SO ID',
        'WO ID',
        'اسم العميل',
        'الجوال',
        'واتساب',
        'مصدر الطلب',
        'الحالة الداخلية',
        'الحالة الخارجية',
        'حالة العرض',
        'الحالة',
        'المدينة',
        'الحي',
        'العنوان',
        'عدد الأجهزة',
        'تفاصيل الأجهزة',
        'نوع الخدمة',
        'نوع التوصيل',
        'تاريخ التوصيل',
        'تاريخ الاستلام',
        'تاريخ التركيب',
        'الموعد المفضل',
        'الموعد المنسق',
        'الفني',
        'كود الفني في الإكسل',
        'Tech ID',
        'Area Code',
        'Tech Code',
        'Area Name',
        'Tech Short Name',
        'ضمن SLA',
        'تجاوز SLA',
        'حالة الاسترجاع',
        'الموعد النهائي للاسترجاع',
        'مهلة الاسترجاع',
        'ملخص الخدمة',
        'ملاحظات',
      ]
    : [
        'Reference',
        'SO ID',
        'WO ID',
        'Customer',
        'Phone',
        'WhatsApp',
        'Order Source',
        'Internal Status',
        'External Status',
        'Display Status',
        'Status',
        'City',
        'District',
        'Address',
        'Device Count',
        'Device Details',
        'Service Type',
        'Delivery Type',
        'Delivery Date',
        'Pickup Date',
        'Installation Date',
        'Preferred Slot',
        'Scheduled Slot',
        'Technician',
        'Excel Technician Code',
        'Tech ID',
        'Area Code',
        'Tech Code',
        'Area Name',
        'Tech Short Name',
        'Within SLA',
        'Exceed SLA',
        'Return Phase',
        'Return Deadline',
        'Return SLA',
        'Service Summary',
        'Notes',
      ];

export const buildMonitoringDetailedOrderRow = (order = {}, lang = 'ar') => [
  getOrderPrimaryReference(order),
  getOrderSoId(order) || '—',
  getOrderWoId(order) || '—',
  order.customerName || '—',
  order.phone || '—',
  order.whatsappPhone || order.phone || '—',
  formatOrderSourceLabel(order, lang),
  normalizeOrderStatus(order.status) || '—',
  getOrderExternalStatus(order) || '—',
  getOrderDisplayStatus(order, lang),
  getOrderDisplayStatus(order, lang),
  order.city || '—',
  order.district || '—',
  order.addressText || order.address || '—',
  getOrderDeviceCount(order),
  getOrderDeviceLines(order, lang).join(' • ') || '—',
  getOrderServiceTypeLabel(order, lang),
  order.deliveryType || 'none',
  getOrderDeliveryDate(order) || '—',
  getOrderPickupDate(order) || '—',
  getOrderInstallationDate(order) || '—',
  formatDateTimeLabel(order.preferredDate, order.preferredTime, lang),
  formatDateTimeLabel(order.scheduledDate, order.scheduledTime, lang),
  order.technicianName || '—',
  order.excelTechnicianCode || order.importedExcelCode || '—',
  getOrderTechId(order) || '—',
  getOrderAreaCode(order) || '—',
  getOrderTechCode(order) || '—',
  getOrderAreaName(order) || '—',
  getOrderTechShortName(order) || '—',
  getOrderWithinSLA(order) || '—',
  getOrderExceedSLA(order) || '—',
  getOrderReturnPhase(order) || '—',
  getOrderReturnDeadline(order) || '—',
  formatOrderReturnSlaLabel(order, lang) || '—',
  order.serviceSummary || '—',
  order.notes || '—',
];

export function buildDailyMonitoringReportPayload({
  orders = [],
  technicians = [],
  operationalDate,
  lang = 'ar',
}) {
  const t = labels[lang] || labels.en;
  const dayOrders = (Array.isArray(orders) ? orders : []).filter(
    (order) => orderMatchesDailyTaskDate(order, operationalDate) && String(order.status || '').trim() !== 'canceled'
  );
  const completedOrders = dayOrders.filter((order) => String(order.status || '').trim() === 'completed');
  const remainingOrders = dayOrders.filter((order) => isOpenOrder(order));
  const openOrders = remainingOrders;
  const assignedOpenOrders = openOrders.filter((order) => order.technicianId);
  const measuredSlaOrders = dayOrders.filter((order) => getOrderWithinSLA(order) || getOrderExceedSLA(order));
  const withinSlaOrders = measuredSlaOrders.filter((order) => getOrderWithinSLA(order) === 'Yes');

  const kpi = {
    totalToday: dayOrders.length,
    completedToday: completedOrders.length,
    remainingToday: remainingOrders.length,
    progressRate: dayOrders.length ? Math.round((completedOrders.length / dayOrders.length) * 100) : 0,
    assignmentRate: openOrders.length ? Math.round((assignedOpenOrders.length / openOrders.length) * 100) : 100,
    slaRate: measuredSlaOrders.length ? Math.round((withinSlaOrders.length / measuredSlaOrders.length) * 100) : 100,
    unassignedOpen: openOrders.filter((order) => !order.technicianId).length,
    urgentOpen: openOrders.filter((order) => String(order.priority || '').trim() === 'urgent').length,
    returnOpen: dayOrders.filter((order) => isOrderOpenReturn(order)).length,
    totalDevices: dayOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0),
    remainingDevices: remainingOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0),
  };

  const technicianRows = (Array.isArray(technicians) ? technicians : [])
    .map((technician) => {
      const assignedOrders = dayOrders.filter((order) => String(order.technicianId || '') === String(technician.id));
      if (!assignedOrders.length) {
        return null;
      }
      const completed = assignedOrders.filter((order) => String(order.status || '').trim() === 'completed');
      const remaining = assignedOrders.filter((order) => isOpenOrder(order));
      const closureRate = assignedOrders.length ? Math.round((completed.length / assignedOrders.length) * 100) : 0;
      const row = {
        technicianId: technician.id,
        technicianName: technician.name || `#${technician.id}`,
        assigned: assignedOrders.length,
        completed: completed.length,
        remaining: remaining.length,
        devicesRemaining: remaining.reduce((sum, order) => sum + getOrderDeviceCount(order), 0),
        closureRate,
        slaRiskCount: remaining.filter((order) => getOrderExceedSLA(order) === 'Yes').length,
        urgentRemaining: remaining.filter((order) => String(order.priority || '').trim() === 'urgent').length,
      };
      return {
        ...row,
        statusFlag: getTechnicianStatusFlag(row, t),
      };
    })
    .filter(Boolean)
    .sort(
      (left, right) =>
        right.remaining - left.remaining ||
        left.closureRate - right.closureRate ||
        right.devicesRemaining - left.devicesRemaining
    );

  const attentionOrders = remainingOrders
    .map((order) => ({
      order,
      reasons: getAttentionReasons(order, t),
    }))
    .filter((entry) => entry.reasons.length)
    .sort((left, right) => right.reasons.length - left.reasons.length);

  const generatedAt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date());

  return {
    title: t.title,
    subtitle: t.subtitle,
    labels: t,
    fileDate: operationalDate,
    generatedAt,
    kpi,
    technicianRows,
    attentionOrders,
    dayOrders,
  };
}

const makeExcelSheet = (name, rows, columnWidths = []) => {
  const safeName = String(name || 'Sheet')
    .replace(/[\\/?*[\]:]/g, ' ')
    .trim()
    .slice(0, 31);
  return {
    sheet: safeName || 'Sheet',
    data: rows.map((row) => row.map((value) => ({ value: value ?? '' }))),
    columns: columnWidths.map((width) => ({ width })),
  };
};

const exportMonitoringExcel = async (payload, lang) => {
  const module = await import('write-excel-file/browser');
  const writeExcelFile = module.default || module;
  const t = payload.labels;

  const sheets = [
    makeExcelSheet(
    t.sheetKpi,
    [
      [t.title, payload.title],
      [t.subtitle, payload.subtitle],
      [t.period, payload.fileDate],
      [t.generatedAt, payload.generatedAt],
      [],
      [t.kpiSection, ''],
      [t.totalToday, payload.kpi.totalToday],
      [t.completedToday, payload.kpi.completedToday],
      [t.remainingToday, payload.kpi.remainingToday],
      [t.progressRate, `${payload.kpi.progressRate}%`],
      [t.assignmentRate, `${payload.kpi.assignmentRate}%`],
      [t.slaCompliance, `${payload.kpi.slaRate}%`],
      [t.unassignedOpen, payload.kpi.unassignedOpen],
      [t.urgentOpen, payload.kpi.urgentOpen],
      [t.returnOpen, payload.kpi.returnOpen],
    ],
    [28, 18]
    ),
  ];

  sheets.push(makeExcelSheet(
    t.sheetTechnicians,
    [
      [t.technician, t.assigned, t.completed, t.remaining, t.devicesRemaining, t.closureRate, t.statusFlag],
      ...payload.technicianRows.map((row) => [
        row.technicianName,
        row.assigned,
        row.completed,
        row.remaining,
        row.devicesRemaining,
        `${row.closureRate}%`,
        row.statusFlag,
      ]),
    ],
    [24, 10, 10, 10, 14, 12, 18]
  ));

  sheets.push(makeExcelSheet(
    t.sheetAttention,
    [
      [t.reference, t.customer, t.city, t.orderStatus, t.devices, t.reasons],
      ...payload.attentionOrders.map(({ order, reasons }) => [
        getOrderPrimaryReference(order),
        order.customerName || '—',
        order.city || '—',
        getOrderDisplayStatus(order, lang),
        getOrderDeviceCount(order),
        reasons.join(' · '),
      ]),
    ],
    [18, 20, 14, 14, 10, 32]
  ));

  sheets.push(makeExcelSheet(
    t.sheetOrders,
    [
      buildMonitoringDetailedOrderHeader(lang),
      ...payload.dayOrders.map((order) => buildMonitoringDetailedOrderRow(order, lang)),
    ],
    [20, 18, 18, 22, 16, 16, 20, 16, 18, 14, 14, 34, 12, 34, 16, 16, 16, 16, 16, 22, 22, 20, 18, 16, 16, 16, 18, 18, 12, 12, 18, 18, 34, 44]
  ));

  await writeExcelFile(sheets).toFile(`daily-monitoring-${payload.fileDate}.xlsx`);
};

const loadHtml2Pdf = async () => {
  try {
    const module = await import('html2pdf.js');
    return module.default || module;
  } catch {
    const module = await import('html2pdf.js/dist/html2pdf.bundle.js');
    return module.default || module;
  }
};

const ensurePdfFontLink = (() => {
  let loaded = false;
  return () => {
    if (loaded || typeof document === 'undefined') return;
    const existing = document.getElementById('tarkeeb-pdf-font');
    if (existing) {
      loaded = true;
      return;
    }
    const link = document.createElement('link');
    link.id = 'tarkeeb-pdf-font';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@400;700;800&display=swap';
    document.head.appendChild(link);
    loaded = true;
  };
})();

const waitForPdfFonts = async () => {
  ensurePdfFontLink();
  if (typeof document !== 'undefined' && document.fonts?.load) {
    try {
      await Promise.all([
        document.fonts.load('400 16px "Noto Sans Arabic"'),
        document.fonts.load('700 16px "Noto Sans Arabic"'),
        // The app stylesheet already loads these (tokens.css); wait so html2canvas draws with them.
        document.fonts.load('400 16px "Tajawal"'),
        document.fonts.load('700 16px "IBM Plex Sans Arabic"'),
        document.fonts.ready,
      ]);
    } catch {
      // Fallback fonts are acceptable if the remote font is unavailable.
    }
  }
  await new Promise((resolve) => window.setTimeout(resolve, 300));
};

const buildKpiCards = (payload) => {
  const t = payload.labels;
  const cards = [
    [t.totalToday, payload.kpi.totalToday],
    [t.completedToday, payload.kpi.completedToday],
    [t.remainingToday, payload.kpi.remainingToday],
    [t.progressRate, `${payload.kpi.progressRate}%`],
    [t.assignmentRate, `${payload.kpi.assignmentRate}%`],
    [t.slaCompliance, `${payload.kpi.slaRate}%`],
    [t.unassignedOpen, payload.kpi.unassignedOpen],
    [t.urgentOpen, payload.kpi.urgentOpen],
  ];
  return cards
    .map(
      ([label, value]) => `
        <div style="padding:12px 14px;border:1px solid #d6dfdb;border-radius:16px;background:#ffffff;">
          <div style="font-size:13px;color:#4f5f58;margin-bottom:4px;">${escapeHtml(label)}</div>
          <div style="font-size:24px;font-weight:800;color:#17251f;font-variant-numeric:tabular-nums;">${escapeHtml(value)}</div>
        </div>
      `
    )
    .join('');
};

// PDF palette (visual system phase 3, reports): html2canvas renders this markup outside the app
// stylesheet, so it carries literal colours. Each one equals a light token in styles/tokens.css:
// n-900 text, n-600 secondary text, n-200 lines, n-100 table header with n-700 text, n-50 header tint.
// Nothing is smaller than 13px, and headings name the heading font first.
const PDF_HEAD_FONT = '"IBM Plex Sans Arabic", "Tajawal", "Noto Sans Arabic", Tahoma, "Segoe UI", Arial, sans-serif';
const pdfBodyFont = (lang) =>
  lang === 'ar' ? '"Tajawal", "Noto Sans Arabic", Tahoma, "Segoe UI", Arial, sans-serif' : '"Tajawal", Arial, "Segoe UI", sans-serif';

export const monitoringPdfWrapperStyle = (lang = 'ar') =>
  `position:absolute;left:0;top:0;width:1120px;max-width:1122px;min-height:720px;overflow:visible;z-index:2147483647;opacity:1;pointer-events:none;background:#ffffff;color:#17251f;font-family:${pdfBodyFont(lang)};padding:28px;`;

export function buildMonitoringPdfMarkup(payload, lang = 'ar') {
  const t = payload.labels;
  const technicianRows = payload.technicianRows.length
    ? payload.technicianRows
        .map(
          (row) => `
            <tr>
              <td>${escapeHtml(row.technicianName)}</td>
              <td>${row.assigned}</td>
              <td>${row.completed}</td>
              <td>${row.remaining}</td>
              <td>${row.devicesRemaining}</td>
              <td>${row.closureRate}%</td>
              <td>${escapeHtml(row.statusFlag)}</td>
            </tr>
          `
        )
        .join('')
    : `<tr><td colspan="7">${escapeHtml(t.noTechnicians)}</td></tr>`;

  const attentionRows = payload.attentionOrders.length
    ? payload.attentionOrders
        .map(
          ({ order, reasons }) => `
            <tr>
              <td>${escapeHtml(getOrderPrimaryReference(order))}</td>
              <td>${escapeHtml(order.customerName || '—')}</td>
              <td>${escapeHtml(order.city || '—')}</td>
              <td>${escapeHtml(getOrderDisplayStatus(order, lang))}</td>
              <td>${getOrderDeviceCount(order)}</td>
              <td>${escapeHtml(reasons.join(' · '))}</td>
            </tr>
          `
        )
        .join('')
    : `<tr><td colspan="6">${escapeHtml(t.noAttention)}</td></tr>`;

  const detailRows = payload.dayOrders.length
    ? payload.dayOrders
        .map((order) => `
          <tr>
            <td>${escapeHtml(getOrderPrimaryReference(order))}</td>
            <td>${escapeHtml(order.customerName || '—')}</td>
            <td>${escapeHtml([order.phone, order.whatsappPhone].filter(Boolean).join(' / ') || '—')}</td>
            <td>${escapeHtml(formatOrderSourceLabel(order, lang))}</td>
            <td>${escapeHtml(getOrderDisplayStatus(order, lang))}</td>
            <td>${escapeHtml([order.city, order.district].filter(Boolean).join(' - ') || '—')}</td>
            <td>${escapeHtml(getOrderDeviceLines(order, lang).join(' • ') || String(getOrderDeviceCount(order)))}</td>
            <td>${escapeHtml(
              [
                formatDateTimeLabel(order.preferredDate, order.preferredTime, lang),
                formatDateTimeLabel(order.scheduledDate, order.scheduledTime, lang),
              ].filter((value, index, values) => value && value !== '—' && values.indexOf(value) === index).join(' / ') || '—'
            )}</td>
            <td>${escapeHtml(order.technicianName || t.unassigned)}</td>
            <td>${escapeHtml(getOrderServiceTypeLabel(order, lang))}</td>
            <td>${escapeHtml(
              [
                getOrderExternalStatus(order) ? `${lang === 'ar' ? 'خارجي' : 'External'}: ${getOrderExternalStatus(order)}` : '',
                getOrderReturnPhase(order) ? `${lang === 'ar' ? 'استرجاع' : 'Return'}: ${getOrderReturnPhase(order)} ${formatOrderReturnSlaLabel(order, lang) || ''}` : '',
                order.serviceSummary || '',
                order.notes || '',
              ].filter(Boolean).join(' | ') || '—'
            )}</td>
          </tr>
        `)
        .join('')
    : `<tr><td colspan="11">${escapeHtml(t.noOrders)}</td></tr>`;

  return `
    <style>
      table { width:100%; border-collapse:collapse; table-layout:fixed; font-size:13px; margin-top:10px; font-variant-numeric:tabular-nums; }
      th, td { border:1px solid #d6dfdb; padding:8px 10px; vertical-align:top; text-align:${lang === 'ar' ? 'right' : 'left'}; overflow-wrap:anywhere; word-break:break-word; }
      thead th { background:#e9efec; color:#36463f; font-weight:800; }
      h1, h2 { font-family:${PDF_HEAD_FONT}; color:#17251f; }
      h2 { margin:0 0 8px; font-size:18px; }
      section { margin-top:22px; }
    </style>
    <header style="display:grid;gap:10px;padding:20px;border-radius:24px;background:linear-gradient(135deg,#f6f9f7,#ffffff);border:1px solid #d6dfdb;">
      <div style="display:flex;justify-content:space-between;gap:16px;align-items:flex-start;">
        <div style="display:grid;gap:6px;">
          <div style="font-size:13px;color:#4f5f58;">${escapeHtml(t.title)}</div>
          <h1 style="margin:0;font-size:28px;color:#17251f;">${escapeHtml(payload.title)}</h1>
          <p style="margin:0;color:#4f5f58;">${escapeHtml(payload.subtitle)}</p>
        </div>
        <div style="display:grid;gap:6px;text-align:${lang === 'ar' ? 'left' : 'right'};">
          <div style="font-size:13px;color:#4f5f58;">${escapeHtml(t.period)}</div>
          <strong>${escapeHtml(payload.fileDate)}</strong>
          <div style="font-size:13px;color:#4f5f58;">${escapeHtml(payload.generatedAt)}</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;">${buildKpiCards(payload)}</div>
    </header>
    <section>
      <h2>${escapeHtml(t.technicianSection)}</h2>
      <table>
        <thead>
          <tr>
            <th>${escapeHtml(t.technician)}</th>
            <th>${escapeHtml(t.assigned)}</th>
            <th>${escapeHtml(t.completed)}</th>
            <th>${escapeHtml(t.remaining)}</th>
            <th>${escapeHtml(t.devicesRemaining)}</th>
            <th>${escapeHtml(t.closureRate)}</th>
            <th>${escapeHtml(t.statusFlag)}</th>
          </tr>
        </thead>
        <tbody>${technicianRows}</tbody>
      </table>
    </section>
    <section>
      <h2>${escapeHtml(t.attentionSection)}</h2>
      <table>
        <thead>
          <tr>
            <th>${escapeHtml(t.reference)}</th>
            <th>${escapeHtml(t.customer)}</th>
            <th>${escapeHtml(t.city)}</th>
            <th>${escapeHtml(t.orderStatus)}</th>
            <th>${escapeHtml(t.devices)}</th>
            <th>${escapeHtml(t.reasons)}</th>
          </tr>
        </thead>
        <tbody>${attentionRows}</tbody>
      </table>
    </section>
    <section>
      <h2>${escapeHtml(t.ordersSection)}</h2>
      <table>
        <thead>
          <tr>
            <th>${escapeHtml(t.reference)}</th>
            <th>${escapeHtml(t.customer)}</th>
            <th>${escapeHtml(lang === 'ar' ? 'التواصل' : 'Contact')}</th>
            <th>${escapeHtml(lang === 'ar' ? 'المصدر' : 'Source')}</th>
            <th>${escapeHtml(t.orderStatus)}</th>
            <th>${escapeHtml(t.city)}</th>
            <th>${escapeHtml(t.devices)}</th>
            <th>${escapeHtml(lang === 'ar' ? 'المواعيد' : 'Slots')}</th>
            <th>${escapeHtml(t.technician)}</th>
            <th>${escapeHtml(lang === 'ar' ? 'نوع الخدمة' : 'Service type')}</th>
            <th>${escapeHtml(lang === 'ar' ? 'تفاصيل وملاحظات' : 'Details and notes')}</th>
          </tr>
        </thead>
        <tbody>${detailRows}</tbody>
      </table>
    </section>
  `;
}

const exportMonitoringPdf = async (payload, lang) => {
  await waitForPdfFonts();
  const html2pdf = await loadHtml2Pdf();
  const wrapper = document.createElement('div');
  wrapper.setAttribute('data-pdf-export', 'true');
  wrapper.dir = lang === 'ar' ? 'rtl' : 'ltr';
  wrapper.style.cssText = monitoringPdfWrapperStyle(lang);
  wrapper.innerHTML = buildMonitoringPdfMarkup(payload, lang);

  document.body.appendChild(wrapper);
  try {
    await new Promise((resolve) => window.setTimeout(resolve, 450));
    await html2pdf()
      .set({
        margin: [8, 8, 8, 8],
        filename: `daily-monitoring-${payload.fileDate}.pdf`,
        html2canvas: {
          scale: 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false,
          scrollX: 0,
          scrollY: 0,
          windowWidth: 1120,
          onclone: (clonedDocument) => {
            forceLightClone(clonedDocument);
            const clonedNode = clonedDocument.querySelector('[data-pdf-export="true"]');
            if (!clonedNode) {
              return;
            }
            clonedNode.style.position = 'relative';
            clonedNode.style.left = '0';
            clonedNode.style.top = '0';
            clonedNode.style.width = '1120px';
            clonedNode.style.maxHeight = 'none';
            clonedNode.style.overflow = 'visible';
            clonedNode.style.opacity = '1';
            clonedNode.style.zIndex = '1';
            clonedNode.style.pointerEvents = 'auto';
          },
        },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' },
        pagebreak: { mode: ['css', 'legacy'] },
      })
      .from(wrapper)
      .save();
  } finally {
    wrapper.remove();
  }
};

export async function exportDailyMonitoringReport({
  orders,
  technicians,
  operationalDate,
  lang = 'ar',
  format = 'pdf',
}) {
  const payload = buildDailyMonitoringReportPayload({ orders, technicians, operationalDate, lang });
  if (format === 'excel') {
    await exportMonitoringExcel(payload, lang);
    return payload;
  }

  await exportMonitoringPdf(payload, lang);
  return payload;
}
