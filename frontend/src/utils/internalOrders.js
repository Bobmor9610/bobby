import { normalizeSaudiPhoneNumber } from '../services/api';
import { createPdfExportRoot, preparePdfClone } from './pdfExportDom';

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
};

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

const isWarehouseReviewStatus = (value) => {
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
  const deadlineMs = Date.parse(getOrderReturnDeadline(order));
  if (!Number.isFinite(deadlineMs)) return null;
  const startMs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  return Math.ceil((deadlineMs - startMs) / 86400000);
};

export const formatOrderReturnSlaLabel = (order = {}, lang = 'ar', today = new Date()) => {
  if (!isOrderOpenReturn(order)) return '';
  const days = getOrderReturnDaysRemaining(order, today);
  if (days == null) return lang === 'ar' ? 'بدون تاريخ بدء' : 'No start date';
  if (days < 0) return lang === 'ar' ? 'استرجاع مفتوح' : 'Open return';
  if (days === 0) return lang === 'ar' ? 'ينتهي اليوم' : 'Due today';
  return lang === 'ar' ? `متبقي ${days} يوم` : `${days}d left`;
};

export const getOrderSoId = (order = {}) =>
  String(order?.soId || extractOrderImportReference(order, 'soId') || extractOrderImportReference(order, 'SO ID') || order?.requestNumber || '')
    .trim();

export const getOrderWoId = (order = {}) =>
  String(order?.woId || extractOrderImportReference(order, 'woId') || extractOrderImportReference(order, 'WO ID') || '').trim();

export const getOrderEmail = (order = {}) => String(order?.email || extractOrderImportReference(order, 'Email') || '').trim();
export const getOrderDeliveryDate = (order = {}) =>
  normalizeDateOnly(order?.deliveryDate || extractOrderImportReference(order, 'Delivery date') || '');
export const getOrderPickupDate = (order = {}) =>
  normalizeDateOnly(order?.pickupDate || extractOrderImportReference(order, 'Pickup date') || '');
export const getOrderInstallationDate = (order = {}) =>
  normalizeDateOnly(
    order?.installationDate
    || order?.installation_date
    || order?.importMeta?.installationDate
    || order?.import_meta?.installationDate
    || order?.import_meta?.installation_date
    || extractOrderImportReference(order, 'Installation date')
    || ''
  );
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

  if (!source) {
    return lang === 'ar' ? 'غير محدد' : 'Unspecified';
  }
  if (normalized === 'zamil' || source === 'الزامل' || normalized.includes('zamil')) {
    return lang === 'ar' ? 'الزامل' : 'Zamil';
  }
  if (normalized === 'manual' || normalized.includes('manual')) {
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
  const deliveryType = String(order?.deliveryType || order?.delivery_type || '').trim().toLowerCase();
  const explicitServiceSignal = [
    order?.workType,
    order?.work_type,
    order?.serviceSummary,
  ]
    .map((value) => String(value || '').trim().toLowerCase())
    .filter(Boolean)
    .join(' ');
  const hasInstallationSignal = Boolean(
    installationDate
    || taskDateBasis === 'installation'
    || /installation|install\b|تركيب/i.test(explicitServiceSignal)
  );

  if (hasInstallationSignal) {
    return false;
  }

  if (['delivery_only', 'delivery-only', 'delivery'].includes(deliveryType)) {
    return true;
  }

  const serviceCategory = String(order?.serviceCategory || order?.service_category || '').trim().toLowerCase();
  if (/installation|install\b|تركيب/i.test(serviceCategory)) {
    return false;
  }

  return Boolean(
    deliveryDate
    || pickupDate
    || ['delivery', 'pickup'].includes(taskDateBasis)
    || deliveryTaskStatuses.has(externalStatus)
  );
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

  const referenceDiff = `${getOrderPrimaryReference(left)}`.localeCompare(`${getOrderPrimaryReference(right)}`, 'ar');
  if (referenceDiff !== 0) {
    return referenceDiff;
  }

  return `${left?.customerName || ''}`.localeCompare(`${right?.customerName || ''}`, 'ar');
};

const normalizeReportViewContext = (viewContext) => {
  const tabKey = String(viewContext?.tabKey || '').trim().slice(0, 40);
  const tabLabel = String(viewContext?.tabLabel || '').trim().slice(0, 80);
  const position = Number(viewContext?.position);

  if (!tabKey || !tabLabel || !Number.isInteger(position) || position < 1 || position > 10000) {
    return null;
  }

  return { tabKey, tabLabel, position };
};

export const buildOrdersReportPayload = (orders = [], lang = 'ar', scopeLabel, fileDate = todayString(), reportTitle, viewContext) => {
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
  const singleOrder = sortedOrders.length === 1 ? sortedOrders[0] : null;
  const singleOrderIdentity = singleOrder
    ? {
        customerName: String(singleOrder.customerName || '').trim() || '—',
        customerPhone: String(singleOrder.phone || singleOrder.whatsappPhone || '').trim() || '—',
        soId: getOrderSoId(singleOrder) || '—',
        woId: getOrderWoId(singleOrder) || '—',
      }
    : null;

  const excelHeader =
    lang === 'ar'
      ? [
          'المرجع',
          'SO ID',
          'WO ID',
          'اسم العميل',
          'الجوال',
          'واتساب',
          'البريد الإلكتروني',
          'مصدر الطلب',
          'الحالة الخارجية',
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
          'Reference',
          'SO ID',
          'WO ID',
          'Customer Name',
          'Phone',
          'WhatsApp',
          'Email',
          'Order Source',
          'External Status',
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
    getOrderReferenceText(order, lang),
    getOrderSoId(order) || '—',
    getOrderWoId(order) || '—',
    order.customerName || '—',
    order.phone || '—',
    order.whatsappPhone || order.phone || '—',
    getOrderEmail(order) || '—',
    formatOrderSourceLabel(order, lang),
    getOrderExternalStatus(order) || '—',
    order.region || '—',
    order.city || '—',
    order.district || '—',
    getOrderSmartAddress(order) || order.addressText || order.address || '—',
    getOrderMapsLink(order) || '—',
    getOrderDisplayStatus(order, lang),
    getOrderDeviceCount(order),
    getOrderDeviceLines(order, lang).join(' • ') || '—',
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
    formatOrderReturnSlaLabel(order, lang) || '—',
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
    sortedOrders,
    statusBuckets,
    totalDevices: sortedOrders.reduce((sum, order) => sum + getOrderDeviceCount(order), 0),
    excelHeader,
    excelRows,
    singleOrderIdentity,
    viewContext: normalizeReportViewContext(viewContext),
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

export const buildSingleOrderExportSummaryRows = (payload = {}, lang = 'ar') => {
  const identity = payload.singleOrderIdentity;
  if (!identity) {
    return [];
  }
  return [
    [lang === 'ar' ? 'اسم العميل' : 'Customer name', identity.customerName],
    [lang === 'ar' ? 'جوال العميل' : 'Customer mobile', identity.customerPhone],
    ['SO ID', identity.soId],
    ['WO ID', identity.woId],
  ];
};

export const buildSingleOrderPdfIdentityMarkup = (payload = {}, lang = 'ar') => {
  const identity = payload.singleOrderIdentity;
  if (!identity) {
    return '';
  }
  return `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:14px;border:2px solid #d96b27;border-radius:16px;background:#fff;">
    <div style="display:grid;gap:4px;">
      <span style="font-size:12px;color:#8a6d4f;">${escapeHtml(lang === 'ar' ? 'العميل' : 'Customer')}</span>
      <strong style="font-size:18px;color:#2f2418;">${escapeHtml(identity.customerName)}</strong>
    </div>
    <div style="display:grid;gap:4px;">
      <span style="font-size:12px;color:#8a6d4f;">${escapeHtml(lang === 'ar' ? 'جوال العميل' : 'Customer mobile')}</span>
      <strong dir="ltr" style="font-size:20px;color:#2f2418;text-align:${lang === 'ar' ? 'right' : 'left'};">${escapeHtml(identity.customerPhone)}</strong>
    </div>
  </div>`;
};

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
    [summaryLabels.period, payload.fileDate],
    [summaryLabels.generatedAt, payload.generatedAt],
    ...(payload.viewContext
      ? [
          [lang === 'ar' ? 'التبويب وقت التصدير' : 'Tab at export', payload.viewContext.tabLabel],
          [lang === 'ar' ? 'الترتيب داخل التبويب' : 'Position in tab', payload.viewContext.position],
        ]
      : []),
    ...buildSingleOrderExportSummaryRows(payload, lang),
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
    [24, 18, 18, 22, 16, 16, 24, 20, 20, 16, 16, 16, 34, 36, 18, 12, 34, 14, 16, 18, 16, 16, 16, 22, 22, 22, 18, 16, 16, 18, 18, 34, 12, 12, 18, 18, 18, 18, 20, 24, 24, 34, 44, 20, 20]
    ),
  ];

  payload.statusBuckets.forEach((bucket) => {
    const bucketRows = bucket.orders.map((order) => {
      const index = payload.sortedOrders.indexOf(order);
      return payload.excelRows[index] || [];
    });

    sheets.push(
      makeExcelSheet(bucket.label, [payload.excelHeader, ...bucketRows], [24, 18, 18, 22, 16, 16, 24, 20, 20, 16, 16, 16, 34, 36, 18, 12, 34, 14, 16, 18, 16, 16, 16, 22, 22, 22, 18, 16, 16, 18, 18, 34, 12, 12, 18, 18, 18, 18, 20, 24, 24, 34, 44, 20, 20])
    );
  });

  await writeExcelFile(sheets).toFile(`${scopeLabel}-${payload.fileDate}.xlsx`);
};

const buildStatusSummaryCards = (payload, lang) =>
  payload.statusBuckets
    .map(
      (bucket) => `
        <div style="padding:12px 14px;border:1px solid #e8dfd0;border-radius:16px;background:#fffaf2;">
          <div style="font-size:12px;color:#8a6d4f;margin-bottom:4px;">${escapeHtml(bucket.label)}</div>
          <div style="font-size:24px;font-weight:800;color:#2f2418;">${bucket.orders.length}</div>
        </div>
      `
    )
    .join('');

const getOrderTaskScheduleLabel = (order, lang) => {
  const installationDate = getOrderInstallationDate(order);
  const deliveryOnly = isDeliveryOnlyTaskOrder(order);
  const label = deliveryOnly ? (lang === 'ar' ? 'توصيل' : 'Delivery') : lang === 'ar' ? 'تركيب' : 'Installation';
  const taskDate = deliveryOnly ? getOrderDeliveryDate(order) || getOrderTaskDate(order) : installationDate || getOrderTaskDate(order);
  const scheduledSlot = formatDateTimeLabel(order.scheduledDate, order.scheduledTime, lang);
  const preferredSlot = formatDateTimeLabel(order.preferredDate, order.preferredTime, lang);
  const details = [taskDate, scheduledSlot, preferredSlot]
    .filter((value, index, values) => value && value !== '—' && values.indexOf(value) === index)
    .join(' / ');
  return `${label}: ${details || '—'}`;
};

const buildPdfSections = (payload, lang) =>
  payload.statusBuckets
    .map((bucket) => {
      const rows = bucket.orders
        .map(
          (order) => `
            <tr>
              <td>${escapeHtml(getOrderReferenceText(order, lang))}</td>
              <td>${escapeHtml(order.customerName || '—')}</td>
              <td>${escapeHtml([order.phone, order.whatsappPhone].filter(Boolean).join(' / ') || '—')}</td>
              <td>${escapeHtml(formatOrderSourceLabel(order, lang))}</td>
              <td>${escapeHtml(getOrderDisplayStatus(order, lang))}</td>
              <td>${escapeHtml([order.region, order.city, order.district].filter(Boolean).join(' - ') || '—')}</td>
              <td>${escapeHtml(getOrderDeviceLines(order, lang).join(' • ') || '—')}</td>
              <td>${escapeHtml(getOrderTaskScheduleLabel(order, lang))}</td>
              <td>${escapeHtml(order.technicianName || '—')}</td>
              <td>${escapeHtml(getOrderServiceTypeLabel(order, lang))}</td>
              <td>${escapeHtml(order.serviceSummary || '—')}</td>
              <td>${escapeHtml(
                [
                  getOrderExternalStatus(order) ? `${lang === 'ar' ? 'حالة خارجية' : 'External'}: ${getOrderExternalStatus(order)}` : '',
                  getOrderReturnPhase(order) ? `${lang === 'ar' ? 'استرجاع' : 'Return'}: ${getOrderReturnPhase(order)} ${formatOrderReturnSlaLabel(order, lang) || ''}` : '',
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
            <h2 style="margin:0;font-size:18px;color:#2f2418;">${escapeHtml(bucket.label)}</h2>
            <span style="display:inline-flex;align-items:center;justify-content:center;min-width:36px;height:36px;padding:0 10px;border-radius:999px;background:#f4ead8;color:#7b4a1a;font-weight:800;">${bucket.orders.length}</span>
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:11px;">
            <thead>
              <tr>
                <th> ${escapeHtml(lang === 'ar' ? 'المرجع' : 'Reference')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'العميل' : 'Customer')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'التواصل' : 'Contact')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'المصدر' : 'Source')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'الحالة' : 'Status')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'الموقع' : 'Location')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'الأجهزة' : 'Devices')} </th>
                <th> ${escapeHtml(lang === 'ar' ? 'نوع وتاريخ المهمة' : 'Task type and date')} </th>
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

const ensurePdfFontLink = (() => {
  let loaded = false;
  return () => {
    if (loaded || typeof document === 'undefined') {
      return;
    }
    const existing = document.getElementById('tarkeeb-pdf-font');
    if (existing) {
      loaded = true;
      return;
    }
    const link = document.createElement('link');
    link.id = 'tarkeeb-pdf-font';
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@400;700&display=swap';
    document.head.appendChild(link);
    loaded = true;
  };
})();

const loadHtml2Pdf = async () => {
  try {
    const module = await import('html2pdf.js');
    return module.default || module;
  } catch {
    const module = await import('html2pdf.js/dist/html2pdf.bundle.js');
    return module.default || module;
  }
};

const waitForPdfFonts = async () => {
  ensurePdfFontLink();
  if (typeof document !== 'undefined' && document.fonts?.load) {
    try {
      await Promise.all([
        document.fonts.load('400 16px "Noto Sans Arabic"'),
        document.fonts.load('700 16px "Noto Sans Arabic"'),
        document.fonts.ready,
      ]);
    } catch {
      // Continue with fallback fonts if remote font loading fails.
    }
  }
  await new Promise((resolve) => window.setTimeout(resolve, 300));
};

const exportOrdersPdf = async (payload, scopeLabel, lang) => {
  await waitForPdfFonts();
  const html2pdf = await loadHtml2Pdf();
  const fontFamily =
    lang === 'ar' ? '"Noto Sans Arabic", Tahoma, "Segoe UI", Arial, sans-serif' : 'Arial, "Segoe UI", sans-serif';
  const wrapper = createPdfExportRoot({
    direction: lang === 'ar' ? 'rtl' : 'ltr',
    fontFamily,
  });
  wrapper.innerHTML = `
    <style>
      h1,h2,p{margin:0}
      table th, table td{border:1px solid #eadfcf;padding:8px 10px;vertical-align:top;text-align:${lang === 'ar' ? 'right' : 'left'};}
      table thead th{background:#f8f2e8;color:#6f4b25;font-weight:800;}
      table tbody tr:nth-child(even) td{background:#fcfaf7;}
    </style>
    <header style="display:grid;gap:10px;padding:20px;border-radius:24px;background:linear-gradient(135deg,#fff7eb,#ffffff);border:1px solid #eadfcf;">
      <div style="display:flex;justify-content:space-between;gap:16px;align-items:flex-start;">
        <div style="display:grid;gap:6px;">
          <div style="font-size:12px;color:#8a6d4f;">${escapeHtml(lang === 'ar' ? 'تقرير منسق' : 'Formatted report')}</div>
          <h1 style="font-size:28px;color:#2f2418;">${escapeHtml(payload.title)}</h1>
        </div>
        <div style="display:grid;gap:6px;text-align:${lang === 'ar' ? 'left' : 'right'};">
          <div style="font-size:12px;color:#8a6d4f;">${escapeHtml(lang === 'ar' ? 'الفترة' : 'Period')}</div>
          <strong>${escapeHtml(payload.fileDate)}</strong>
          <div style="font-size:12px;color:#8a6d4f;">${escapeHtml(payload.generatedAt)}</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;">
        <div style="padding:12px 14px;border:1px solid #e8dfd0;border-radius:16px;background:#fff;">
          <div style="font-size:12px;color:#8a6d4f;margin-bottom:4px;">${escapeHtml(lang === 'ar' ? 'إجمالي الطلبات' : 'Total orders')}</div>
          <div style="font-size:24px;font-weight:800;color:#2f2418;">${payload.sortedOrders.length}</div>
        </div>
        <div style="padding:12px 14px;border:1px solid #e8dfd0;border-radius:16px;background:#fff;">
          <div style="font-size:12px;color:#8a6d4f;margin-bottom:4px;">${escapeHtml(lang === 'ar' ? 'إجمالي الأجهزة' : 'Total devices')}</div>
          <div style="font-size:24px;font-weight:800;color:#2f2418;">${payload.totalDevices}</div>
        </div>
        <div style="padding:12px 14px;border:1px solid #e8dfd0;border-radius:16px;background:#fff;">
          <div style="font-size:12px;color:#8a6d4f;margin-bottom:4px;">${escapeHtml(lang === 'ar' ? 'عدد الحالات' : 'Status groups')}</div>
          <div style="font-size:24px;font-weight:800;color:#2f2418;">${payload.statusBuckets.length}</div>
        </div>
      </div>
      ${
        payload.viewContext
          ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 14px;border:1px solid #e8dfd0;border-radius:16px;background:#fff;">
              <span style="font-size:12px;color:#8a6d4f;">${escapeHtml(lang === 'ar' ? 'موقع الطلب وقت التصدير' : 'Order position at export')}</span>
              <strong style="color:#2f2418;">${escapeHtml(payload.viewContext.tabLabel)} · #${escapeHtml(payload.viewContext.position)}</strong>
            </div>`
          : ''
      }
      ${buildSingleOrderPdfIdentityMarkup(payload, lang)}
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;">
        ${buildStatusSummaryCards(payload, lang)}
      </div>
    </header>
    ${buildPdfSections(payload, lang)}
  `;

  document.body.appendChild(wrapper);
  try {
    await new Promise((resolve) => window.setTimeout(resolve, 450));
    await html2pdf()
      .set({
        filename: `${scopeLabel}-${payload.fileDate}.pdf`,
        margin: 8,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          letterRendering: true,
          logging: false,
          scrollX: 0,
          scrollY: 0,
          windowWidth: 1120,
          onclone: preparePdfClone,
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

export const exportOrdersReport = async ({
  orders,
  lang = 'ar',
  scopeLabel = 'orders-report',
  fileDate = todayString(),
  format = 'excel',
  reportTitle,
  viewContext,
}) => {
  const payload = buildOrdersReportPayload(orders, lang, scopeLabel, fileDate, reportTitle, viewContext);
  if (format === 'pdf') {
    await exportOrdersPdf(payload, scopeLabel, lang);
    return;
  }
  await exportOrdersExcel(payload, scopeLabel, lang);
};

export const exportOrdersCsv = async (options) => exportOrdersReport({ ...options, format: 'excel' });
