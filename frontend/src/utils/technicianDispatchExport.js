import {
  getOrderDeviceCount,
  getOrderDeviceSummary,
  getOrderDisplayStatus,
  getOrderInstallationDate,
  getOrderMapsLink,
  getOrderPrimaryReference,
  getOrderServiceTypeLabel,
  getOrderTaskDate,
} from './internalOrders';

const text = (value) => String(value ?? '').trim();
const escapeHtml = (value) => text(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;');

const formatDay = (date, lang) => {
  const value = text(date).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '—';
  try {
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-US', { weekday: 'long' })
      .format(new Date(`${value}T12:00:00`));
  } catch {
    return '—';
  }
};

const sortDispatchOrders = (orders = []) => [...orders].sort((left, right) => {
  const leftDate = getOrderInstallationDate(left) || getOrderTaskDate(left) || '9999-12-31';
  const rightDate = getOrderInstallationDate(right) || getOrderTaskDate(right) || '9999-12-31';
  return leftDate.localeCompare(rightDate)
    || text(left.city).localeCompare(text(right.city), 'ar')
    || text(left.district).localeCompare(text(right.district), 'ar')
    || text(getOrderPrimaryReference(left)).localeCompare(text(getOrderPrimaryReference(right)), 'en', { numeric: true });
});

export function buildTechnicianDispatchRows(orders = [], lang = 'ar') {
  return sortDispatchOrders(orders).map((order, index) => {
    const installationDate = getOrderInstallationDate(order) || getOrderTaskDate(order) || '';
    return {
      sequence: index + 1,
      orderNumber: getOrderPrimaryReference(order) || text(order.id) || '—',
      serviceType: getOrderServiceTypeLabel(order, lang) || '—',
      deviceCount: getOrderDeviceCount(order),
      deviceTypes: getOrderDeviceSummary(order, lang) || '—',
      phone: text(order.phone || order.customerPhone) || '—',
      mapLink: getOrderMapsLink(order) || '—',
      installationDay: formatDay(installationDate, lang),
      installationDate: installationDate || '—',
      location: [order.city, order.district].map(text).filter(Boolean).join(' - ') || '—',
      technician: text(order.technicianName) || '—',
      status: getOrderDisplayStatus(order, lang) || '—',
    };
  });
}

export function buildWarehouseRows(orders = [], lang = 'ar') {
  return sortDispatchOrders(orders).map((order, index) => ({
    sequence: index + 1,
    orderNumber: getOrderPrimaryReference(order) || text(order.id) || '—',
    deviceCount: getOrderDeviceCount(order),
    deviceTypes: getOrderDeviceSummary(order, lang) || '—',
    status: getOrderDisplayStatus(order, lang) || '—',
    received: order.warehouseReceivedAt ? (lang === 'ar' ? 'نعم' : 'Yes') : (lang === 'ar' ? 'لا' : 'No'),
    receivedAt: text(order.warehouseReceivedAt).slice(0, 16).replace('T', ' ') || '—',
    technician: text(order.technicianName) || '—',
    installationDate: getOrderInstallationDate(order) || getOrderTaskDate(order) || '—',
  }));
}

const sheet = (name, rows, widths) => ({
  sheet: name.slice(0, 31),
  data: rows.map((row) => row.map((value) => ({ value: value ?? '' }))),
  columns: widths.map((width) => ({ width })),
});

export async function exportTechnicianDispatchExcel({ orders, lang = 'ar', fileDate, filePrefix = 'technician-dispatch', sheetName }) {
  const writeModule = await import('write-excel-file/browser');
  const writeExcelFile = writeModule.default || writeModule;
  const rows = buildTechnicianDispatchRows(orders, lang);
  const headers = lang === 'ar'
    ? ['م', 'رقم الطلب', 'نوع الخدمة', 'عدد الأجهزة', 'أنواع الأجهزة والكميات', 'رقم الجوال', 'رابط الخريطة', 'يوم التركيب', 'تاريخ التركيب', 'الموقع', 'الفني', 'الحالة']
    : ['#', 'Order number', 'Service type', 'Device count', 'Device types and quantities', 'Mobile', 'Map link', 'Installation day', 'Installation date', 'Location', 'Technician', 'Status'];
  await writeExcelFile([sheet(sheetName || (lang === 'ar' ? 'توجيه الفنيين' : 'Technician dispatch'), [headers, ...rows.map((row) => Object.values(row))], [8, 22, 22, 14, 32, 18, 42, 18, 18, 28, 22, 18])])
    .toFile(`${filePrefix}-${fileDate}.xlsx`);
}

export async function exportWarehouseExcel({ orders, lang = 'ar', fileDate }) {
  const writeModule = await import('write-excel-file/browser');
  const writeExcelFile = writeModule.default || writeModule;
  const rows = buildWarehouseRows(orders, lang);
  const headers = lang === 'ar'
    ? ['م', 'رقم الطلب', 'عدد الأجهزة', 'أنواع الأجهزة والكميات', 'حالة الطلب', 'تم الاستلام؟', 'وقت تأكيد الاستلام', 'الفني', 'موعد التركيب']
    : ['#', 'Order number', 'Device count', 'Device types and quantities', 'Order status', 'Received?', 'Receipt confirmed at', 'Technician', 'Installation date'];
  await writeExcelFile([sheet(lang === 'ar' ? 'طلبات المستودع' : 'Warehouse orders', [headers, ...rows.map((row) => Object.values(row))], [8, 22, 14, 32, 20, 16, 24, 22, 18])])
    .toFile(`warehouse-orders-${fileDate}.xlsx`);
}

export function buildTechnicianDispatchPdfElement({ orders, lang = 'ar', fileDate, reportTitle }) {
  const rows = buildTechnicianDispatchRows(orders, lang);
  const wrapper = document.createElement('div');
  wrapper.dir = lang === 'ar' ? 'rtl' : 'ltr';
  // Keep the source in normal flow. html2pdf clones this element into its own
  // container; an absolutely positioned source has zero layout height there
  // and produces a valid but completely blank PDF.
  wrapper.style.cssText = 'position:relative;box-sizing:border-box;width:1080px;background:#fff;color:#172033;padding:28px;font-family:Tahoma,Arial,sans-serif;';
  wrapper.innerHTML = `
    <div style="margin:0 0 6px;font-family:Arial,Tahoma,sans-serif;font-size:23px;font-weight:700;line-height:1.45;letter-spacing:0;word-spacing:normal;text-align:center;">${escapeHtml(reportTitle || (lang === 'ar' ? 'جدول توجيه مهام الفنيين' : 'Technician dispatch schedule'))}</div>
    <div style="margin:0 0 18px;color:#64748b;font-size:13px;text-align:center;">${escapeHtml(fileDate)} · ${rows.length} ${escapeHtml(lang === 'ar' ? 'طلب' : 'orders')}</div>
    <table style="width:100%;border-collapse:collapse;font-size:12px;">
      <thead><tr>${(lang === 'ar'
        ? ['م', 'رقم الطلب', 'نوع الخدمة', 'الجوال', 'الخريطة', 'يوم وموعد التركيب', 'الموقع', 'الفني', 'الحالة']
        : ['#', 'Order', 'Service', 'Mobile', 'Map', 'Installation day/date', 'Location', 'Technician', 'Status'])
        .map((header) => `<th style="border:1px solid #cbd5e1;background:#eef6f3;padding:8px;text-align:start;">${escapeHtml(header)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row) => `<tr>
        <td>${row.sequence}</td><td>${escapeHtml(row.orderNumber)}</td><td>${escapeHtml(row.serviceType)}</td>
        <td>${escapeHtml(row.phone)}</td><td>${row.mapLink === '—' ? '—' : `<a href="${escapeHtml(row.mapLink)}">${escapeHtml(lang === 'ar' ? 'فتح الخريطة' : 'Open map')}</a>`}</td>
        <td>${escapeHtml(`${row.installationDay} · ${row.installationDate}`)}</td><td>${escapeHtml(row.location)}</td><td>${escapeHtml(row.technician)}</td><td>${escapeHtml(row.status)}</td>
      </tr>`).join('')}</tbody>
    </table>
    <style>td{border:1px solid #cbd5e1;padding:8px;vertical-align:top;text-align:start}tr:nth-child(even) td{background:#f8fafc}</style>`;
  return wrapper;
}

export async function exportTechnicianDispatchPdf({ orders, lang = 'ar', fileDate, filePrefix = 'technician-dispatch', reportTitle }) {
  const html2pdfModule = await import('html2pdf.js');
  const html2pdf = html2pdfModule.default || html2pdfModule;
  const wrapper = buildTechnicianDispatchPdfElement({ orders, lang, fileDate, reportTitle });
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1;';
  host.appendChild(wrapper);
  document.body.appendChild(host);
  try {
    if (document.fonts?.ready) await document.fonts.ready;
    await html2pdf().set({
      filename: `${filePrefix}-${fileDate}.pdf`, margin: 7,
      image: { type: 'jpeg', quality: 0.98 }, html2canvas: { scale: 2, useCORS: true, backgroundColor: '#fff' },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' }, pagebreak: { mode: ['css', 'legacy'] },
    }).from(wrapper).save();
  } finally {
    host.remove();
  }
}
