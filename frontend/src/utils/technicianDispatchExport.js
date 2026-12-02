import { downloadTextPdf } from './downloadTextPdf';
import {
  getOrderDeviceCount,
  getOrderDeviceSummary,
  getOrderDisplayStatus,
  getOrderInstallationDate,
  getOrderMapsLink,
  getOrderReportReference,
  getOrderServiceTypeLabel,
  getOrderTaskDate,
} from './internalOrders';
import { createPdfExportRoot } from './pdfExportDom';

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
    || text(getOrderReportReference(left)).localeCompare(text(getOrderReportReference(right)), 'en', { numeric: true });
});

export function buildTechnicianDispatchRows(orders = [], lang = 'ar') {
  return sortDispatchOrders(orders).map((order, index) => {
    const installationDate = getOrderInstallationDate(order) || getOrderTaskDate(order) || '';
    return {
      sequence: index + 1,
      orderNumber: getOrderReportReference(order) || '—',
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

const formatWarehouseReceiptTime = (value) => {
  if (!value) return '—';
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return '—';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} (UTC+03:00)`;
};

export function buildWarehouseRows(orders = [], lang = 'ar') {
  return sortDispatchOrders(orders).map((order, index) => ({
    sequence: index + 1,
    orderNumber: getOrderReportReference(order) || '—',
    deviceCount: getOrderDeviceCount(order),
    deviceTypes: getOrderDeviceSummary(order, lang) || '—',
    status: getOrderDisplayStatus(order, lang) || '—',
    received: order.warehouseReceivedAt ? (lang === 'ar' ? 'نعم' : 'Yes') : (lang === 'ar' ? 'لا' : 'No'),
    receivedAt: formatWarehouseReceiptTime(order.warehouseReceivedAt),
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
  const wrapper = createPdfExportRoot({
    direction: lang === 'ar' ? 'rtl' : 'ltr',
    fontFamily: 'Tahoma,Arial,sans-serif',
    minimumHeight: 480,
  });
  wrapper.style.color = '#17251f';
  wrapper.innerHTML = `
    <div style="margin:0 0 6px;font-family:Arial,Tahoma,sans-serif;font-size:23px;font-weight:700;line-height:1.45;letter-spacing:0;word-spacing:normal;text-align:center;">${escapeHtml(reportTitle || (lang === 'ar' ? 'جدول توجيه مهام الفنيين' : 'Technician dispatch schedule'))}</div>
    <div style="margin:0 0 18px;color:#4f5f58;font-size:13px;text-align:center;">${escapeHtml(fileDate)} · ${rows.length} ${escapeHtml(lang === 'ar' ? 'طلب' : 'orders')}</div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr>${(lang === 'ar'
        ? ['م', 'رقم الطلب', 'نوع الخدمة', 'الجوال', 'الخريطة', 'يوم وموعد التركيب', 'الموقع', 'الفني', 'الحالة']
        : ['#', 'Order', 'Service', 'Mobile', 'Map', 'Installation day/date', 'Location', 'Technician', 'Status'])
        .map((header) => `<th style="border:1px solid #d6dfdb;background:#f2f8f4;padding:8px;text-align:start;">${escapeHtml(header)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row) => `<tr>
        <td>${row.sequence}</td><td>${escapeHtml(row.orderNumber)}</td><td>${escapeHtml(row.serviceType)}</td>
        <td>${escapeHtml(row.phone)}</td><td>${row.mapLink === '—' ? '—' : `<a href="${escapeHtml(row.mapLink)}">${escapeHtml(lang === 'ar' ? 'فتح الخريطة' : 'Open map')}</a>`}</td>
        <td>${escapeHtml(`${row.installationDay} · ${row.installationDate}`)}</td><td>${escapeHtml(row.location)}</td><td>${escapeHtml(row.technician)}</td><td>${escapeHtml(row.status)}</td>
      </tr>`).join('')}</tbody>
    </table>
    <style>td{border:1px solid #d6dfdb;padding:8px;vertical-align:top;text-align:start}tr:nth-child(even) td{background:#f6f9f7}</style>`;
  return wrapper;
}

export function buildTechnicianDispatchPrintDocument({ orders, lang = 'ar', fileDate, reportTitle }) {
  const wrapper = buildTechnicianDispatchPdfElement({ orders, lang, fileDate, reportTitle });
  Object.assign(wrapper.style, {
    visibility: 'visible',
    pointerEvents: 'auto',
  });
  return `<!doctype html>
<html lang="${lang === 'ar' ? 'ar' : 'en'}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}">
<head><meta charset="utf-8"><title>${escapeHtml(`technician-dispatch-${fileDate}`)}</title>
<style>
  @page { size: A4 landscape; margin: 7mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #ffffff; color: #17251f; }
  body { font-family: Tahoma, Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  [data-pdf-export="true"] { width:100%!important;max-width:100%!important;min-height:0!important;padding:0!important; }
  table { break-inside: auto; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; break-after: auto; }
</style></head><body>${wrapper.outerHTML}</body></html>`;
}

export async function exportTechnicianDispatchPdf({ orders, lang = 'ar', fileDate, filePrefix = 'technician-dispatch', reportTitle }) {
  const element = buildTechnicianDispatchPdfElement({ orders, lang, fileDate, reportTitle });
  await downloadTextPdf(element, { filename: `${filePrefix}-${fileDate}.pdf`, orientation: 'landscape' });
}
