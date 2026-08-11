import {
  getOrderDeviceCount,
  getOrderDisplayStatus,
  getOrderPrimaryReference,
  getOrderSoId,
  getOrderTaskDate,
} from './internalOrders';

const shareLabels = {
  ar: {
    title: 'ملخص الطلب',
    reference: 'رقم الطلب',
    soId: 'SO ID',
    status: 'الحالة',
    taskDate: 'تاريخ المهمة',
    appointment: 'الموعد',
    location: 'الموقع',
    devices: 'عدد الأجهزة',
    technician: 'الفني',
  },
  en: {
    title: 'Order summary',
    reference: 'Order reference',
    soId: 'SO ID',
    status: 'Status',
    taskDate: 'Task date',
    appointment: 'Appointment',
    location: 'Location',
    devices: 'Devices',
    technician: 'Technician',
  },
};

const cleanShareValue = (value) => String(value || '').replace(/[\r\n]+/g, ' ').trim();

export function buildOrderShareText(order = {}, lang = 'ar') {
  const labels = shareLabels[lang] || shareLabels.ar;
  const reference = cleanShareValue(getOrderPrimaryReference(order)) || '—';
  const soId = cleanShareValue(getOrderSoId(order)) || '—';
  const appointment = [order.scheduledDate || order.preferredDate, order.scheduledTime || order.preferredTime]
    .map(cleanShareValue)
    .filter(Boolean)
    .join(' - ');
  const location = [order.district, order.city].map(cleanShareValue).filter(Boolean).join(' - ');
  const rows = [
    labels.title,
    `${labels.reference}: ${reference}`,
    `${labels.soId}: ${soId}`,
    `${labels.status}: ${cleanShareValue(getOrderDisplayStatus(order, lang)) || '—'}`,
    `${labels.taskDate}: ${cleanShareValue(getOrderTaskDate(order)) || '—'}`,
    `${labels.appointment}: ${appointment || '—'}`,
    `${labels.location}: ${location || '—'}`,
    `${labels.devices}: ${getOrderDeviceCount(order)}`,
  ];

  if (order.technicianName) {
    rows.push(`${labels.technician}: ${cleanShareValue(order.technicianName)}`);
  }

  return rows.join('\n');
}

export function buildOrderWhatsAppShareUrl(order = {}, lang = 'ar') {
  const text = buildOrderShareText(order, lang);
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export async function shareOrderSummary(order, { lang = 'ar', windowRef } = {}) {
  const browserWindow = windowRef || (typeof window !== 'undefined' ? window : null);
  if (typeof browserWindow?.open === 'function') {
    browserWindow.open(buildOrderWhatsAppShareUrl(order, lang), '_blank', 'noopener,noreferrer');
    return 'whatsapp';
  }
  throw new Error('WhatsApp sharing is unavailable');
}
