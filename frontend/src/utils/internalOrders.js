import { downloadTextPdf } from './downloadTextPdf';
import { normalizeSaudiPhoneNumber } from '../services/api';
import { createPdfExportRoot } from './pdfExportDom';

const OPERATIONAL_DATE_STORAGE_KEY = 'tarkeeb-pro-operational-date';
const reportStatusSequence = ['pending', 'scheduled', 'in_transit', 'return_request', 'completed', 'canceled'];

export const CLOSED_ORDER_STATUSES = Object.freeze(['completed', 'canceled']);
export const TERMINAL_ORDER_STATUSES = Object.freeze([...CLOSED_ORDER_STATUSES, 'returned', 'refunded']);

const ORDER_STATUS_ALIASES = Object.freeze({ cancelled: 'canceled' });

export const normalizeOrderStatus = (status) => {
  const normalized = String(status || '').trim().toLowerCase();
  return ORDER_STATUS_ALIASES[normalized] || normalized;
};

export const isOrderCanceledStatus = (status) => normalizeOrderStatus(status) === 'canceled';
export const isOrderClosedStatus = (status) => CLOSED_ORDER_STATUSES.includes(normalizeOrderStatus(status));
export const isOrderTerminalStatus = (status) => TERMINAL_ORDER_STATUSES.includes(normalizeOrderStatus(status));

const acTypeLabels = {
  split: { ar: 'سبليت', en: 'Split' },
  window: { ar: 'شباك', en: 'Window' },
  duct: { ar: 'دكت', en: 'Duct' },
  cassette: { ar: 'كاسيت', en: 'Cassette' },
  concealed: { ar: 'مخفي', en: 'Concealed' },
  package: { ar: 'دولابي / باكيج', en: 'Package' },
  other: { ar: 'أخرى', en: 'Other' },
};
export const AC_TYPES = Object.freeze(Object.keys(acTypeLabels));

const inferAcTypeFromDeviceName = (value) => {
  const text = String(value || '').trim().toLowerCase();
  if (text.includes('window') || text.includes('شباك')) {
    return 'window';
  }
  if (text.includes('cassette') || text.includes('كاسيت')) {
    return 'cassette';
  }
  if (text.includes('duct') || text.includes('دكت')) {
    return 'duct';
  }
  if (text.includes('concealed') || text.includes('مخفي')) {
    return 'concealed';
  }
  return 'split';
};

const extractImportReferenceValue = (order, label) => {
  const directValue = String(order?.[label] || order?.[`${label}Id`] || order?.importMeta?.[label] || '').trim();
  if (directValue) {
    return directValue;
  }

  const text = String(order?.notes || '').trim();
  const escapedLabel = String(label || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = text.match(new RegExp(`(?:^|\\n)${escapedLabel}\\s*:\\s*(.+?)(?:\\n|$)`, 'i'));
  return String(match?.[1] || '').trim();
};

const buildAcDetailsFromDeviceText = (devicesText, fallbackCount = 1) => {
  const lines = String(devicesText || '')
    .split(/\r?\n|(?:\s*\|\s*)/)
    .map((line) =>
      String(line || '')
        .trim()
        .replace(/^\*\s*/, '')
        .replace(/\s*\(\s*with installation\s*\)\s*$/i, '')
        .trim()
    )
    .filter(Boolean);
  const items = [];

  lines.forEach((line, index) => {
    const quantityMatch = line.match(/^(\d+)\s*[xX]\s*(.+)$/);
    const quantity = quantityMatch ? Math.max(1, Number(quantityMatch[1]) || 1) : 1;
    const deviceName = String(quantityMatch ? quantityMatch[2] : line).trim();
    const type = inferAcTypeFromDeviceName(deviceName);
    items.push({
      id: `derived-${type}-${index}`,
      type,
      name: deviceName,
      quantity,
    });
  });

  if (!items.length) {
    const text = String(devicesText || '').trim();
    if (text) {
      const type = inferAcTypeFromDeviceName(text);
      items.push({
        id: `derived-${type}-0`,
        type,
        name: text,
        quantity: Math.max(1, Number(fallbackCount) || 1),
      });
    } else if (Number(fallbackCount) > 0) {
      items.push({
        id: 'derived-split-0',
        type: 'split',
        name: '',
        quantity: Math.max(1, Number(fallbackCount) || 1),
      });
    }
  }

  return items;
};

const resolveAcDetailType = (item = {}) => {
  const sourceText = [item?.name, item?.description, item?.type]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' ');
  return inferAcTypeFromDeviceName(sourceText);
};

const reconcileAcDetailType = (item, serviceText = '') => {
  const itemType = resolveAcDetailType(item);
  const serviceType = inferAcTypeFromDeviceName(serviceText);
  if (!serviceText) {
    return itemType;
  }
  if (serviceType !== 'split' && itemType === 'split') {
    return serviceType;
  }
  return itemType;
};

export const resolveOrderAcDetails = (order = {}) => {
  const serviceText =
    extractImportReferenceValue(order, 'Devices') ||
    String(order?.serviceSummary || order?.workType || order?.work_type || '').trim();

  const direct = (Array.isArray(order?.acDetails) ? order.acDetails : [])
    .map((item, index) => {
      const sourceText = [item?.name, item?.description, item?.type]
        .map((value) => String(value || '').trim())
        .filter(Boolean)
        .join(' ');
      if (!sourceText && !serviceText) {
        return null;
      }
      const type = reconcileAcDetailType(item, serviceText);
      return {
        id: String(item?.id || `ac-${index}-${type}`),
        type,
        name: String(item?.name || item?.description || '').trim(),
        description: String(item?.description || item?.name || '').trim(),
        quantity: Math.max(1, Number(item?.quantity) || 1),
      };
    })
    .filter(Boolean);

  if (direct.length) {
    return direct;
  }

  return buildAcDetailsFromDeviceText(serviceText, Number(order?.acCount || order?.ac_count) || 1);
};

const priorityLabels = {
  normal: { ar: 'عادية', en: 'Normal' },
  high: { ar: 'عالية', en: 'High' },
  urgent: { ar: 'عاجلة', en: 'Urgent' },
};

const deliveryTypeLabels = {
  none: { ar: 'بدون توصيل', en: 'No delivery' },
  standard: { ar: 'توصيل عادي', en: 'Standard delivery' },
  express_24h: { ar: 'توصيل سريع خلال 24 ساعة', en: 'Fast delivery within 24 hours' },
};

const serviceTypeLabels = {
  installation: { ar: 'تركيب', en: 'Installation' },
  delivery: { ar: 'توصيل', en: 'Delivery' },
  pickup: { ar: 'استلام', en: 'Pickup' },
  unknown: { ar: 'غير محدد', en: 'Unknown' },
};

const customerActionLabels = {
  none: { ar: 'لا يوجد', en: 'None' },
  reschedule_requested: { ar: 'طلب إعادة جدولة', en: 'Reschedule requested' },
  cancel_requested: { ar: 'طلب إلغاء', en: 'Cancellation requested' },
  defer_requested: { ar: 'العميل طلب التأجيل', en: 'Customer asked to defer' },
};

const deliveryTaskStatuses = new Set([
  'ready to pickup',
  'pick up requested',
  'shipped',
  'delivered',
  'return request',
]);

export const statusLabels = {
  pending: { ar: 'طلب جديد', en: 'New request' },
  scheduled: { ar: 'تمت الجدولة', en: 'Scheduled' },
  in_transit: { ar: 'في الطريق', en: 'In transit' },
  suspended: { ar: 'معلق', en: 'Suspended' },
  delayed: { ar: 'متأخر', en: 'Delayed' },
  return_request: { ar: 'طلب استرجاع', en: 'Return request' },
  completed: { ar: 'مكتمل', en: 'Completed' },
  canceled: { ar: 'ملغي', en: 'Canceled' },
};

export const boardColumns = ['pending', 'scheduled', 'in_transit'];

export const todayString = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const parseOperationalDate = (value) => {
  const normalized = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : '';
};

export const getOperationalDate = () => {
  const localToday = todayString();
  if (typeof window === 'undefined') {
    return localToday;
  }

  try {
    const storedDate = parseOperationalDate(window.localStorage.getItem(OPERATIONAL_DATE_STORAGE_KEY));
    if (!storedDate || storedDate < localToday) {
      window.localStorage.setItem(OPERATIONAL_DATE_STORAGE_KEY, localToday);
      return localToday;
    }
    return storedDate;
  } catch {
    return localToday;
  }
};

export const setOperationalDate = (value) => {
  const normalized = parseOperationalDate(value) || todayString();
  if (typeof window === 'undefined') {
    return normalized;
  }

  try {
    window.localStorage.setItem(OPERATIONAL_DATE_STORAGE_KEY, normalized);
  } catch {
    return normalized;
  }

  window.dispatchEvent(new CustomEvent('operations-date-updated', { detail: { date: normalized } }));
  return normalized;
};

export const nextDateString = (dateValue) => {
  const baseDate = new Date(`${parseOperationalDate(dateValue) || todayString()}T12:00:00`);
  if (Number.isNaN(baseDate.getTime())) {
    return todayString();
  }
  baseDate.setDate(baseDate.getDate() + 1);
  return baseDate.toISOString().slice(0, 10);
};

const normalizeDateOnly = (value) => {
  const text = String(value || '').trim();
  if (!text) {
    return '';
  }

  const iso = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${String(iso[2]).padStart(2, '0')}-${String(iso[3]).padStart(2, '0')}`;
  }

  const dmy = text.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${String(dmy[2]).padStart(2, '0')}-${String(dmy[1]).padStart(2, '0')}`;
  }

  return '';
};

const extractExcelStatusFromNotes = (notes) => {
  const text = String(notes || '');
  const zamilMatch = text.match(/(?:^|\n)Zamil status:\s*(.+?)(?:\n|$)/i);
  if (zamilMatch?.[1]) {
    return String(zamilMatch[1]).trim();
  }
  const excelMatch = text.match(/(?:^|\n)Excel status:\s*(.+?)(?:\n|$)/i);
  return String(excelMatch?.[1] || '').trim();
};

const extractOrderImportReference = (order = {}, label) => {
  const directValue = String(order?.[label] || order?.[`${label}Id`] || order?.importMeta?.[label] || '').trim();
  if (directValue) {
    return directValue;
  }

  const text = String(order?.notes || '').trim();
  const escapedLabel = String(label || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = text.match(new RegExp(`(?:^|\\n)${escapedLabel}\\s*:\\s*(.+?)(?:\\n|$)`, 'i'));
  return String(match?.[1] || '').trim();
};

export const getOrderStructuredField = (order = {}, label = '') =>
  String(order?.[label] || order?.[`${label}Id`] || extractOrderImportReference(order, label) || '').trim();

export const getOrderExternalStatus = (order = {}) =>
  String(
    extractExcelStatusFromNotes(order?.notes)
    || order?.zamilStatus
    || order?.externalStatus
    || order?.excelStatus
    || order?.importMeta?.excelStatus
    || ''
  ).trim();

export const isWarehouseReviewStatus = (value) => {
  const normalized = String(value || '').trim().toLowerCase();
  return normalized.includes('check shipment') || normalized.includes('shipment check') || normalized.includes('warehouse');
};

export const getOrderReturnPhase = (order = {}) => String(order?.returnPhase || '').trim();

export const getOrderReturnStartedAt = (order = {}) => String(order?.returnStartedAt || '').trim();

export const getOrderReturnDeadline = (order = {}) => String(order?.returnDeadline || '').trim();

const normalizeReturnStatusText = (value = '') =>
  String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');

export const isReturnOpenStatusText = (value = '') => {
  const status = normalizeReturnStatusText(value);
  if (!status) return false;
  if (['return completed', 'returned', 'refunded'].includes(status)) return false;
  if (['return', 'return request', 'return requested', 'return in progress'].includes(status)) return true;
  if (status.includes('return completed')) return false;
  if (status.includes('return')) return true;
  if (status.includes('ارجاع') || status.includes('إرجاع') || status.includes('استرجاع') || status.includes('مرتجع')) {
    if (status.includes('مكتمل') || status.includes('منجز')) return false;
    return true;
  }
  return false;
};

export const isOrderOpenReturn = (order = {}) => {
  const status = String(order?.status || '').trim().toLowerCase();
  if (['canceled', 'cancelled', 'completed', 'returned', 'refunded'].includes(status)) return false;
  if (status === 'return_request') return true;
  if (getOrderReturnPhase(order) === 'open') return true;
  if (isReturnOpenStatusText(getOrderExternalStatus(order))) return true;
  return isReturnOpenStatusText(order?.status);
};

export const getOrderStatusBadgeKey = (order = {}) => {
  if (isOrderOpenReturn(order)) return 'return_request';
  return String(order?.status || 'pending').trim() || 'pending';
};

export const getOrderReturnDaysRemaining = (order = {}, today = new Date()) => {
  if (!isOrderOpenReturn(order)) return null;
  const deadline = normalizeDateOnly(getOrderReturnDeadline(order));
  const reference = today instanceof Date
    ? (Number.isFinite(today.getTime()) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(today) : '')
    : normalizeDateOnly(today);
  if (!deadline || !reference) return null;
  return Math.round((Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${reference}T00:00:00Z`)) / 86400000);
};

export const formatOrderReturnSlaLabel = (order = {}, lang = 'ar', today = new Date()) => {
  if (!isOrderOpenReturn(order)) return '';
  const days = getOrderReturnDaysRemaining(order, today);
  if (days == null) return lang === 'ar' ? 'بدون تاريخ بدء' : 'No start date';
  if (days < 0) return lang === 'ar' ? `متأخر ${Math.abs(days)} يوم` : `Overdue by ${Math.abs(days)}d`;
  if (days === 0) return lang === 'ar' ? 'ينتهي اليوم' : 'Due today';
  return lang === 'ar' ? `متبقي ${days} يوم` : `${days}d left`;
};

export const getOrderSoId = (order = {}) =>
  String(order?.soId || extractOrderImportReference(order, 'soId') || extractOrderImportReference(order, 'SO ID') || order?.requestNumber || '')
    .trim();

export const getOrderWoId = (order = {}) =>
  String(order?.woId || extractOrderImportReference(order, 'woId') || extractOrderImportReference(order, 'WO ID') || '').trim();

// Reports use the customer-facing SO identity. WO remains searchable and
// available to provider integrations, but it must not become the visible
// order number in operational exports.
export const getOrderReportReference = (order = {}) =>
  getOrderSoId(order) || String(order?.requestNumber || order?.id || '').trim();

export const getOrderEmail = (order = {}) => String(order?.email || extractOrderImportReference(order, 'Email') || '').trim();
export const getOrderDeliveryDate = (order = {}) =>
  normalizeDateOnly(order?.deliveryDate || extractOrderImportReference(order, 'Delivery date') || '');
export const getOrderPickupDate = (order = {}) =>
  normalizeDateOnly(order?.pickupDate || extractOrderImportReference(order, 'Pickup date') || '');
const getInternalOrderAppointment = (order = {}) =>
  String(order.closurePolicy || order.closure_policy || '').trim() === 'internal_direct'
    ? normalizeDateOnly(order.scheduledDate || order.scheduled_date) || normalizeDateOnly(order.preferredDate || order.preferred_date)
    : '';
export const getOrderInstallationDate = (order = {}) =>
  getInternalOrderAppointment(order) || normalizeDateOnly(order?.installationDate || extractOrderImportReference(order, 'Installation date') || '');
export const getOrderTaskDateBasis = (order = {}) =>
  String(order?.taskDateBasis || order?.task_date_basis || order?.importMeta?.taskDateBasis || extractOrderImportReference(order, 'Task date basis') || '')
    .trim()
    .toLowerCase();
export const getOrderWithinSLA = (order = {}) =>
  String(order?.withinSLA || extractOrderImportReference(order, 'Completed within SLA') || '').trim();
export const getOrderExceedSLA = (order = {}) =>
  String(order?.exceedSLA || extractOrderImportReference(order, 'Completed Exceed SLA') || '').trim();
export const getOrderCourier = (order = {}) => String(order?.courier || extractOrderImportReference(order, 'Courier') || '').trim();
export const getOrderCourierNum = (order = {}) =>
  String(order?.courierNum || extractOrderImportReference(order, 'Courier number') || '').trim();
export const getOrderChatLog = (order = {}) =>
  String(order?.chatLog || extractOrderImportReference(order, 'Chat Log') || extractOrderImportReference(order, 'Chat message') || '').trim();
export const getOrderTechId = (order = {}) => String(order?.techId || extractOrderImportReference(order, 'Tech ID') || '').trim();
export const getOrderAreaCode = (order = {}) =>
  String(order?.areaCode || extractOrderImportReference(order, 'Area Code') || '').trim();
export const getOrderTechCode = (order = {}) =>
  String(order?.techCode || extractOrderImportReference(order, 'Tech Code') || '').trim();
export const getOrderAreaName = (order = {}) =>
  String(order?.areaName || extractOrderImportReference(order, 'Area Name') || '').trim();
export const getOrderTechShortName = (order = {}) =>
  String(order?.techShortName || extractOrderImportReference(order, 'Tech Short Name') || '').trim();

export const formatOrderSourceLabel = (orderOrSource = {}, lang = 'ar') => {
  const rawSource =
    typeof orderOrSource === 'string'
      ? orderOrSource
      : orderOrSource?.sourceChannel || orderOrSource?.source || orderOrSource?.importSource || orderOrSource?.import_source || '';
  const source = String(rawSource || '').trim();
  const normalized = source.toLowerCase();

  // Hard-coded: the customer_paid row of the order source catalog is inactive.
  if (orderOrSource?.orderSourceCode === 'customer_paid' || normalized === 'customer_paid') {
    return lang === 'ar' ? 'تركيب مدفوع' : 'Paid installation';
  }
  if (!source) {
    return lang === 'ar' ? 'غير محدد' : 'Unspecified';
  }
  if (normalized === 'zamil' || source === 'الزامل' || normalized.includes('zamil')) {
    return lang === 'ar' ? 'الزامل' : 'Zamil';
  }
  if (normalized === 'customer_service' || normalized === 'manual' || normalized.includes('manual')) {
    return lang === 'ar' ? 'يدوي - خدمة العملاء' : 'Manual - customer service';
  }
  if (normalized === 'complaint' || normalized.includes('complaint')) {
    return lang === 'ar' ? 'شكوى عميل' : 'Customer complaint';
  }
  if (normalized.startsWith('other_company:')) {
    const companyName = source.slice(source.indexOf(':') + 1).trim();
    return companyName
      ? lang === 'ar' ? `شركة أخرى: ${companyName}` : `Other company: ${companyName}`
      : lang === 'ar' ? 'شركة أخرى' : 'Other company';
  }
  if (normalized === 'other_company') {
    return lang === 'ar' ? 'شركة أخرى' : 'Other company';
  }
  if (normalized.includes('excel')) {
    return lang === 'ar' ? 'ملف إكسل' : 'Excel import';
  }
  if (normalized.includes('provider_sync')) {
    return lang === 'ar' ? 'مزامنة مزود خارجي' : 'Provider sync';
  }
  return source;
};

export const isDeliveryOnlyTaskOrder = (order = {}) => {
  const installationDate = getOrderInstallationDate(order);
  const deliveryDate = getOrderDeliveryDate(order);
  const pickupDate = getOrderPickupDate(order);
  const externalStatus = getOrderExternalStatus(order).toLowerCase();
  const taskDateBasis = getOrderTaskDateBasis(order);
  return !installationDate && Boolean(deliveryDate || pickupDate || ['delivery', 'pickup'].includes(taskDateBasis) || deliveryTaskStatuses.has(externalStatus));
};

export const isDeliveryTaskOrder = (order = {}) =>
  ['delivery', 'pickup'].includes(getOrderServiceType(order));

const inferServiceTypeFromText = (value = '') => {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) return '';
  if (/installation|install|\bfit(?:ting)?\b|تركيب/.test(normalized)) return 'installation';
  if (/pickup|pick\s*up|استلام/.test(normalized)) return 'pickup';
  if (/delivery|deliver|توصيل|تسليم/.test(normalized)) return 'delivery';
  return '';
};

export const getOrderServiceType = (order = {}) => {
  const taskDateBasis = getOrderTaskDateBasis(order);
  const installationDate = getOrderInstallationDate(order);

  // Installation evidence remains authoritative even when a later provider status says delivered.
  if (installationDate || taskDateBasis === 'installation') return 'installation';
  if (taskDateBasis === 'pickup') return 'pickup';
  if (taskDateBasis === 'delivery') return 'delivery';

  const storedType = [order?.workType, order?.work_type, order?.serviceCategory, order?.service_category]
    .map(inferServiceTypeFromText)
    .find(Boolean);
  if (storedType) return storedType;

  if (getOrderPickupDate(order)) return 'pickup';
  if (getOrderDeliveryDate(order) || String(order?.deliveryType || 'none').trim().toLowerCase() !== 'none') return 'delivery';

  const externalStatus = getOrderExternalStatus(order).toLowerCase();
  if (['ready to pickup', 'pickuprequested', 'pick up requested'].includes(externalStatus)) return 'pickup';
  if (['shipped', 'delivered'].includes(externalStatus)) return 'delivery';

  // Older records can carry the type in serviceSummary. Accept only a type-like value,
  // never a device description.
  const legacySummary = String(order?.serviceSummary || '').trim();
  if (/^(installation|install|تركيب|delivery|توصيل|تسليم|pickup|pick\s*up|استلام)$/i.test(legacySummary)) {
    return inferServiceTypeFromText(legacySummary) || 'unknown';
  }

  return 'unknown';
};

export const getOrderServiceTypeLabel = (order = {}, lang = 'ar') =>
  serviceTypeLabels[getOrderServiceType(order)]?.[lang] || serviceTypeLabels.unknown[lang] || serviceTypeLabels.unknown.en;

export const getOrderServiceLabel = (order = {}, lang = 'ar') => {
  const serviceType = getOrderServiceType(order);
  if (serviceType !== 'unknown') return getOrderServiceTypeLabel(order, lang);
  return String(order?.workType || order?.work_type || order?.serviceSummary || '').trim() || serviceTypeLabels.unknown[lang];
};

export const getOrderTaskDate = (order = {}) => {
  const internalDate = getInternalOrderAppointment(order);
  if (internalDate) return internalDate;
  const taskDate = normalizeDateOnly(order?.taskDate || order?.task_date);
  if (taskDate) {
    return taskDate;
  }

  const installationDate = getOrderInstallationDate(order);
  if (installationDate) {
    return installationDate;
  }

  const scheduledDate = normalizeDateOnly(order?.scheduledDate);
  if (scheduledDate) {
    return scheduledDate;
  }

  const preferredDate = normalizeDateOnly(order?.preferredDate);
  const deliveryDate = getOrderDeliveryDate(order);
  const pickupDate = getOrderPickupDate(order);
  const createdDate = normalizeDateOnly(order?.createdAt);
  return preferredDate || deliveryDate || pickupDate || createdDate || '';
};

export const orderMatchesDailyTaskDate = (order = {}, targetDate = '') => {
  const normalizedTargetDate = normalizeDateOnly(targetDate);
  if (!normalizedTargetDate) {
    return false;
  }

  return getOrderTaskDate(order) === normalizedTargetDate;
};

export const getOrderPrimaryReference = (order = {}) =>
  getOrderWoId(order) || getOrderSoId(order) || String(order?.requestNumber || order?.id || '').trim();

const normalizeAddressPart = (value) => String(value || '').trim();

const ADDRESS_REGION_KEYS = new Set([
  'القصيم',
  'qassim',
  'المنطقةالشرقية',
  'الشرقية',
  'easternprovince',
  'eastern',
  'الغربية',
  'الشمالية',
  'الجنوبية',
]);

const ADDRESS_CITY_ALIASES = {
  dammam: 'الدمام',
  damam: 'الدمام',
  الدمام: 'الدمام',
  riyadh: 'الرياض',
  arriyadh: 'الرياض',
  الرياض: 'الرياض',
  jeddah: 'جدة',
  jiddah: 'جدة',
  جدة: 'جدة',
  medina: 'المدينة المنورة',
  madinah: 'المدينة المنورة',
  almadinah: 'المدينة المنورة',
  المدينةالمنورة: 'المدينة المنورة',
  المدينة: 'المدينة المنورة',
  buraydah: 'بريدة',
  buraidah: 'بريدة',
  بريدة: 'بريدة',
  qassim: 'القصيم',
  القصيم: 'القصيم',
  alhassa: 'الاحساء',
  alahsa: 'الاحساء',
  الاحساء: 'الاحساء',
  الأحساء: 'الاحساء',
  khobar: 'الخبر',
  alkhobar: 'الخبر',
  الخبر: 'الخبر',
  jubail: 'الجبيل',
  الجبيل: 'الجبيل',
  yanbu: 'ينبع',
  ينبع: 'ينبع',
  unaezah: 'عنيزة',
  unaizah: 'عنيزة',
  عنيزة: 'عنيزة',
  taif: 'الطائف',
  الطائف: 'الطائف',
  abha: 'أبها',
  أبها: 'أبها',
  tabuk: 'تبوك',
  تبوك: 'تبوك',
  khamismushait: 'خميس مشيط',
  khafji: 'الخفجي',
  الخفجي: 'الخفجي',
};

const normalizeAddressKey = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFKC')
    .replace(/al[-\s]+/g, 'al')
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, '');

const canonicalAddressCity = (value) => {
  const text = normalizeAddressPart(value);
  if (!text) return '';
  return ADDRESS_CITY_ALIASES[normalizeAddressKey(text)] || text;
};

const isAddressPostal = (token) => /^\d{5}$/.test(String(token || '').trim()) || String(token || '').trim() === '0';
const isAddressBuildingCode = (token) => /^[A-Za-z]{2,}[A-Za-z0-9]*\d+$/.test(String(token || '').trim());
const isAddressRegion = (token) => ADDRESS_REGION_KEYS.has(normalizeAddressKey(token));
const isShortNationalAddress = (token) => /^[A-Za-z]{4}\d{4}$/.test(String(token || '').trim().toUpperCase());

const stripOrderReferenceFromAddress = (address) => {
  const text = normalizeAddressPart(address);
  const dashIndex = text.indexOf(' - ');
  return /^SO#/i.test(text) && dashIndex >= 0 ? text.slice(dashIndex + 3).trim() : text;
};

const tokenizeSmartAddress = (address) =>
  stripOrderReferenceFromAddress(address)
    .split(',')
    .map(normalizeAddressPart)
    .filter(Boolean);

const stripTrailingAddressMeta = (tokens = []) => {
  const working = [...tokens];
  while (working.length && (isAddressPostal(working[working.length - 1]) || isAddressBuildingCode(working[working.length - 1]))) {
    working.pop();
  }
  return working;
};

const formatAddressDistrict = (value) => {
  const text = normalizeAddressPart(value);
  if (!text || /^\d+$/.test(text)) return '';
  if (text.startsWith('حي ')) return text;
  if (text.startsWith('حي')) return `حي ${text.slice(2).trim()}`;
  if (/district/i.test(text)) return text;
  return `حي ${text}`;
};

const isInvalidAddressDistrict = (district, city) => {
  const text = normalizeAddressPart(district);
  if (!text || text === '0' || isAddressPostal(text)) return true;
  if (/^\d+$/.test(text) && text.length <= 4) return true;
  if (isAddressRegion(text)) return true;
  return normalizeAddressKey(text) === normalizeAddressKey(city);
};

const pickDistrictBeforeCity = (tokens, cityIndex, city) => {
  for (let index = cityIndex - 1; index >= 0; index -= 1) {
    if (!isInvalidAddressDistrict(tokens[index], city)) return tokens[index];
  }
  return '';
};

const streetFromSmartAddressTokens = (tokens, city, district) => {
  const remaining = [...tokens];
  [city, String(district || '').replace(/^حي\s+/i, '').trim()].filter(Boolean).forEach((token) => {
    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      if (normalizeAddressKey(remaining[index]) === normalizeAddressKey(token)) {
        remaining.splice(index, 1);
        break;
      }
    }
  });
  return remaining.filter((token) => !isAddressRegion(token) && !isAddressPostal(token) && !isAddressBuildingCode(token)).join('، ');
};

const extractShortNationalAddress = (tokens = []) => {
  const shortAddress = [...tokens].reverse().find((token) => isShortNationalAddress(token));
  if (shortAddress) return String(shortAddress).toUpperCase();
  const buildingCode = [...tokens].reverse().find((token) => isAddressBuildingCode(token));
  return buildingCode ? String(buildingCode).toUpperCase() : '';
};

const parseSmartAddressParts = (address, columnCity = '', columnDistrict = '') => {
  const tokens = stripTrailingAddressMeta(tokenizeSmartAddress(address));
  if (!tokens.length) {
    return {
      city: canonicalAddressCity(columnCity),
      district: formatAddressDistrict(columnDistrict),
      street: stripOrderReferenceFromAddress(address),
    };
  }

  let city = '';
  let district = formatAddressDistrict(columnDistrict);
  let parsedDistrict = '';

  if (columnCity) {
    const columnKey = normalizeAddressKey(canonicalAddressCity(columnCity));
    const cityIndex = tokens.findIndex((token) => normalizeAddressKey(canonicalAddressCity(token)) === columnKey);
    if (cityIndex >= 0) {
      city = canonicalAddressCity(columnCity);
      if (!district) parsedDistrict = formatAddressDistrict(pickDistrictBeforeCity(tokens, cityIndex, city));
    }
  }

  if (!city) {
    if (tokens.length === 1) {
      const only = tokens[0];
      if (only.startsWith('حي') || /district/i.test(only)) parsedDistrict = formatAddressDistrict(only);
      else city = canonicalAddressCity(only);
    } else if (tokens.length >= 2) {
      if (tokens.length >= 3 && isAddressRegion(tokens[tokens.length - 1]) && !isAddressRegion(tokens[tokens.length - 2])) {
        city = canonicalAddressCity(tokens[tokens.length - 2]);
        parsedDistrict = formatAddressDistrict(tokens[tokens.length - 3]);
      } else {
        city = canonicalAddressCity(tokens[tokens.length - 1]);
        parsedDistrict = formatAddressDistrict(tokens[tokens.length - 2]);
        if (isInvalidAddressDistrict(tokens[tokens.length - 2], city)) {
          parsedDistrict = formatAddressDistrict(pickDistrictBeforeCity(tokens, tokens.length - 1, city));
        }
      }
    }
  }

  if (columnCity) city = canonicalAddressCity(columnCity);
  if (columnDistrict) district = formatAddressDistrict(columnDistrict);
  else if (!district) district = parsedDistrict;
  if (city && district && normalizeAddressKey(city) === normalizeAddressKey(district)) district = '';

  return {
    city,
    district,
    street: streetFromSmartAddressTokens(tokens, city, district),
  };
};

const cleanSmartMapsQuery = (address, city = '') => {
  const parsed = parseSmartAddressParts(address, city);
  const seen = new Set();
  const parts = [parsed.street, parsed.city].filter((part) => {
    const key = normalizeAddressKey(part);
    if (!part || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (parts.length) return parts.join(', ');
  const fallback = [String(parsed.district || '').replace(/^حي\s+/i, '').trim(), parsed.city].filter(Boolean);
  return fallback.length ? Array.from(new Set(fallback)).join(', ') : stripOrderReferenceFromAddress(address);
};

export const getOrderSmartAddress = (order = {}) => {
  const rawAddress = normalizeAddressPart(order?.addressText || order?.address || '');
  const parts = tokenizeSmartAddress(rawAddress);
  const postalCode = parts.find((part) => isAddressPostal(part)) || '';
  const descriptiveCode = extractShortNationalAddress(parts);
  const parsed = parseSmartAddressParts(rawAddress, order?.city, order?.district);

  return {
    rawAddress,
    mainAddress: [parsed.district, parsed.city].filter(Boolean).join('، ') || stripOrderReferenceFromAddress(rawAddress) || '—',
    details: parsed.street,
    postalCode,
    descriptiveCode,
    mapsQuery: descriptiveCode || cleanSmartMapsQuery(rawAddress, order?.city),
  };
};

const buildGoogleMapsSearchUrl = (query) => {
  const normalized = String(query || '').trim();
  return normalized ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(normalized)}` : '';
};

export const getOrderMapsLink = (order = {}) => {
  const smartAddress = getOrderSmartAddress(order);
  return buildGoogleMapsSearchUrl(smartAddress.mapsQuery || smartAddress.rawAddress) || String(order?.mapLink || '').trim();
};

export const getOrderReferenceText = (order = {}, lang = 'ar') => {
  const soId = getOrderSoId(order);
  const woId = getOrderWoId(order);
  const soLabel = lang === 'ar' ? 'SO ID' : 'SO ID';
  const woLabel = lang === 'ar' ? 'WO ID' : 'WO ID';

  const parts = [
    woId ? `${woLabel}: ${woId}` : '',
    soId ? `${soLabel}: ${soId}` : '',
  ].filter(Boolean);

  return parts.join(' • ') || String(order?.requestNumber || order?.id || '—').trim() || '—';
};

export const orderMatchesSearchQuery = (order = {}, query = '') => {
  const normalizedQuery = String(query || '').trim().toLowerCase();
  if (!normalizedQuery) {
    return true;
  }

  const haystack = [
    order?.id,
    order?.requestNumber,
    getOrderSoId(order),
    getOrderWoId(order),
    order?.customerName,
    order?.phone,
    normalizeSaudiPhoneNumber(order?.phone),
    order?.secondaryPhone,
    normalizeSaudiPhoneNumber(order?.secondaryPhone),
    order?.whatsappPhone,
    normalizeSaudiPhoneNumber(order?.whatsappPhone),
    order?.status,
    order?.externalStatus,
    getOrderEmail(order),
    getOrderCourier(order),
    getOrderCourierNum(order),
    getOrderTechId(order),
    getOrderAreaCode(order),
    getOrderTechCode(order),
    getOrderAreaName(order),
    getOrderTechShortName(order),
    getOrderChatLog(order),
    order?.city,
    order?.district,
    order?.region,
    order?.internalAreaLabel,
    order?.internalAreaArLabel,
    order?.address,
    order?.addressText,
    order?.technicianName,
    order?.workType,
    order?.serviceSummary,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return haystack.includes(normalizedQuery);
};

export const getOrderDisplayStatus = (order = {}, lang = 'ar') => {
  if (isOrderOpenReturn(order)) {
    return statusLabels.return_request[lang];
  }
  const externalStatus = getOrderExternalStatus(order);
  if (isWarehouseReviewStatus(externalStatus)) {
    return lang === 'ar' ? 'مراجعة المستودع' : 'Warehouse review';
  }
  if (externalStatus) {
    return externalStatus;
  }
  return statusLabels[order.status]?.[lang] || String(order.status || '').trim() || (lang === 'ar' ? 'غير محدد' : 'Unknown');
};

export const getOrderDisplayStatusKey = (order = {}, lang = 'ar') => {
  const displayStatus = getOrderDisplayStatus(order, lang);
  const internalStatus = String(order?.status || '').trim();
  if (!displayStatus) {
    return internalStatus || 'unknown';
  }
  if (!getOrderExternalStatus(order) && internalStatus) {
    return internalStatus;
  }
  return displayStatus
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '') || 'unknown';
};

const getDisplayStatusSortRank = (statusKey = '') => {
  const normalized = String(statusKey || '').trim().toLowerCase();
  const directIndex = reportStatusSequence.indexOf(normalized);
  if (directIndex !== -1) {
    return directIndex;
  }
  if (normalized === 'unknown') {
    return reportStatusSequence.length + 1;
  }
  return reportStatusSequence.length;
};

export const orderMatchesDisplayStatus = (order = {}, statusKey = '', lang = 'ar') =>
  getOrderDisplayStatusKey(order, lang) === String(statusKey || '').trim();

export const buildDisplayStatusBuckets = (orders = [], lang = 'ar') => {
  const bucketMap = new Map();

  for (const order of Array.isArray(orders) ? orders : []) {
    const key = getOrderDisplayStatusKey(order, lang);
    const label = getOrderDisplayStatus(order, lang);
    const current = bucketMap.get(key) || { key, label, count: 0 };
    current.count += 1;
    bucketMap.set(key, current);
  }

  return Array.from(bucketMap.values()).sort(
    (left, right) =>
      getDisplayStatusSortRank(left.key) - getDisplayStatusSortRank(right.key) ||
      left.label.localeCompare(right.label, 'ar')
  );
};

export const nextStatusFor = (status) => {
  const sequence = ['pending', 'scheduled', 'in_transit', 'completed'];
  const currentIndex = sequence.indexOf(normalizeOrderStatus(status));
  return currentIndex === -1 ? null : sequence[currentIndex + 1] || null;
};

export const getOrderManagerStatusOptions = (order = {}) => {
  const normalizedStatus = normalizeOrderStatus(order?.status);
  const isComplaintCase = Boolean(
    order?.sourceChannel
    || order?.source_channel
    || order?.complaintCategory
    || order?.complaintStatus
    || order?.complaintStage
    || order?.category
    || order?.categoryLabel
    || order?.complaintDetails
  );
  const hasOpenReturn = Boolean(
    order?.returnPhase === 'open'
    || order?.return_phase === 'open'
    || order?.status === 'return_request'
    || order?.customerAction === 'return_requested'
    || order?.hasOpenReturn
    || order?.returnRequested
  );

  if (isOrderClosedStatus(normalizedStatus) || isOrderTerminalStatus(normalizedStatus)) {
    return [];
  }

  if (normalizedStatus === 'pending') {
    const actions = [
      { status: 'scheduled', labelKey: 'quickStatusScheduled' },
    ];
    if (hasOpenReturn) {
      actions.push({ status: 'return_request', labelKey: 'returnRequestStatus' });
    }
    if (isComplaintCase) {
      actions.push({ status: 'canceled', labelKey: 'cancelledStatus' });
    } else {
      actions.push({ status: 'canceled', labelKey: 'cancelledStatus' });
    }
    return actions;
  }

  if (normalizedStatus === 'scheduled') {
    const actions = [
      { status: 'in_transit', labelKey: 'quickStatusInTransit' },
      { status: 'completed', labelKey: 'quickStatusCompleted' },
    ];
    if (hasOpenReturn) {
      actions.push({ status: 'return_request', labelKey: 'returnRequestStatus' });
    }
    actions.push({ status: 'canceled', labelKey: 'cancelledStatus' });
    return actions;
  }

  if (normalizedStatus === 'in_transit') {
    const actions = [
      { status: 'completed', labelKey: 'quickStatusCompleted' },
    ];
    if (hasOpenReturn) {
      actions.push({ status: 'return_request', labelKey: 'returnRequestStatus' });
    }
    actions.push({ status: 'canceled', labelKey: 'cancelledStatus' });
    return actions;
  }

  if (normalizedStatus === 'return_request') {
    return [{ status: 'canceled', labelKey: 'cancelledStatus' }];
  }

  return [];
};

export const getOrderDeviceCount = (order = {}) => {
  const derivedCount = resolveOrderAcDetails(order).reduce(
    (sum, item) => sum + Math.max(0, Number(item?.quantity) || 0),
    0
  );
  if (derivedCount > 0) {
    return derivedCount;
  }

  const explicitCount = Math.max(0, Number(order?.acCount || order?.ac_count) || 0);
  return explicitCount || 0;
};

export const getAcTypeLabel = (type, lang = 'ar') => {
  const normalized = String(type || '').trim().toLowerCase();
  return acTypeLabels[normalized]?.[lang] || normalized || (lang === 'ar' ? 'غير محدد' : 'Unknown');
};

export const getOrderDeviceLines = (order = {}, lang = 'ar') =>
  resolveOrderAcDetails(order)
    .flatMap((item) => {
      const quantity = Math.max(1, Number(item?.quantity) || 1);
      const label = getAcTypeLabel(item?.type, lang);
      return Array.from({ length: quantity }, (_, index) => `${label} ${quantity > 1 ? index + 1 : ''}`.trim());
    })
    .filter(Boolean);

export const getOrderDeviceSummary = (order = {}, lang = 'ar') => {
  const quantitiesByType = new Map();
  resolveOrderAcDetails(order).forEach((item) => {
    const type = String(item?.type || '').trim().toLowerCase() || 'other';
    const quantity = Math.max(1, Number(item?.quantity) || 1);
    quantitiesByType.set(type, (quantitiesByType.get(type) || 0) + quantity);
  });

  return [...quantitiesByType.entries()]
    .map(([type, quantity]) => `${getAcTypeLabel(type, lang)} × ${quantity}`)
    .join(' • ');
};

const inferDeviceTons = (value) => {
  const source = String(value || '').trim();
  const direct = source.match(/(\d+(?:\.\d+)?)\s*(?:tons?|ton|طن)(?:\s|$)/i);
  if (direct) return Number(direct[1]) || 0;
  const btu = source.match(/(\d{4,5})\s*(?:btu|وحدة حرارية)/i);
  if (btu) return Math.round((Number(btu[1]) / 12000) * 100) / 100;
  const modelCapacity = source.match(/[a-z]{2,}[a-z0-9-]*?(18|24|30|36|42|48|60)(?=[a-z0-9-]|\b)/i);
  return modelCapacity ? Number(modelCapacity[1]) / 12 : 0;
};

export const getDetailedOrderDevices = (order = {}) => {
  const direct = (Array.isArray(order?.acDetails) ? order.acDetails : [])
    .map((item) => {
      const name = String(item?.name || item?.description || item?.model || item?.label || '').trim();
      if (!name || /^(split|window|duct|cassette|concealed|package|other)$/i.test(name)) return null;
      return { name, tons: inferDeviceTons([name, item?.capacity, item?.tonnage].filter(Boolean).join(' ')), quantity: Math.max(1, Number(item?.quantity || item?.qty) || 1) };
    })
    .filter(Boolean);
  if (direct.length) return direct;

  const notesDevices = String(order?.notes || '').match(/(?:^|\n)Devices:\s*([\s\S]*?)(?:\n(?:Zamil status|Task date|SO ID|WO ID|Chat Log):|$)/i)?.[1] || '';
  const summary = notesDevices || String(order?.serviceSummary || order?.workType || order?.work_type || '').trim();
  const detailed = summary.split(/\n+|\s+\|\s+/).map((rawLine) => {
    const line = rawLine.replace(/^\*\s*/, '').trim();
    if (!line) return null;
    const quantityMatch = line.match(/^(\d+)\s*[x×]\s*/i);
    const quantity = Math.max(1, Number(quantityMatch?.[1]) || 1);
    const name = line.replace(/^(\d+)\s*[x×]\s*/i, '').trim();
    return name ? { name, tons: inferDeviceTons(name), quantity } : null;
  }).filter(Boolean);
  if (detailed.length) return detailed;

  return resolveOrderAcDetails(order).map((item) => ({
    name: getAcTypeLabel(item.type, 'ar'),
    tons: 0,
    quantity: Math.max(1, Number(item.quantity) || 1),
  }));
};

export const getOrderSearchMetaLines = (order = {}, lang = 'ar') => {
  const phone = normalizeSaudiPhoneNumber(order?.phone);
  const soId = getOrderSoId(order);
  const woId = getOrderWoId(order);
  const deviceCount = getOrderDeviceCount(order);
  const email = getOrderEmail(order);
  const techId = getOrderTechId(order);
  const courier = getOrderCourier(order);
  const lines = [];

  if (phone) {
    lines.push(`${lang === 'ar' ? 'الجوال' : 'Phone'}: ${phone}`);
  }

  if (email) {
    lines.push(`${lang === 'ar' ? 'البريد' : 'Email'}: ${email}`);
  }

  const refs = [];
  if (woId) {
    refs.push(`WO ID: ${woId}`);
  }
  if (soId) {
    refs.push(`SO ID: ${soId}`);
  }
  refs.push(`${lang === 'ar' ? 'الأجهزة' : 'Devices'}: ${deviceCount}`);
  lines.push(refs.join(' • '));

  const logistics = [techId ? `${lang === 'ar' ? 'الفني' : 'Tech'}: ${techId}` : '', courier ? `${lang === 'ar' ? 'الشحن' : 'Courier'}: ${courier}` : '']
    .filter(Boolean)
    .join(' • ');
  if (logistics) {
    lines.push(logistics);
  }

  return lines.filter(Boolean);
};

export const buildCallUrl = (value) => {
  const normalized = normalizeSaudiPhoneNumber(value);
  if (!normalized) {
    return '#';
  }
  return normalized.startsWith('0') ? `tel:+966${normalized.slice(1)}` : `tel:${normalized}`;
};

export const formatDateTimeLabel = (dateValue, timeValue, lang) => {
  if (!dateValue && !timeValue) {
    return '—';
  }

  const locale = lang === 'ar' ? 'ar-SA' : 'en-US';
  if (!dateValue) {
    return timeValue;
  }

  const parsed = new Date(`${dateValue}T${timeValue || '00:00'}:00`);
  if (Number.isNaN(parsed.getTime())) {
    return [dateValue, timeValue].filter(Boolean).join(' - ');
  }

  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    ...(timeValue ? { timeStyle: 'short' } : {}),
  }).format(parsed);
};

export const getOrdersForView = (orders, viewKey) => {
  if (viewKey === 'active') {
    return orders.filter((order) => ['scheduled', 'in_transit'].includes(order.status));
  }

  if (viewKey === 'completed') {
    return orders.filter((order) => order.status === 'completed');
  }

  if (viewKey === 'in_transit') {
    return orders.filter((order) => order.status === 'in_transit');
  }

  if (viewKey === 'pending') {
    return orders.filter((order) => order.status === 'pending');
  }

  return [];
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const buildReportTitle = (scopeLabel, lang) => {
  const normalized = String(scopeLabel || '').trim();
  if (!normalized) {
    return lang === 'ar' ? 'تقرير الطلبات' : 'Orders report';
  }

  const aliases = {
    'csr-report': { ar: 'تقرير الإدارة', en: 'Admin report' },
    'ops-report': { ar: 'تقرير مدير العمليات', en: 'Operations manager report' },
    'csr-daily': { ar: 'تقرير الإدارة اليومي', en: 'Admin daily report' },
    'ops-daily': { ar: 'تقرير مدير العمليات اليومي', en: 'Operations manager daily report' },
    'daily-report': { ar: 'تقرير يوم التشغيل', en: 'Operational day report' },
    'operations-manager-daily': { ar: 'تقرير مهام مدير العمليات', en: 'Operations manager daily report' },
    'technician-daily': { ar: 'تقرير مهام مدير الفنيين اليومية', en: 'Regional manager daily report' },
    'technician-tomorrow': { ar: 'تقرير مهام الغد', en: 'Tomorrow tasks report' },
    'technician-follow-up': { ar: 'تقرير المتابعة', en: 'Follow-up tasks report' },
    'technician-all': { ar: 'تقرير المهام المسندة', en: 'Assigned tasks report' },
    'daily-tasks': { ar: 'تقرير المهام اليومية', en: 'Daily tasks report' },
    'weekly-tasks': { ar: 'تقرير المهام الأسبوعية', en: 'Weekly tasks report' },
    'monthly-tasks': { ar: 'تقرير المهام الشهرية', en: 'Monthly tasks report' },
  };

  return aliases[normalized]?.[lang] || normalized.replace(/[-_]+/g, ' ');
};

export const fetchAllOrdersForDateRange = async (
  operationsService,
  { dateFrom, dateTo, status, sortBy = 'scheduledDate', sortDir = 'asc', pageSize = 200, maxPages = 50 } = {}
) => {
  const items = [];
  let cursor = '';

  for (let page = 1; page <= maxPages; page += 1) {
    const response = await operationsService.getOrders({
      page,
      pageSize,
      cursor: cursor || undefined,
      dateFrom,
      dateTo,
      status: status || undefined,
      sortBy,
      sortDir,
      includeTotal: page === 1,
    });
    const pageItems = response.data?.orders || response.data?.items || [];
    items.push(...pageItems);
    cursor = response.data?.nextCursor || '';
    if (!response.data?.hasMore || pageItems.length < pageSize) {
      break;
    }
  }

  return Array.from(
    items
      .reduce((result, order) => {
        const key = String(order?.id || getOrderWoId(order) || getOrderSoId(order) || order?.requestNumber || '').trim();
        if (!key || !result.has(key)) {
          result.set(key || `row-${result.size}`, order);
        }
        return result;
      }, new Map())
      .values()
  );
};

const getPriorityLabel = (value, lang = 'ar') => priorityLabels[String(value || '').trim().toLowerCase()]?.[lang] || value || '—';
const getDeliveryTypeLabel = (value, lang = 'ar') =>
  deliveryTypeLabels[String(value || 'none').trim().toLowerCase()]?.[lang] || value || '—';
const getCustomerActionLabel = (value, lang = 'ar') =>
  customerActionLabels[String(value || 'none').trim().toLowerCase()]?.[lang] || value || '—';

const compareOrdersForReport = (left, right, lang = 'ar') => {
  const leftStatusKey = getOrderDisplayStatusKey(left, lang);
  const rightStatusKey = getOrderDisplayStatusKey(right, lang);
  const statusDiff = getDisplayStatusSortRank(leftStatusKey) - getDisplayStatusSortRank(rightStatusKey);
  if (statusDiff !== 0) {
    return statusDiff;
  }

  const cityDiff = `${left?.city || ''}`.localeCompare(`${right?.city || ''}`, 'ar');
  if (cityDiff !== 0) {
    return cityDiff;
  }

  const districtDiff = `${left?.district || ''}`.localeCompare(`${right?.district || ''}`, 'ar');
  if (districtDiff !== 0) {
    return districtDiff;
  }

  const scheduledDiff = `${getOrderTaskDate(left)}`.localeCompare(`${getOrderTaskDate(right)}`);
  if (scheduledDiff !== 0) {
    return scheduledDiff;
  }

  const referenceDiff = `${getOrderReportReference(left)}`.localeCompare(`${getOrderReportReference(right)}`, 'ar');
  if (referenceDiff !== 0) {
    return referenceDiff;
  }

  return `${left?.customerName || ''}`.localeCompare(`${right?.customerName || ''}`, 'ar');
};

export const buildOrdersReportPayload = (orders = [], lang = 'ar', scopeLabel, fileDate = todayString(), reportTitle, fileDateTo) => {
  const endDate = normalizeDateOnly(fileDateTo);
  const rangeEnd = endDate && endDate > fileDate ? endDate : '';
  const periodLabel = rangeEnd ? `${fileDate} → ${rangeEnd}` : fileDate;
  const filePeriod = rangeEnd ? `${fileDate}_${rangeEnd}` : fileDate;
  const sortedOrders = (Array.isArray(orders) ? orders : []).slice().sort((left, right) => compareOrdersForReport(left, right, lang));
  const statusBuckets = buildDisplayStatusBuckets(sortedOrders, lang).map((bucket) => ({
    ...bucket,
    orders: sortedOrders.filter((order) => getOrderDisplayStatusKey(order, lang) === bucket.key),
  }));
  const title = reportTitle || buildReportTitle(scopeLabel, lang);
  const generatedAt = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date());

  const excelHeader =
    lang === 'ar'
      ? [
          'SO ID',
          'اسم العميل',
          'الجوال',
          'واتساب',
          'البريد الإلكتروني',
          'مصدر الطلب',
          'الحالة الداخلية',
          'الحالة الخارجية',
          'حالة العرض',
          'المنطقة',
          'المدينة',
          'الحي',
          'العنوان',
          'رابط الخريطة',
          'الحالة',
          'عدد الأجهزة',
          'تفاصيل الأجهزة',
          'الأولوية',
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
          'ملخص الخدمة',
          'ضمن SLA',
          'تجاوز SLA',
          'شركة الشحن',
          'رقم الشحنة',
          'حالة الاسترجاع',
          'الموعد النهائي للاسترجاع',
          'مهلة الاسترجاع',
          'إجراء خدمة العملاء',
          'سبب إعادة الجدولة',
          'سبب الإلغاء',
          'سجل المحادثة',
          'ملاحظات',
          'تاريخ الإنشاء',
          'آخر تحديث',
        ]
      : [
          'SO ID',
          'Customer Name',
          'Phone',
          'WhatsApp',
          'Email',
          'Order Source',
          'Internal Status',
          'External Status',
          'Display Status',
          'Region',
          'City',
          'District',
          'Address',
          'Map Link',
          'Status',
          'Device Count',
          'Device Details',
          'Priority',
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
          'Service Summary',
          'Within SLA',
          'Exceed SLA',
          'Courier',
          'Courier Number',
          'Return Phase',
          'Return Deadline',
          'Return SLA',
          'CSR Action',
          'Reschedule Reason',
          'Cancellation Reason',
          'Chat Log',
          'Notes',
          'Created At',
          'Last Update',
        ];

  const excelRows = sortedOrders.map((order) => [
    getOrderReportReference(order) || '—',
    order.customerName || '—',
    order.phone || '—',
    order.whatsappPhone || order.phone || '—',
    getOrderEmail(order) || '—',
    formatOrderSourceLabel(order, lang),
    normalizeOrderStatus(order.status) || '—',
    getOrderExternalStatus(order) || '—',
    getOrderDisplayStatus(order, lang),
    order.region || '—',
    order.city || '—',
    order.district || '—',
    getOrderSmartAddress(order).rawAddress || getOrderSmartAddress(order).mainAddress || '—',
    getOrderMapsLink(order) || '—',
    getOrderDisplayStatus(order, lang),
    getOrderDeviceCount(order),
    getOrderDeviceSummary(order, lang) || '—',
    getPriorityLabel(order.priority, lang),
    getOrderServiceTypeLabel(order, lang),
    getDeliveryTypeLabel(order.deliveryType, lang),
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
    order.serviceSummary || '—',
    getOrderWithinSLA(order) || '—',
    getOrderExceedSLA(order) || '—',
    getOrderCourier(order) || '—',
    getOrderCourierNum(order) || '—',
    getOrderReturnPhase(order) || '—',
    getOrderReturnDeadline(order) || '—',
    formatOrderReturnSlaLabel(order, lang, rangeEnd || fileDate) || '—',
    getCustomerActionLabel(order.customerAction, lang),
    order.rescheduleReason || '—',
    order.cancellationReason || '—',
    getOrderChatLog(order) || '—',
    order.notes || '—',
    formatDateTimeLabel(String(order.createdAt || '').slice(0, 10), String(order.createdAt || '').slice(11, 16), lang),
    formatDateTimeLabel(String(order.updatedAt || '').slice(0, 10), String(order.updatedAt || '').slice(11, 16), lang),
  ]);

  return {
    title,
    generatedAt,
    fileDate,
    fileDateTo: rangeEnd,
    periodLabel,
    filePeriod,
    sortedOrders,
    statusBuckets,
    totalDevices: sortedOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0),
    excelHeader,
    excelRows,
  };
};

const makeSheetName = (value, fallback) => {
  const normalized = String(value || '').replace(/[\\/?*[\]:]/g, ' ').trim();
  return (normalized || fallback).slice(0, 31);
};

const makeExcelSheet = (name, rows, columnWidths = []) => ({
  sheet: makeSheetName(name, 'Sheet'),
  data: rows.map((row) => row.map((value) => ({ value: value ?? '' }))),
  columns: columnWidths.map((width) => ({ width })),
});

const exportOrdersExcel = async (payload, scopeLabel, lang) => {
  const module = await import('write-excel-file/browser');
  const writeExcelFile = module.default || module;
  const summaryLabels =
    lang === 'ar'
      ? {
          title: 'عنوان التقرير',
          period: 'الفترة',
          generatedAt: 'وقت الإنشاء',
          statuses: 'الحالات',
          count: 'العدد',
          totalDevices: 'إجمالي الأجهزة',
          totalOrders: 'إجمالي الطلبات',
        }
      : {
          title: 'Report title',
          period: 'Period',
          generatedAt: 'Generated at',
          statuses: 'Status',
          count: 'Count',
          totalDevices: 'Total devices',
          totalOrders: 'Total orders',
        };
  const summaryRows = [
    [summaryLabels.title, payload.title],
    [summaryLabels.period, payload.periodLabel],
    [summaryLabels.generatedAt, payload.generatedAt],
    [],
    [summaryLabels.statuses, summaryLabels.count],
    ...payload.statusBuckets.map((bucket) => [bucket.label, bucket.orders.length]),
    [],
    [summaryLabels.totalDevices, payload.totalDevices],
    [summaryLabels.totalOrders, payload.sortedOrders.length],
  ];

  const sheets = [
    makeExcelSheet('Summary', summaryRows, [28, 18]),
    makeExcelSheet(
    'All Orders',
    [payload.excelHeader, ...payload.excelRows],
    [18, 22, 16, 16, 24, 20, 18, 20, 20, 16, 16, 16, 34, 36, 18, 12, 34, 14, 16, 18, 16, 16, 16, 22, 22, 22, 18, 16, 16, 18, 18, 34, 12, 12, 18, 18, 18, 18, 18, 20, 24, 24, 34, 44, 20, 20]
    ),
  ];

  payload.statusBuckets.forEach((bucket) => {
    const bucketRows = bucket.orders.map((order) => {
      const index = payload.sortedOrders.indexOf(order);
      return payload.excelRows[index] || [];
    });

    sheets.push(
      makeExcelSheet(bucket.label, [payload.excelHeader, ...bucketRows], [18, 22, 16, 16, 24, 20, 18, 20, 20, 16, 16, 16, 34, 36, 18, 12, 34, 14, 16, 18, 16, 16, 16, 22, 22, 22, 18, 16, 16, 18, 18, 34, 12, 12, 18, 18, 18, 18, 18, 20, 24, 24, 34, 44, 20, 20])
    );
  });

  await writeExcelFile(sheets).toFile(`${scopeLabel}-${payload.filePeriod}.xlsx`);
};

const buildStatusSummaryCards = (payload, lang) =>
  payload.statusBuckets
    .map(
      (bucket) => `
        <div style="padding:12px 14px;border:1px solid #d6dfdb;border-radius:16px;background:#f6f9f7;">
          <div style="font-size:13px;color:#4f5f58;margin-bottom:4px;">${escapeHtml(bucket.label)}</div>
          <div style="font-size:24px;font-weight:800;color:#17251f;">${bucket.orders.length}</div>
        </div>
      `
    )
    .join('');

const buildPdfSections = (payload, lang) =>
  payload.statusBuckets
    .map((bucket) => {
      const rows = bucket.orders
        .map(
          (order) => `
            <tr>
              <td>${escapeHtml(getOrderReportReference(order))}</td>
              <td>${escapeHtml(order.customerName || '—')}</td>
              <td>${escapeHtml([order.phone, order.whatsappPhone].filter(Boolean).join(' / ') || '—')}</td>
              <td>${escapeHtml(formatOrderSourceLabel(order, lang))}</td>
              <td>${escapeHtml(getOrderDisplayStatus(order, lang))}</td>
              <td>${escapeHtml([order.region, order.city, order.district].filter(Boolean).join(' - ') || '—')}</td>
              <td>${escapeHtml(getOrderDeviceLines(order, lang).join(' • ') || '—')}</td>
              <td>${escapeHtml(
                [
                  formatDateTimeLabel(order.preferredDate, order.preferredTime, lang),
                  formatDateTimeLabel(order.scheduledDate, order.scheduledTime, lang),
                ]
                  .filter((value, index, values) => value && value !== '—' && values.indexOf(value) === index)
                  .join(' / ') || '—'
              )}</td>
              <td>${escapeHtml(order.technicianName || '—')}</td>
              <td>${escapeHtml(getOrderServiceTypeLabel(order, lang))}</td>
              <td>${escapeHtml(order.serviceSummary || '—')}</td>
              <td>${escapeHtml(
                [
                  getOrderExternalStatus(order) ? `${lang === 'ar' ? 'حالة خارجية' : 'External'}: ${getOrderExternalStatus(order)}` : '',
                  getOrderReturnPhase(order) ? `${lang === 'ar' ? 'استرجاع' : 'Return'}: ${getOrderReturnPhase(order)} ${formatOrderReturnSlaLabel(order, lang, payload.fileDateTo || payload.fileDate) || ''}` : '',
                  order.rescheduleReason ? `${lang === 'ar' ? 'إعادة جدولة' : 'Reschedule'}: ${order.rescheduleReason}` : '',
                  order.cancellationReason ? `${lang === 'ar' ? 'إلغاء' : 'Cancellation'}: ${order.cancellationReason}` : '',
                  order.notes || '',
                ].filter(Boolean).join(' | ') || '—'
              )}</td>
            </tr>
          `
        )
        .join('');

      return `
        <section style="margin-top:22px;break-inside:avoid;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <h2 style="margin:0;font-size:18px;color:#17251f;">${escapeHtml(bucket.label)}</h2>
            <span style="display:inline-flex;align-items:center;justify-content:center;min-width:36px;height:36px;padding:0 10px;border-radius:999px;background:#e3f1e9;color:#0f4d34;font-weight:800;">${bucket.orders.length}</span>
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead>
              <tr>
                <th>SO ID</th>
                <th> ${escapeHtml(lang === 'ar' ? 'العميل' : 'Customer')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'التواصل' : 'Contact')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'المصدر' : 'Source')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'الحالة' : 'Status')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'الموقع' : 'Location')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'الأجهزة' : 'Devices')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'المواعيد' : 'Slots')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'الفني' : 'Technician')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'نوع الخدمة' : 'Service type')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'ملخص الخدمة' : 'Service summary')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'تفاصيل وملاحظات' : 'Details and notes')} </th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </section>
      `;
    })
    .join('');

const buildOrdersPdfElementFromPayload = (payload, lang) => {
  const fontFamily =
    lang === 'ar' ? '"Noto Sans Arabic", Tahoma, "Segoe UI", Arial, sans-serif' : 'Arial, "Segoe UI", sans-serif';
  const wrapper = createPdfExportRoot({
    direction: lang === 'ar' ? 'rtl' : 'ltr',
    fontFamily,
    minimumHeight: 720,
  });
  wrapper.innerHTML = `
    <style>
      h1,h2,p{margin:0}
      table{table-layout:fixed;}
      table th, table td{border:1px solid #d6dfdb;padding:8px 10px;vertical-align:top;text-align:${lang === 'ar' ? 'right' : 'left'};overflow-wrap:anywhere;word-break:break-word;}
      table thead th{background:#e9efec;color:#36463f;font-weight:800;}
      table tbody tr:nth-child(even) td{background:#f6f9f7;}
    </style>
    <header style="display:grid;gap:10px;padding:20px;border-radius:24px;background:linear-gradient(135deg,#f6f9f7,#ffffff);border:1px solid #d6dfdb;">
      <div style="display:flex;justify-content:space-between;gap:16px;align-items:flex-start;">
        <div style="display:grid;gap:6px;">
          <div style="font-size:13px;color:#4f5f58;">${escapeHtml(lang === 'ar' ? 'تقرير منسق' : 'Formatted report')}</div>
          <h1 style="font-size:28px;color:#17251f;">${escapeHtml(payload.title)}</h1>
        </div>
        <div style="display:grid;gap:6px;text-align:${lang === 'ar' ? 'left' : 'right'};">
          <div style="font-size:13px;color:#4f5f58;">${escapeHtml(lang === 'ar' ? 'الفترة' : 'Period')}</div>
          <strong>${escapeHtml(payload.periodLabel)}</strong>
          <div style="font-size:13px;color:#4f5f58;">${escapeHtml(payload.generatedAt)}</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;">
        <div style="padding:12px 14px;border:1px solid #d6dfdb;border-radius:16px;background:#ffffff;">
          <div style="font-size:13px;color:#4f5f58;margin-bottom:4px;">${escapeHtml(lang === 'ar' ? 'إجمالي الطلبات' : 'Total orders')}</div>
          <div style="font-size:24px;font-weight:800;color:#17251f;">${payload.sortedOrders.length}</div>
        </div>
        <div style="padding:12px 14px;border:1px solid #d6dfdb;border-radius:16px;background:#ffffff;">
          <div style="font-size:13px;color:#4f5f58;margin-bottom:4px;">${escapeHtml(lang === 'ar' ? 'إجمالي الأجهزة' : 'Total devices')}</div>
          <div style="font-size:24px;font-weight:800;color:#17251f;">${payload.totalDevices}</div>
        </div>
        <div style="padding:12px 14px;border:1px solid #d6dfdb;border-radius:16px;background:#ffffff;">
          <div style="font-size:13px;color:#4f5f58;margin-bottom:4px;">${escapeHtml(lang === 'ar' ? 'عدد الحالات' : 'Status groups')}</div>
          <div style="font-size:24px;font-weight:800;color:#17251f;">${payload.statusBuckets.length}</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;">
        ${buildStatusSummaryCards(payload, lang)}
      </div>
    </header>
    ${buildPdfSections(payload, lang)}
  `;

  return wrapper;
};

export const buildOrdersPdfElement = ({ orders, lang = 'ar', scopeLabel = 'orders-report', fileDate = todayString(), fileDateTo, reportTitle }) =>
  buildOrdersPdfElementFromPayload(
    buildOrdersReportPayload(orders, lang, scopeLabel, fileDate, reportTitle, fileDateTo),
    lang
  );

export const buildSingleOrderInstallationElement = (order, lang = 'ar') => {
  const ar = lang === 'ar';
  const label = (arabic, english) => ar ? arabic : english;
  const wrapper = createPdfExportRoot({
    direction: ar ? 'rtl' : 'ltr',
    fontFamily: 'Tahoma, Arial, sans-serif',
    minimumHeight: 0,
  });
  Object.assign(wrapper.style, { width: '760px', maxWidth: '760px', minHeight: '0', padding: '16px', fontSize: '13px' });
  const reference = getOrderReportReference(order) || '—';
  const taskDate = getOrderTaskDate(order) || '—';
  const customer = order.customerName || order.customer || '—';
  const contact = [order.phone, order.whatsappPhone].filter(Boolean).join(' / ') || '—';
  const location = [order.region, order.city, order.district].filter(Boolean).join(' - ') || '—';
  const technician = order.technicianName || '—';
  const devices = getDetailedOrderDevices(order);
  const deviceRows = (devices.length ? devices : [{ name: '—', tons: 0, quantity: 1 }]).map((device, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(device.name)}</td><td>${escapeHtml(device.tons ? `${device.tons} ${label('طن', 'ton')}` : label('غير مسجلة', 'Not recorded'))}</td><td>${device.quantity}</td></tr>`).join('');
  const serviceSummary = String(order.serviceSummary || order.notes || '—').split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const serviceSummaryHtml = (serviceSummary.length ? serviceSummary : ['—']).map((line) => `<div dir="auto" style="unicode-bidi:plaintext;">${escapeHtml(line)}</div>`).join('');
  wrapper.innerHTML = `
    <style>
      h1,h2,p{margin:0} table{width:100%;border-collapse:collapse;table-layout:fixed}
      th,td{border:1px solid #8b9893;padding:6px 8px;vertical-align:middle;overflow-wrap:anywhere}
      th{background:#e9efec;color:#17251f;font-weight:800;text-align:start}
      .section{margin-top:8px}.section-title{padding:6px 10px;background:#14643d;color:#ffffff;text-align:center;font-size:15px;font-weight:800}
      .field{height:30px;background:#ffffff}.check-cell{height:34px;background:#f6f9f7}
    </style>
    <header style="display:grid;grid-template-columns:1fr 2fr;gap:10px;align-items:stretch;margin-bottom:8px;">
      <div style="display:grid;place-items:center;border:2px solid #14643d;color:#14643d;font-size:22px;font-weight:900;">Tarkeeb Pro</div>
      <div style="display:grid;place-items:center;background:#14643d;color:#ffffff;padding:10px;text-align:center;">
        <h1 style="font-size:19px;">${escapeHtml(label('أمر تركيب وتقرير تشغيل', 'Installation Order / Commissioning Report'))}</h1>
      </div>
    </header>
    <table>
      <tbody>
        <tr><th>${escapeHtml(label('رقم الطلب', 'Order No.'))}</th><td style="font-weight:900;color:#b42318;">${escapeHtml(reference)}</td><th>${escapeHtml(label('التاريخ', 'Date'))}</th><td>${escapeHtml(taskDate)}</td></tr>
        <tr><th>${escapeHtml(label('اسم العميل', 'Customer name'))}</th><td>${escapeHtml(customer)}</td><th>${escapeHtml(label('التواصل', 'Contact'))}</th><td>${escapeHtml(contact)}</td></tr>
        <tr><th>${escapeHtml(label('الموقع', 'Location'))}</th><td>${escapeHtml(location)}</td><th>${escapeHtml(label('الأولوية', 'Priority'))}</th><td>${escapeHtml(order.priority || label('عادي', 'Normal'))}</td></tr>
        <tr><th>${escapeHtml(label('الفني المكلف', 'Assigned technician'))}</th><td>${escapeHtml(technician)}</td><th>${escapeHtml(label('نوع الخدمة', 'Service type'))}</th><td>${escapeHtml(getOrderServiceTypeLabel(order, lang) || '—')}</td></tr>
      </tbody>
    </table>
    <section class="section"><div class="section-title">${escapeHtml(label('الأجهزة ونطاق المهمة', 'Equipment and work scope'))}</div>
      <table><thead><tr><th style="width:8%">#</th><th>${escapeHtml(label('اسم الجهاز / الموديل', 'Device name / model'))}</th><th style="width:20%">${escapeHtml(label('السعة بالطن', 'Capacity (tons)'))}</th><th style="width:14%">${escapeHtml(label('الكمية', 'Quantity'))}</th></tr></thead><tbody>${deviceRows}</tbody></table>
      <table><tbody><tr><th style="width:25%">${escapeHtml(label('ملخص الخدمة', 'Service summary'))}</th><td>${serviceSummaryHtml}</td></tr></tbody></table>
    </section>
    <section class="section"><div class="section-title">${escapeHtml(label('فحص التشغيل والأداء', 'Operation / Performance Check'))}</div>
      <table><tbody>
        <tr><th>${escapeHtml(label('هواء دخول المبخر', 'Air in evaporator'))}</th><td class="check-cell"></td><th>${escapeHtml(label('هواء خروج المبخر', 'Air out evaporator'))}</th><td class="check-cell"></td></tr>
        <tr><th>${escapeHtml(label('هواء دخول المكثف', 'Air in condenser'))}</th><td class="check-cell"></td><th>${escapeHtml(label('هواء خروج المكثف', 'Air out condenser'))}</th><td class="check-cell"></td></tr>
        <tr><th>${escapeHtml(label('درجة حرارة الغرفة', 'Room temperature'))}</th><td class="check-cell"></td><th>${escapeHtml(label('درجة الحرارة الخارجية', 'Outdoor ambient'))}</th><td class="check-cell"></td></tr>
        <tr><th>${escapeHtml(label('ضغط السحب', 'Suction PSI'))}</th><td class="check-cell"></td><th>${escapeHtml(label('ضغط الطرد', 'Discharge PSI'))}</th><td class="check-cell"></td></tr>
        <tr><th>${escapeHtml(label('الجهد الكهربائي', 'Voltage'))}</th><td class="check-cell"></td><th>${escapeHtml(label('نتيجة الفحص', 'Inspection result'))}</th><td class="check-cell"></td></tr>
      </tbody></table>
    </section>
    <section class="section"><div class="section-title">${escapeHtml(label('الإقرار والتوقيع', 'Acknowledgement and Sign-off'))}</div>
      <table><tbody>
        <tr><th>${escapeHtml(label('اسم الفني', 'Technician name'))}</th><td class="field">${escapeHtml(technician)}</td><th>${escapeHtml(label('التوقيع', 'Signature'))}</th><td class="field"></td></tr>
        <tr><th>${escapeHtml(label('اسم العميل / المستلم', 'Customer / recipient'))}</th><td class="field"></td><th>${escapeHtml(label('التوقيع والتاريخ', 'Signature and date'))}</th><td class="field"></td></tr>
        <tr><th>${escapeHtml(label('تم الفحص بواسطة', 'Inspected by'))}</th><td class="field"></td><th>${escapeHtml(label('اعتماد مدير الفريق', 'Team manager approval'))}</th><td class="field"></td></tr>
      </tbody></table>
    </section>`;
  return wrapper;
};

export const buildOrdersPrintDocument = (payload, scopeLabel, lang) => {
  const singleOrder = scopeLabel === 'technician-order' && payload.sortedOrders.length === 1;
  const wrapper = singleOrder
    ? buildSingleOrderInstallationElement(payload.sortedOrders[0], lang)
    : buildOrdersPdfElementFromPayload(payload, lang);
  Object.assign(wrapper.style, { visibility: 'visible', pointerEvents: 'auto' });
  const orientation = singleOrder ? 'portrait' : 'landscape';
  return `<!doctype html><html lang="${lang === 'ar' ? 'ar' : 'en'}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escapeHtml(`${scopeLabel}-${payload.fileDate}`)}</title><style>
    @page{size:A4 ${orientation};margin:7mm}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#ffffff;color:#17251f}body{font-family:Tahoma,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}thead{display:table-header-group}tr{break-inside:avoid}[data-pdf-export="true"]{width:100%!important;max-width:100%!important;min-height:0!important;padding:0!important}
  </style></head><body>${wrapper.outerHTML}</body></html>`;
};

const exportOrdersPdf = async (payload, scopeLabel, lang) => {
  const singleOrder = scopeLabel === 'technician-order' && payload.sortedOrders.length === 1;
  const element = singleOrder ? buildSingleOrderInstallationElement(payload.sortedOrders[0], lang) : buildOrdersPdfElementFromPayload(payload, lang);
  await downloadTextPdf(element, { filename: `${scopeLabel}-${payload.filePeriod}.pdf`, orientation: singleOrder ? 'portrait' : 'landscape' });
};

export const exportOrdersReport = async ({ orders, lang = 'ar', scopeLabel = 'orders-report', fileDate = todayString(), fileDateTo, format = 'excel', reportTitle }) => {
  const payload = buildOrdersReportPayload(orders, lang, scopeLabel, fileDate, reportTitle, fileDateTo);
  if (format === 'pdf') {
    await exportOrdersPdf(payload, scopeLabel, lang);
    return;
  }
  await exportOrdersExcel(payload, scopeLabel, lang);
};

export const exportOrdersCsv = async (options) => exportOrdersReport({ ...options, format: 'excel' });
