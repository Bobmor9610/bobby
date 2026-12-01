import { createRemoteAccountApi } from './accountApi';
import { createApiClients } from './apiClient';
import { createLocalAccountFallback } from './localAccountFallback';
import { createLocalFallbackStorage } from './localFallbackStorage';
import { createLocalOrderNormalization } from './localOrderNormalization';
import { createLocalOperationsComplaints } from './localOperationsComplaints';
import { createLocalOperationsCreateOrder } from './localOperationsCreateOrder';
import { createLocalOperationsReads } from './localOperationsReads';
import { createLocalOperationsUpdateOrder } from './localOperationsUpdateOrder';
import { createLocalStateStore } from './localStateStore';
import { createRemoteNotificationsApi } from './notificationsApi';
import { createRemoteOperationsApi } from './operationsApi';
import { createRemoteProjectsApi } from './projectsApi';
import { createRemoteSettingsApi } from './settingsApi';
import { dispatchOperationsUpdate } from '../utils/operations/events';

const SESSION_STORAGE_KEYS = new Set(['authToken', 'authUser']);

const getBrowserStorage = (key) => (SESSION_STORAGE_KEYS.has(key) ? window.sessionStorage : window.localStorage);

const readStorage = (key) => {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    if (SESSION_STORAGE_KEYS.has(key)) {
      window.localStorage.removeItem(key);
    }
    return getBrowserStorage(key).getItem(key);
  } catch {
    return null;
  }
};

const writeStorage = (key, value) => {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    getBrowserStorage(key).setItem(key, value);
  } catch {
    return;
  }
};

const removeStorage = (key) => {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.sessionStorage.removeItem(key);
    window.localStorage.removeItem(key);
  } catch {
    return;
  }
};

const broadcastOperationsRefresh = (reason = 'operations-updated', options = {}) =>
  dispatchOperationsUpdate(reason, options);

const safeJson = (value, fallback) => {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};

const ORDER_STATUS_AR_LABELS = {
  pending: 'طلب جديد',
  scheduled: 'تمت الجدولة',
  in_transit: 'في الطريق',
  completed: 'مكتمل',
  canceled: 'ملغي',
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
const IMPORT_REFERENCE_ALIASES = {
  'SO ID': ['soId', 'externalOrderId', 'external_order_id'],
  soId: ['soId', 'externalOrderId', 'external_order_id'],
  'WO ID': ['woId', 'externalWorkOrderId', 'external_work_order_id'],
  woId: ['woId', 'externalWorkOrderId', 'external_work_order_id'],
  Email: ['email'],
  'Delivery date': ['deliveryDate', 'delivery_date'],
  'Pickup date': ['pickupDate', 'pickup_date'],
  'Installation date': ['installationDate', 'installation_date'],
  'Excel status': ['excelStatus', 'externalStatus', 'external_status', 'zamilStatus', 'zamil_status'],
  'Completed within SLA': ['withinSLA', 'within_sla'],
  'Completed Exceed SLA': ['exceedSLA', 'exceed_sla'],
  Courier: ['courier'],
  'Courier number': ['courierNum', 'courier_num', 'courierNumber', 'courier_number'],
  'Chat Log': ['chatLog', 'chat_log'],
  'Chat message': ['chatLog', 'chat_log'],
  'Tech ID': ['techId', 'tech_id'],
  'Area Code': ['areaCode', 'area_code'],
  'Tech Code': ['techCode', 'tech_code'],
  'Area Name': ['areaName', 'area_name'],
  'Tech Short Name': ['techShortName', 'tech_short_name'],
};
const readImportMetaValue = (order, label) => {
  const importMeta = order?.importMeta || order?.import_meta || {};
  const aliases = [label, ...(IMPORT_REFERENCE_ALIASES[label] || [])];
  for (const alias of aliases) {
    const direct = String(order?.[alias] || '').trim();
    if (direct) return direct;
    const meta = String(importMeta?.[alias] || '').trim();
    if (meta) return meta;
  }
  return '';
};
const extractImportReferenceValue = (order, label) => {
  const directValue = String(order?.[label] || order?.[`${label}Id`] || readImportMetaValue(order, label)).trim();
  if (directValue) {
    return directValue;
  }

  const text = String(order?.notes || '').trim();
  const escapedLabel = String(label || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = text.match(new RegExp(`(?:^|\\n)${escapedLabel}\\s*:\\s*(.+?)(?:\\n|$)`, 'i'));
  return String(match?.[1] || '').trim();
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
const getLocalOrderTaskDate = (order = {}) => {
  const taskDate = normalizeDateOnly(order?.taskDate || order?.task_date);
  if (taskDate) {
    return taskDate;
  }

  const installationDate = normalizeDateOnly(order?.installationDate || extractImportReferenceValue(order, 'Installation date'));
  if (installationDate) {
    return installationDate;
  }

  const scheduledDate = normalizeDateOnly(order?.scheduledDate || order?.scheduled_date);
  if (scheduledDate) {
    return scheduledDate;
  }

  const preferredDate = normalizeDateOnly(order?.preferredDate || order?.preferred_date);
  const deliveryDate = normalizeDateOnly(order?.deliveryDate || extractImportReferenceValue(order, 'Delivery date'));
  const pickupDate = normalizeDateOnly(order?.pickupDate || extractImportReferenceValue(order, 'Pickup date'));
  const createdDate = normalizeDateOnly(order?.createdAt || order?.created_at);
  return preferredDate || deliveryDate || pickupDate || createdDate || '';
};
export const technicianStatusOptions = [
  { value: 'available', label: 'متاح', enLabel: 'Available' },
  { value: 'busy', label: 'مشغول', enLabel: 'Busy' },
  { value: 'offline', label: 'خارج الخدمة', enLabel: 'Offline' },
];
export const delayReasonOptions = [
  { value: 'traffic', label: 'Traffic delay', arLabel: 'ازدحام مروري' },
  { value: 'site_not_ready', label: 'Site not ready', arLabel: 'الموقع غير جاهز' },
  { value: 'client_delay', label: 'Customer delay', arLabel: 'تأخر العميل' },
  { value: 'material_issue', label: 'Material issue', arLabel: 'مشكلة في المواد أو القطع' },
  { value: 'technical_issue', label: 'Technical issue', arLabel: 'عائق فني بالموقع' },
];

export const normalizeSaudiPhoneNumber = (value) => {
  const digits = String(value || '')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/\D/g, '')
    .replace(/^00/, '');
  if (!digits) {
    return '';
  }
  if (digits.startsWith('966')) {
    return `0${digits.slice(3).replace(/^0/, '')}`;
  }
  if (digits.startsWith('5') && digits.length === 9) {
    return `0${digits}`;
  }
  if (digits.startsWith('0')) {
    return digits;
  }
  return digits.length === 9 ? `0${digits}` : digits;
};

export const formatSaudiPhoneDisplay = (value) => normalizeSaudiPhoneNumber(value) || String(value || '');

export const buildWhatsAppUrl = (value, text = '') => {
  const normalized = normalizeSaudiPhoneNumber(value);
  const international = normalized.startsWith('0') ? `966${normalized.slice(1)}` : normalized;
  const message = text ? `?text=${encodeURIComponent(text)}` : '';
  return international ? `https://wa.me/${international}${message}` : '#';
};

export const getAreaClusterLabel = (order = {}, lang = 'ar') => {
  if (lang === 'ar') {
    return order.internalAreaArLabel || order.internalAreaLabel || [order.district, order.city].filter(Boolean).join(' - ') || 'غير محدد';
  }
  return order.internalAreaLabel || order.internalAreaArLabel || [order.district, order.city].filter(Boolean).join(' - ') || 'Unassigned';
};

export const compareOrdersByInternalArea = (left = {}, right = {}) => {
  const areaRank = (Number(left.internalAreaSortOrder) || 999) - (Number(right.internalAreaSortOrder) || 999);
  if (areaRank !== 0) {
    return areaRank;
  }

  const leftLabel = `${left.internalAreaLabel || left.internalAreaArLabel || left.city || ''} ${left.district || ''}`.trim();
  const rightLabel = `${right.internalAreaLabel || right.internalAreaArLabel || right.city || ''} ${right.district || ''}`.trim();
  const labelRank = leftLabel.localeCompare(rightLabel, 'ar');
  if (labelRank !== 0) {
    return labelRank;
  }

  const dateRank = `${left.scheduledDate || ''} ${left.scheduledTime || ''}`.localeCompare(
    `${right.scheduledDate || ''} ${right.scheduledTime || ''}`
  );
  if (dateRank !== 0) {
    return dateRank;
  }

  return `${left.customerName || ''}`.localeCompare(`${right.customerName || ''}`, 'ar');
};

export const getTimeStandardLabel = (standard, lang = 'ar') => {
  if (!standard) {
    return lang === 'ar' ? 'غير محدد' : 'Not assigned';
  }

  const label = lang === 'ar' ? standard.arLabel || standard.label : standard.label || standard.arLabel;
  return `${label} - ${Number(standard.durationMinutes) || 0} min`;
};

const normalizeRole = (role) => role || '';
const normalizeWorkspaceRoles = (roles = [], fallbackRole = '') => {
  const merged = [...(Array.isArray(roles) ? roles : [roles]), fallbackRole]
    .map((role) => normalizeRole(role))
    .filter(Boolean);
  return [...new Set(merged)];
};
const resolveWorkspaceRole = (requestedRole, roles = [], fallbackRole = '') => {
  const workspaceRoles = normalizeWorkspaceRoles(roles, fallbackRole);
  const normalizedRequestedRole = normalizeRole(requestedRole);
  if (normalizedRequestedRole && workspaceRoles.includes(normalizedRequestedRole)) {
    return normalizedRequestedRole;
  }
  if (workspaceRoles.includes('admin')) {
    return 'admin';
  }
  if (workspaceRoles.includes('operations_manager')) {
    return 'operations_manager';
  }
  if (workspaceRoles.includes('excel_uploader')) {
    return 'excel_uploader';
  }
  if (workspaceRoles.includes('accountant')) {
    return 'accountant';
  }
  if (workspaceRoles.includes('technician')) {
    return 'technician';
  }
  if (workspaceRoles.includes('customer')) {
    return 'customer';
  }
  return workspaceRoles[0] || '';
};

const todayString = () => new Date().toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();
const calculateElapsedMinutes = (startedAt, endedAt = null) => {
  const start = startedAt ? new Date(startedAt) : null;
  if (!start || Number.isNaN(start.getTime())) {
    return 0;
  }

  const end = endedAt ? new Date(endedAt) : new Date();
  if (!end || Number.isNaN(end.getTime())) {
    return 0;
  }

  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
};

export const buildEscalationSnapshot = (order = {}, timeStandards = []) => {
  const matchedStandard =
    (timeStandards || []).find((entry) => entry.standardKey === order.serviceCategory || entry.standardKey === order.standardKey) || null;
  const standardDurationMinutes =
    Math.max(1, Number(order.standardDurationMinutes) || Number(matchedStandard?.durationMinutes) || 120);
  const elapsedMinutes = calculateElapsedMinutes(
    order.workStartedAt,
    order.status === 'completed' ? order.completedAt || order.updatedAt : null
  );
  const warningThreshold = Math.round(standardDurationMinutes * 1.15);
  const criticalThreshold = Math.round(standardDurationMinutes * 1.3);
  const escalationLevel =
    elapsedMinutes >= criticalThreshold ? 2 : elapsedMinutes >= warningThreshold ? 1 : 0;

  return {
    matchedStandard,
    standardDurationMinutes,
    elapsedMinutes,
    warningThreshold,
    criticalThreshold,
    overtimeMinutes: Math.max(0, elapsedMinutes - standardDurationMinutes),
    escalationLevel,
    isWarning: escalationLevel === 1,
    isCritical: escalationLevel === 2,
    needsDelayReason: elapsedMinutes > standardDurationMinutes,
  };
};

const {
  buildLocalDuplicateMessage,
  findDuplicateLocalOrder,
  getOrderDeviceCountForSummary,
  isFastDeliveryCity,
  mapRemoteOrder,
  normalizeAcDetails,
  normalizeDeliveryType,
  normalizeManualExcelStyleOrderPayload,
} = createLocalOrderNormalization({
  extractExcelStatusFromNotes,
  extractImportReferenceValue,
  getLocalOrderTaskDate,
  normalizeSaudiPhoneNumber,
  nowIso,
});

const {
  readStoredHomeSettings,
  writeStoredHomeSettings,
  readStoredFooterSettings,
  writeStoredFooterSettings,
  readStoredNotifications,
  writeStoredNotifications,
} = createLocalFallbackStorage({ readStorage, writeStorage });

const {
  getState,
  readState,
  writeState,
} = createLocalStateStore({
  normalizeDeliveryType,
  normalizeWorkspaceRoles,
  readStorage,
  resolveWorkspaceRole,
  writeStorage,
});

const getActiveAuthUser = () => {
  const user = safeJson(readStorage('authUser'), null);
  if (!user) {
    return null;
  }
  const workspaceRoles = normalizeWorkspaceRoles(user.workspaceRoles, user.role);
  return {
    ...user,
    role: resolveWorkspaceRole(user.role, workspaceRoles, user.role),
    workspaceRoles,
  };
};

const readActiveWorkspaceRole = () => normalizeRole(getActiveAuthUser()?.role);

const countRemainingTodayOrders = (orders = [], selectedDate = todayString()) =>
  orders.filter((order) => {
    const taskDate = getLocalOrderTaskDate(order);
    return taskDate === selectedDate && !['completed', 'canceled'].includes(String(order.status || '').trim());
  }).length;

const appendOperationsRemainingSummary = (body, orders = [], selectedDate = todayString()) =>
  `${String(body || '').trim()}\nالمتبقي في مهام اليوم: ${countRemainingTodayOrders(orders, selectedDate)} طلب.`;

const nextNotificationId = (items = []) =>
  items.reduce((maxId, item) => Math.max(maxId, Number(item?.id) || 0), 0) + 1;

const appendNotificationsForRoles = (state, roles = [], payload = {}) => {
  const recipients = (state.users || []).flatMap((user) => {
    const workspaceRoles = normalizeWorkspaceRoles(user.workspaceRoles, user.role);
    return normalizeWorkspaceRoles(roles)
      .filter((role) => workspaceRoles.includes(role))
      .map((role) => ({
        userId: String(user.id),
        targetRole: role,
      }));
  });

  if (!recipients.length) {
    return;
  }

  const items = readStoredNotifications();
  let currentId = nextNotificationId(items);
  const createdAt = nowIso();
  const nextItems = [
    ...recipients.map(({ userId, targetRole }) => ({
      id: currentId++,
      userId,
      targetRole,
      title: String(payload.title || 'Notification'),
      body: String(payload.body || ''),
      kind: String(payload.kind || 'status_update'),
      relatedOrderId: payload.relatedOrderId || null,
      isRead: false,
      createdAt,
    })),
    ...items,
  ].slice(0, 150);

  writeStoredNotifications(nextItems);
};

const statusOrder = {
  pending: 0,
  scheduled: 1,
  in_transit: 2,
  completed: 3,
  canceled: 4,
};

const sortOrders = (orders = []) =>
  [...orders].sort((left, right) => {
    const leftRank = statusOrder[left.status] ?? 99;
    const rightRank = statusOrder[right.status] ?? 99;
    if (leftRank !== rightRank) {
      return leftRank - rightRank;
    }

    const taskDateDiff = `${getLocalOrderTaskDate(left) || ''}`.localeCompare(`${getLocalOrderTaskDate(right) || ''}`);
    if (taskDateDiff !== 0) {
      return taskDateDiff;
    }

    const timeDiff = `${left.scheduledTime || left.preferredTime || ''}`.localeCompare(
      `${right.scheduledTime || right.preferredTime || ''}`
    );
    if (timeDiff !== 0) {
      return timeDiff;
    }

    return `${right.updatedAt || right.createdAt || ''}`.localeCompare(`${left.updatedAt || left.createdAt || ''}`);
  });

const buildSummary = (orders = []) => ({
  totalOrders: orders.filter((order) => order.status !== 'canceled').length,
  pendingOrders: orders.filter((order) => order.status === 'pending').length,
  activeOrders: orders.filter((order) => ['scheduled', 'in_transit'].includes(order.status)).length,
  completedOrders: orders.filter((order) => order.status === 'completed').length,
  inTransitOrders: orders.filter((order) => order.status === 'in_transit').length,
  canceledOrders: orders.filter((order) => order.status === 'canceled').length,
  totalDevices: orders.reduce((sum, order) => sum + getOrderDeviceCountForSummary(order), 0),
});

const orderMatchesLocalDailyTaskDate = (order = {}, selectedDate = todayString()) => {
  const normalizedDate = selectedDate || todayString();
  return getLocalOrderTaskDate(order) === normalizedDate;
};

const getDailyTasksPayload = (orders = [], selectedDate = todayString()) => {
  const normalizedDate = selectedDate || todayString();
  const todayOrders = orders.filter((order) => {
    return orderMatchesLocalDailyTaskDate(order, normalizedDate) && order.status !== 'canceled';
  });

  return {
    date: normalizedDate,
    orders: sortOrders(todayOrders),
    summary: {
      total: todayOrders.length,
      pending: todayOrders.filter((order) => order.status === 'pending').length,
      scheduled: todayOrders.filter((order) => order.status === 'scheduled').length,
      inTransit: todayOrders.filter((order) => order.status === 'in_transit').length,
      completed: todayOrders.filter((order) => order.status === 'completed').length,
    },
  };
};

const delay = (value) =>
  new Promise((resolve) => {
    window.setTimeout(() => resolve(value), 80);
  });

const isLocalhost =
  typeof window !== 'undefined' &&
  ['localhost', '127.0.0.1'].includes(window.location.hostname);

const allowDemoFallback = process.env.REACT_APP_ALLOW_DEMO_FALLBACK === 'true' && isLocalhost;

export const shouldInvalidateSession = (error) => {
  const status = Number(error?.response?.status || 0);
  return status === 401;
};

const notifyInvalidSession = () => {
  removeStorage('authToken');
  removeStorage('authUser');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('auth-invalidated'));
  }
};

const {
  API_BASE_URL,
  BACKEND_API_BASE_URL,
  apiClient,
  backendApiClient,
} = createApiClients({
  isLocalhost,
  readActiveWorkspaceRole,
  shouldInvalidateSession,
  notifyInvalidSession,
});

export const canUploadExcelSource = true;

const buildMultipartHeaders = () => {
  const headers = {};
  const workspaceRole = readActiveWorkspaceRole();
  if (workspaceRole) {
    headers['X-Workspace-Role'] = workspaceRole;
  }
  return headers;
};

const postMultipartForm = async (url, formData) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: buildMultipartHeaders(),
    credentials: 'include',
    body: formData,
  });

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json() : await response.text();

  if (!response.ok) {
    const error = new Error(
      typeof payload === 'string' ? payload : payload?.message || `Request failed with status code ${response.status}`
    );
    error.response = {
      status: response.status,
      data: typeof payload === 'string' ? { message: payload } : payload,
    };
    throw error;
  }

  return {
    data: payload,
  };
};

export const getErrorStatus = (error) => Number(error?.response?.status ?? 0);

export const isExcelPreviewGatewayError = (error) => {
  const status = getErrorStatus(error);
  const message = String(error?.response?.data?.message || error?.message || '').toLowerCase();
  const code = String(error?.response?.data?.code || '').toLowerCase();
  return (
    !error?.response ||
    status === 302 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    code.includes('excel_upload_gateway') ||
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('1102')
  );
};

const buildLocalExcelPreview = async (file) => {
  const [{ parseExcelOrdersFromArrayBuffer, parseInstallationWorkOrderReportFromArrayBuffer }] = await Promise.all([
    import('../utils/excelImportClient'),
  ]);
  const fileBuffer = await file.arrayBuffer();
  const preview = await parseExcelOrdersFromArrayBuffer(fileBuffer, file.name || 'data.xlsx');
  const installationReport = await parseInstallationWorkOrderReportFromArrayBuffer(fileBuffer);

  return {
    data: {
      message: 'Excel file parsed locally',
      originalFileName: file.name || 'data.xlsx',
      savedFileName: file.name || 'data.xlsx',
      fileName: file.name || 'data.xlsx',
      preview: {
        filePath: preview.filePath,
        fileName: preview.fileName,
        summary: preview.summary,
        sheets: preview.sheets,
        orders: Array.isArray(preview.orders) ? preview.orders : [],
        invalidRows: Array.isArray(preview.invalidRows) ? preview.invalidRows : [],
        installationSummary: installationReport.summary || null,
        analytics: installationReport.analytics || null,
      },
    },
  };
};

const shouldUseRemoteExcelPreview = () => Boolean(API_BASE_URL) && !allowDemoFallback;

const wait = (delayMs = 0) =>
  new Promise((resolve) => {
    window.setTimeout(resolve, Math.max(0, Number(delayMs) || 0));
  });

const isTransientImportError = (error) => [502, 503, 504].includes(getErrorStatus(error));

const buildImportProgressPayload = ({ job, jobId, chunkSize, totalChunks, fallbackTotalRows }) => ({
  currentChunk: Math.min(totalChunks, Math.ceil((Number(job?.processedRows) || 0) / chunkSize) || 1),
  totalChunks,
  processedRows: Number(job?.processedRows) || 0,
  totalRows: Number(job?.totalRows) || fallbackTotalRows,
  importedCount: Number(job?.importedCount) || 0,
  createdCount: Number(job?.createdCount) || 0,
  updatedCount: Number(job?.updatedCount) || 0,
  archivedCount: Number(job?.archivedCount) || 0,
  restoredCount: Number(job?.restoredCount) || 0,
  unchangedCount: Number(job?.unchangedCount) || 0,
  skippedCount: Number(job?.skippedCount) || 0,
  jobId,
  status: job?.status,
});

const notifyImportProgress = (onProgress, payload) => {
  if (typeof onProgress === 'function' && payload) {
    onProgress(payload);
  }
};

const readImportJobStatusWithRetry = async (jobId, maxRetries) => {
  let attempt = 0;
  while (attempt <= maxRetries) {
    try {
      const response = await remoteOperationsService.getImportJob(jobId);
      return response.data?.job || null;
    } catch (error) {
      if (!isTransientImportError(error) || attempt === maxRetries) {
        throw error;
      }
      attempt += 1;
      await wait(300 * attempt);
    }
  }
  return null;
};

const processImportJobChunkWithRetry = async ({ jobId, maxRetries, lastProcessedRows }) => {
  let attempt = 0;
  while (attempt <= maxRetries) {
    try {
      return (await remoteOperationsService.processImportJob(jobId, {})).data?.job || null;
    } catch (error) {
      if (!isTransientImportError(error)) {
        throw error;
      }

      const recoveryJob = await readImportJobStatusWithRetry(jobId, maxRetries);
      const recoveredProcessedRows = Number(recoveryJob?.processedRows) || 0;
      const recoveredStatus = String(recoveryJob?.status || '').trim();
      if (recoveryJob && (recoveredProcessedRows > lastProcessedRows || ['processing', 'completed'].includes(recoveredStatus))) {
        return recoveryJob;
      }

      if (attempt === maxRetries) {
        throw error;
      }
      attempt += 1;
      await wait(300 * attempt);
    }
  }
  return null;
};

const pollImportJobUntilComplete = async ({
  job,
  jobId,
  backgroundQueued,
  interChunkDelayMs,
  maxRetries,
  chunkSize,
  totalChunks,
  fallbackTotalRows,
  onProgress,
}) => {
  let currentJob = job;
  let lastProcessedRows = Number(currentJob?.processedRows) || 0;
  let stagnantPolls = 0;

  while (!currentJob || !['completed', 'failed'].includes(String(currentJob.status || '').trim())) {
    if (backgroundQueued) {
      await wait(Math.max(800, interChunkDelayMs));
      const previousProcessedRows = Number(currentJob?.processedRows) || 0;
      currentJob = await readImportJobStatusWithRetry(jobId, maxRetries);
      const currentProcessedRows = Number(currentJob?.processedRows) || 0;
      const currentStatus = String(currentJob?.status || '').trim();
      if (currentProcessedRows > previousProcessedRows) {
        stagnantPolls = 0;
      } else if (['pending', 'processing'].includes(currentStatus)) {
        stagnantPolls += 1;
      } else {
        stagnantPolls = 0;
      }

      if (stagnantPolls >= 6 && currentStatus !== 'completed') {
        try {
          currentJob = (await remoteOperationsService.processImportJob(jobId, {})).data?.job || currentJob;
          stagnantPolls = 0;
        } catch (error) {
          if (!isTransientImportError(error)) {
            throw error;
          }
        }
      }
    } else {
      currentJob =
        (await processImportJobChunkWithRetry({ jobId, maxRetries, lastProcessedRows })) ||
        (await readImportJobStatusWithRetry(jobId, maxRetries));
    }

    if (!currentJob) {
      throw new Error('Import job status could not be read');
    }

    lastProcessedRows = Number(currentJob.processedRows) || 0;
    notifyImportProgress(
      onProgress,
      buildImportProgressPayload({ job: currentJob, jobId, chunkSize, totalChunks, fallbackTotalRows })
    );

    if (currentJob.status === 'failed') {
      throw new Error(currentJob.lastError || 'Import job failed');
    }

    if (!backgroundQueued && currentJob.status !== 'completed' && interChunkDelayMs > 0) {
      await wait(interChunkDelayMs);
    }
  }

  return currentJob;
};

const withFallback = async (remoteAction, localAction) => {
  try {
    return await remoteAction();
  } catch (error) {
    if (!allowDemoFallback) {
      throw error;
    }
    const status = error?.response?.status;
    if (status && status < 500 && status !== 404) {
      throw error;
    }
    return localAction();
  }
};

const buildAuditEntry = (actor, message) => ({
  id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  type: 'note',
  actor,
  message,
  createdAt: nowIso(),
});

const {
  localAuthService,
  localAdminUsersService,
} = createLocalAccountFallback({
  delay,
  getActiveAuthUser,
  nowIso,
  readState,
  writeState,
});

const localOperationsReads = createLocalOperationsReads({
  buildSummary,
  delay,
  getDailyTasksPayload,
  getState,
  normalizeSaudiPhoneNumber,
  readState,
  sortOrders,
  todayString,
});
const localOperationsCreateOrder = createLocalOperationsCreateOrder({
  appendNotificationsForRoles,
  appendOperationsRemainingSummary,
  buildAuditEntry,
  buildLocalDuplicateMessage,
  delay,
  findDuplicateLocalOrder,
  getActiveAuthUser,
  normalizeManualExcelStyleOrderPayload,
  readState,
  sortOrders,
  writeState,
});
const localOperationsComplaints = createLocalOperationsComplaints({ todayString });
const localOperationsUpdateOrder = createLocalOperationsUpdateOrder({
  ORDER_STATUS_AR_LABELS,
  appendNotificationsForRoles,
  appendOperationsRemainingSummary,
  buildAuditEntry,
  buildLocalDuplicateMessage,
  delay,
  findDuplicateLocalOrder,
  getActiveAuthUser,
  isFastDeliveryCity,
  normalizeAcDetails,
  normalizeDeliveryType,
  normalizeSaudiPhoneNumber,
  nowIso,
  readState,
  writeState,
});

const localOperationsService = {
  ...localOperationsReads,
  ...localOperationsCreateOrder,
  ...localOperationsComplaints,
  ...localOperationsUpdateOrder,

  async updateOrderStatus(orderId, status) {
    return this.updateOrder(orderId, { status });
  },

  async quickUpdateOrderStatus(orderId, status) {
    const normalizedStatus = status === 'rescheduled' ? 'scheduled' : status;
    return this.updateOrder(orderId, { status: normalizedStatus });
  },

};

const remoteOperationsService = createRemoteOperationsApi(apiClient);
const remoteAccountService = createRemoteAccountApi(apiClient);
const remoteNotificationsService = createRemoteNotificationsApi(apiClient);
const remoteProjectsService = createRemoteProjectsApi(apiClient);
const remoteSettingsService = createRemoteSettingsApi(apiClient);

export const projectsService = {
  list: () => remoteProjectsService.list(),
  create: (payload) => remoteProjectsService.create(payload),
  getGeographyReferenceData: (config = {}) => remoteProjectsService.getGeographyReferenceData(config),
  getProjectGeographyReferenceData: (config = {}) => remoteProjectsService.getProjectGeographyReferenceData(config),
  getProjectGeography: (projectId, config = {}) => remoteProjectsService.getProjectGeography(projectId, config),
  saveProjectGeography: (projectId, payload, idempotencyKey) => remoteProjectsService.saveProjectGeography(projectId, payload, idempotencyKey),
  getWorkspace: (projectId, config = {}) => remoteProjectsService.getWorkspace(projectId, config),
  previewSiteImport: (projectId, file) => remoteProjectsService.previewSiteImport(projectId, file),
  commitSiteImport: (projectId, payload) => remoteProjectsService.commitSiteImport(projectId, payload),
  listSites: (projectId, params = {}) => remoteProjectsService.listSites(projectId, params),
  listSiteImports: (projectId, params = {}) => remoteProjectsService.listSiteImports(projectId, params),
  listSiteImportIssues: (projectId, params = {}) => remoteProjectsService.listSiteImportIssues(projectId, params),
  getPlanningProfile: (projectId) => remoteProjectsService.getPlanningProfile(projectId),
  updatePlanningProfile: (projectId, payload) => remoteProjectsService.updatePlanningProfile(projectId, payload),
  proposePlan: (projectId) => remoteProjectsService.proposePlan(projectId),
  listPlans: (projectId, params = {}) => remoteProjectsService.listPlans(projectId, params),
  approvePlan: (projectId, payload) => remoteProjectsService.approvePlan(projectId, payload),
  getCommandCenter: (projectId) => remoteProjectsService.getCommandCenter(projectId),
  getProgress: (projectId, params = {}, config = {}) => remoteProjectsService.getProgress(projectId, params, config),
  exportProgress: (projectId, params = {}) => remoteProjectsService.exportProgress(projectId, params),
  getConfiguration: (projectId, params = {}, config = {}) => remoteProjectsService.getConfiguration(projectId, params, config),
  saveCatalog: (projectId, payload, idempotencyKey) => remoteProjectsService.saveCatalog(projectId, payload, idempotencyKey),
  adjustBaseline: (projectId, payload, idempotencyKey) => remoteProjectsService.adjustBaseline(projectId, payload, idempotencyKey),
  saveDraft: (projectId, payload) => remoteProjectsService.saveDraft(projectId, payload),
  validateDraft: (projectId, payload) => remoteProjectsService.validateDraft(projectId, payload),
  proposeDraft: (projectId, payload) => remoteProjectsService.proposeDraft(projectId, payload),
  publishVersion: (projectId, payload, idempotencyKey) => remoteProjectsService.publishVersion(projectId, payload, idempotencyKey),
  listVersions: (projectId, params = {}, config = {}) => remoteProjectsService.listVersions(projectId, params, config),
  compareVersions: (projectId, params = {}, config = {}) => remoteProjectsService.compareVersions(projectId, params, config),
  listChangeRequests: (projectId, params = {}, config = {}) => remoteProjectsService.listChangeRequests(projectId, params, config),
  saveChangeRequest: (projectId, payload) => remoteProjectsService.saveChangeRequest(projectId, payload),
  proposeChangeRequest: (projectId, requestId, payload, idempotencyKey) => remoteProjectsService.proposeChangeRequest(projectId, requestId, payload, idempotencyKey),
  decideChangeRequest: (projectId, requestId, payload, idempotencyKey) => remoteProjectsService.decideChangeRequest(projectId, requestId, payload, idempotencyKey),
  applyChangeRequest: (projectId, requestId, payload, idempotencyKey) => remoteProjectsService.applyChangeRequest(projectId, requestId, payload, idempotencyKey),
  getExecution: (projectId, params = {}, config = {}) => remoteProjectsService.getExecution(projectId, params, config),
  listTechnicianManaged: (config = {}) => remoteProjectsService.listTechnicianManaged(config),
  listTechnicianTasks: (params = {}, config = {}) => remoteProjectsService.listTechnicianTasks(params, config),
  upsertExecutionTeam: (projectId, payload) => remoteProjectsService.upsertExecutionTeam(projectId, payload),
  assignExecutionSites: (projectId, payload) => remoteProjectsService.assignExecutionSites(projectId, payload),
  assignExecutionTechnician: (projectId, payload) => remoteProjectsService.assignExecutionTechnician(projectId, payload),
  executeAction: (projectId, payload, options) => remoteProjectsService.executeAction(projectId, payload, options),
  transitionExecutionSite: (projectId, payload, options) => remoteProjectsService.transitionExecutionSite(projectId, payload, options),
  listCustomerAccess: (projectId) => remoteProjectsService.listCustomerAccess(projectId),
  setCustomerAccess: (projectId, payload) => remoteProjectsService.setCustomerAccess(projectId, payload),
  listCustomerProjects: () => remoteProjectsService.listCustomerProjects(),
  getSchoolSubmissions: (...args) => remoteProjectsService.getSchoolSubmissions(...args),
  submitSchool: (...args) => remoteProjectsService.submitSchool(...args),
  getCustomerProjectActivity: (projectId, params = {}, config = {}) => remoteProjectsService.getCustomerProjectActivity(projectId, params, config),
  getCustomerProject: (projectId, params = {}, config = {}) => remoteProjectsService.getCustomerProject(projectId, params, config),
  getCustomerProjectSchool: (projectId, siteId, config = {}) => remoteProjectsService.getCustomerProjectSchool(projectId, siteId, config),
  setEvidenceVisibility: (projectId, evidenceId, visibility) => remoteProjectsService.setEvidenceVisibility(projectId, evidenceId, visibility),
  getCustomerInstallationReport: (projectId, params) => remoteProjectsService.getCustomerInstallationReport(projectId, params),
  exportCustomerInstallationReport: (projectId, params) => remoteProjectsService.exportCustomerInstallationReport(projectId, params),
  addExecutionSiteEvidence: (projectId, payload, options) => remoteProjectsService.addExecutionSiteEvidence(projectId, payload, options),
};

export const authService = {
  getSession: () => remoteAccountService.getSession(),
  changePassword: (newPassword, confirmPassword) => remoteAccountService.changePassword(newPassword, confirmPassword),
  login: (email, password, workspaceRole = '') =>
    withFallback(
      () => remoteAccountService.login(email, password, workspaceRole),
      () => localAuthService.login(email, password, workspaceRole)
    ),
  logout: async () => {
    removeStorage('authToken');
    try {
      await remoteAccountService.logout();
    } catch {
      return null;
    }
    return null;
  },
};

export const adminUsersService = {
  list: () =>
    withFallback(
      () => remoteAccountService.listUsers(),
      async () => {
        const state = readState();
        return {
          data: {
            users: (state.users || []).map((user) => {
              const safeUser = {
                ...user,
                workspaceRoles: normalizeWorkspaceRoles(user.workspaceRoles, user.role),
              };
              delete safeUser.password;
              return safeUser;
            }),
          },
        };
      }
    ),
  createCustomer: (payload) =>
    withFallback(
      () => remoteAccountService.createCustomer(payload),
      () => localAdminUsersService.createCustomer(payload)
    ),
  create: (payload) =>
    withFallback(
      () => remoteAccountService.createUser(payload),
      () => {
        if (payload?.role !== 'customer') {
          throw new Error('Remote API is required to create internal accounts');
        }
        return localAdminUsersService.createCustomer({ ...payload, role: 'customer' });
      }
    ),
  update: (userId, payload) =>
    withFallback(
      () => remoteAccountService.updateUser(userId, payload),
      async () => ({ data: { message: 'User updated locally' } })
    ),
  remove: (userId) => remoteAccountService.deleteUser(userId),
};

export const auditService = {
  getSummary: () => remoteAccountService.getAuditSummary(),
  getLogs: (params = {}) => remoteAccountService.getAuditLogs(params),
};

export const systemControlService = {
  getOverview: () => remoteAccountService.getSystemControlOverview(),
};

export const operationsService = {
  getCustomerEngagementSummary: (config = {}) => remoteOperationsService.getCustomerEngagementSummary(config),
  listCustomerEngagementFollowUps: (params = {}, config = {}) => remoteOperationsService.listCustomerEngagementFollowUps(params, config),
  materializeCustomerEngagementFollowUps: (config = {}) => remoteOperationsService.materializeCustomerEngagementFollowUps(config),
  listCustomerEngagementTimeline: (params = {}, config = {}) => remoteOperationsService.listCustomerEngagementTimeline(params, config),
  getCustomerSubjectContact: (kind, id, params = {}, config = {}) => remoteOperationsService.getCustomerSubjectContact(kind, id, params, config),
  listCustomerSubjectInteractions: (kind, id, params = {}, config = {}) => remoteOperationsService.listCustomerSubjectInteractions(kind, id, params, config),
  recordCustomerInteraction: (kind, id, payload, config = {}) => remoteOperationsService.recordCustomerInteraction(kind, id, payload, config),
  updateCustomerFollowUp: (followUpId, payload, config = {}) => remoteOperationsService.updateCustomerFollowUp(followUpId, payload, config),
  getTechnicianTeamSummary: (config = {}) => remoteOperationsService.getTechnicianTeamSummary(config),
  getTechnicianWorkspaceSummary: (operationalDate, config = {}) => remoteOperationsService.getTechnicianWorkspaceSummary(operationalDate, config),
  getOrderIntakeReferenceData: (config = {}) => remoteOperationsService.getOrderIntakeReferenceData(config),
  getAdminDeviceCatalog: (config = {}) => remoteOperationsService.getAdminDeviceCatalog(config),
  updateAdminDeviceCatalog: (payload, config = {}) => remoteOperationsService.updateAdminDeviceCatalog(payload, config),
  getAnalytics: (params = {}, config = {}) =>
    withFallback(
      () => remoteOperationsService.getAnalytics(params, config),
      async () => ({ data: {} })
    ),
  getReferenceData: (config = {}) =>
    withFallback(
      () => remoteOperationsService.getReferenceData(config),
      async () => ({ data: { technicians: [], areas: [], updatedAt: null } })
    ),
  getOrderById: (orderId, config = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.getOrderById(orderId, config);
        return { data: { ...response.data, order: response.data?.order ? mapRemoteOrder(response.data.order) : null } };
      },
      async () => ({ data: { order: null } })
    ),
  executeOrderControl: (orderId, payload) => remoteOperationsService.executeOrderControl(orderId, payload),
  listTaskPage: (params = {}, config = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.listTaskPage(params, config);
        const orders = (Array.isArray(response.data?.orders) ? response.data.orders : Array.isArray(response.data?.items) ? response.data.items : [])
          .map(mapRemoteOrder);
        return { data: { ...response.data, orders, items: orders } };
      },
      () => localOperationsService.getOrders(params)
    ),
  // Dashboard views (view=operations|executive) have their own contract and never use the demo fallback.
  getDashboardView: (params = {}, config = {}) => remoteOperationsService.getDashboard(params, config),
  getDashboard: (params = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.getDashboard(params);
        const orders = sortOrders((response.data?.orders || []).map(mapRemoteOrder));
        return {
          data: {
            ...response.data,
            orders,
            summary: response.data?.summary || buildSummary(orders),
            technicians: Array.isArray(response.data?.technicians) ? response.data.technicians : [],
            timeStandards: Array.isArray(response.data?.timeStandards) ? response.data.timeStandards : [],
            areaClusters: Array.isArray(response.data?.areaClusters) ? response.data.areaClusters : [],
          },
        };
      },
      () => localOperationsService.getDashboard(params)
    ),
  getDailyReport: (params = {}, config = {}) =>
    withFallback(
      () => remoteOperationsService.getDailyReport(params, config),
      async () => {
        throw new Error('Daily operations reports require the remote operations service');
      }
    ),
  getPerformancePeriods: (params = {}, config = {}) =>
    withFallback(
      () => remoteOperationsService.getPerformancePeriods(params, config),
      async () => {
        throw new Error('Weekly and monthly performance requires the remote operations service');
      }
    ),
  listEndOfDaySnapshots: (params = {}) =>
    withFallback(
      () => remoteOperationsService.listEndOfDaySnapshots(params),
      async () => ({ data: { snapshots: [] } })
    ),
  createEndOfDaySnapshot: (data = {}, config = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.createEndOfDaySnapshot(data, config);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('End-of-day snapshots require the remote operations service');
      }
    ),
  closeEndOfDayActionItem: (id, data = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.closeEndOfDayActionItem(id, data);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('End-of-day action items require the remote operations service');
      }
    ),
  getOrders: (params = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.getOrders(params);
        const orders = sortOrders((response.data?.orders || response.data?.items || []).map(mapRemoteOrder));
        return {
          data: {
            ...response.data,
            orders,
            items: orders,
          },
        };
      },
      () => localOperationsService.getOrders(params)
    ),
  createOrder: (data) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.createOrder(data);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      () => localOperationsService.createOrder(data)
    ),
  getCustomerFile: (params = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.getCustomerFile(params);
        return {
          data: {
            ...response.data,
            orders: sortOrders((response.data?.orders || []).map(mapRemoteOrder)),
          },
        };
      },
      () => localOperationsService.getCustomerFile(params)
    ),
  getComplaints: (params = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.getComplaints(params);
        return {
          data: {
            ...response.data,
            data: Array.isArray(response.data?.complaints) ? response.data.complaints : response.data?.data || [],
            complaints: Array.isArray(response.data?.complaints) ? response.data.complaints : response.data?.data || [],
          },
        };
      },
      () => localOperationsService.getComplaints(params)
    ),
  updateComplaint: (complaintId, data) =>
    remoteOperationsService.updateComplaint(complaintId, data),
  assignComplaintManager: (complaintId, data) =>
    remoteOperationsService.assignComplaintManager(complaintId, data),
  getTechnicianComplaints: (config = {}) =>
    remoteOperationsService.getTechnicianComplaints(config),
  createComplaint: (data) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.createComplaint(data);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      () => localOperationsService.createComplaint(data)
    ),
  importOrdersFromExcel: async (fileName = 'data.xlsx', uploadedPreview = null, options = {}) => {
    if (!uploadedPreview && backendApiClient) {
      throw new Error('Upload the Excel file again before importing');
    }

    const previewData = uploadedPreview || (await fetch('/excel-import/orders.json').then((response) => response.json()));
    const orders = Array.isArray(previewData?.orders) ? previewData.orders : [];
    const previewToken = String(previewData?.previewToken || '').trim();
    const validPreviewRows = Number(previewData?.summary?.validOrders || orders.length || 0);

    if (!previewToken && !orders.length) {
      return {
        data: {
          importedCount: 0,
          skippedCount: 0,
          skippedOrders: [],
          preview: previewData,
        },
      };
    }

    const chunkSize = Math.max(25, Math.min(250, Number(options?.chunkSize) || 100));
    const interChunkDelayMs = Math.max(0, Number(options?.interChunkDelayMs) || 250);
    const maxRetries = Math.max(0, Number(options?.maxRetries) || 2);
    const onProgress = typeof options?.onProgress === 'function' ? options.onProgress : null;
    const totalRows = Math.max(0, validPreviewRows);
    const processMode = String(options?.processMode || 'background').trim().toLowerCase() || 'background';
    const sourceChannel = String(options?.sourceChannel || options?.source || '').trim();
    const importSource = String(options?.importSource || sourceChannel).trim();
    const providerId = String(options?.providerId || '').trim();
    const createJobResponse = await remoteOperationsService.createImportJob({
      fileName,
      previewToken: previewToken || undefined,
      orders: previewToken ? undefined : orders,
      chunkSize,
      processMode,
      sourceChannel,
      importSource,
      providerId,
    });
    const jobId = createJobResponse.data?.job?.id;
    const backgroundQueued = createJobResponse.data?.backgroundQueued !== false;
    const jobTotalRows = Math.max(0, Number(createJobResponse.data?.job?.totalRows) || totalRows);
    const totalChunks = Math.max(1, Math.ceil(jobTotalRows / chunkSize));
    if (!jobId) {
      throw new Error('Unable to create import job');
    }

    let job = createJobResponse.data?.job || null;
    notifyImportProgress(
      onProgress,
      job ? buildImportProgressPayload({ job, jobId, chunkSize, totalChunks, fallbackTotalRows: jobTotalRows }) : null
    );
    job = await pollImportJobUntilComplete({
      job,
      jobId,
      backgroundQueued,
      interChunkDelayMs,
      maxRetries,
      chunkSize,
      totalChunks,
      fallbackTotalRows: jobTotalRows,
      onProgress,
    });

    broadcastOperationsRefresh('excel-import-completed');
    return {
      data: {
        fileName,
        jobId,
        status: job.status,
        importedCount: Number(job.importedCount) || 0,
        createdCount: Number(job.createdCount) || 0,
        updatedCount: Number(job.updatedCount) || 0,
        archivedCount: Number(job.archivedCount) || 0,
        restoredCount: Number(job.restoredCount) || 0,
        unchangedCount: Number(job.unchangedCount) || 0,
        skippedCount: Number(job.skippedCount) || 0,
        skippedOrders: Array.isArray(job.skippedOrders) ? job.skippedOrders : [],
        preview: previewData,
      },
    };
  },
  autoAssignOrders: (data = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.autoAssignOrders(data);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Automatic assignment requires the remote operations service');
      }
    ),
  getAssignmentSettings: () =>
    withFallback(
      () => remoteOperationsService.getAssignmentSettings(),
      async () => ({ data: { assignmentSettings: { enabled: false, mode: 'excel_code' } } })
    ),
  updateAssignmentSettings: (data = {}) =>
    withFallback(
      () => remoteOperationsService.updateAssignmentSettings(data),
      async () => ({ data: { assignmentSettings: data } })
    ),
  getAssignmentPolicies: (date) =>
    withFallback(
      () => remoteOperationsService.getAssignmentPolicies(date),
      async () => {
        throw new Error('Assignment policies are unavailable in local mode');
      }
    ),
  saveAssignmentPolicy: (command) =>
    withFallback(
      () => remoteOperationsService.saveAssignmentPolicy(command),
      async () => {
        throw new Error('Assignment policies are unavailable in local mode');
      }
    ),
  getAssignmentRuns: () =>
    withFallback(
      () => remoteOperationsService.getAssignmentRuns(),
      async () => ({ data: { runs: [] } })
    ),
  rematchExcelCodes: (data = {}) =>
    withFallback(
      async () => {
        return remoteOperationsService.rematchExcelCodes(data);
      },
      async () => ({ data: { assignedCount: 0, reviewCount: 0, scannedCount: 0 } })
    ),
  reconcileZamilExport: async (rows) => {
    const response = await remoteOperationsService.reconcileZamilExport(rows);
    return { data: response.data };
  },
  getOrdersAttention: async () => {
    const response = await remoteOperationsService.getOrdersAttention();
    return { data: response.data };
  },
  getAssignmentReview: (params = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.getAssignmentReview(params);
        const orders = sortOrders((response.data?.orders || response.data?.items || []).map(mapRemoteOrder));
        return {
          data: {
            ...response.data,
            orders,
            items: orders,
          },
        };
      },
      async () => ({ data: { orders: [], items: [], total: 0, scannedCount: 0 } })
    ),
  autoUnassignOrders: (data = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.autoUnassignOrders(data);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Automatic unassignment requires the remote operations service');
      }
    ),
  sendAnnouncement: (data = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.sendAnnouncement(data);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        const state = getState();
        appendNotificationsForRoles(state, ['technician'], {
          title: String(data.title || 'تعميم من مدير العمليات').trim(),
          body: String(data.message || data.body || '').trim(),
          kind: 'announcement',
        });
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return { data: { message: 'Announcement saved locally' } };
      }
    ),
  getOrderMessages: (orderId) =>
    withFallback(
      async () => remoteOperationsService.getOrderMessages(orderId),
      async () => {
        throw new Error('Internal order notes require the remote operations service');
      }
    ),
  sendOrderMessage: (orderId, message) =>
    withFallback(
      async () => remoteOperationsService.sendOrderMessage(orderId, message),
      async () => {
        throw new Error('Internal order notes require the remote operations service');
      }
    ),
  getOrderWhatsAppChat: (orderId) =>
    withFallback(
      async () => remoteOperationsService.getOrderWhatsAppChat(orderId),
      async () => {
        throw new Error('WhatsApp Cloud requires the remote operations service');
      }
    ),
  getWhatsAppSendAttempts: (...args) => remoteOperationsService.getWhatsAppSendAttempts(...args),
  listWhatsAppUnlinked: (...args) => remoteOperationsService.listWhatsAppUnlinked(...args),
  listWhatsAppLinked: (...args) => remoteOperationsService.listWhatsAppLinked(...args),
  linkWhatsAppMessage: (...args) => remoteOperationsService.linkWhatsAppMessage(...args),
  unlinkWhatsAppMessage: (...args) => remoteOperationsService.unlinkWhatsAppMessage(...args),
  sendOrderWhatsAppChat: (orderId, payload) =>
    withFallback(
      async () => remoteOperationsService.sendOrderWhatsAppChat(orderId, payload),
      async () => {
        throw new Error('WhatsApp Cloud requires the remote operations service');
      }
    ),
  sendWhatsAppByReference: (payload) =>
    withFallback(
      async () => remoteOperationsService.sendWhatsAppByReference(payload),
      async () => {
        throw new Error('WhatsApp Cloud requires the remote operations service');
      }
    ),
  uploadExcelSource: async (file) => {
    if (!file) {
      throw new Error('Choose an Excel file first');
    }

    if (!shouldUseRemoteExcelPreview()) {
      return buildLocalExcelPreview(file);
    }

    const buildFormData = () => {
      const formData = new FormData();
      formData.append('file', file);
      return formData;
    };

    try {
      return await postMultipartForm(`${API_BASE_URL}/operations/excel-import/preview-upload`, buildFormData());
    } catch (error) {
      if (isExcelPreviewGatewayError(error)) {
        return buildLocalExcelPreview(file);
      }
      const status = getErrorStatus(error);
      if (!backendApiClient || (status && status < 500 && status !== 404)) {
        throw error;
      }
      try {
        return await postMultipartForm(`${BACKEND_API_BASE_URL}/operations/excel-import/upload`, buildFormData());
      } catch (backendError) {
        if (isExcelPreviewGatewayError(backendError)) {
          return buildLocalExcelPreview(file);
        }
        throw backendError;
      }
    }
  },
  createTechnician: (data) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.createTechnician(data);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Technician creation is unavailable in local mode');
      }
    ),
  updateTechnician: (technicianId, data) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.updateTechnician(technicianId, data);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Technician updates are unavailable in local mode');
      }
    ),
  deleteTechnician: (technicianId) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.deleteTechnician(technicianId);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Technician deletion is unavailable in local mode');
      }
    ),
  updateOrder: (orderId, data, options = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.updateOrder(orderId, data);
        broadcastOperationsRefresh('order-updated', { originToken: options.eventOriginToken });
        return response;
      },
      () => localOperationsService.updateOrder(orderId, data)
    ),
  updateOrderStatus: (orderId, status) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.updateOrderStatus(orderId, status);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      () => localOperationsService.updateOrderStatus(orderId, status)
    ),
  cancelOrder: (orderId, reason) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.cancelOrder(orderId, reason);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      () => localOperationsService.updateOrder(orderId, {
        status: 'canceled',
        cancellationReason: String(reason || '').trim(),
      })
    ),
  quickUpdateOrderStatus: (orderId, status) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.quickUpdateOrderStatus(orderId, status);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return {
          ...response,
          data: {
            ...response.data,
            order: response.data?.order ? mapRemoteOrder(response.data.order) : null,
          },
        };
      },
      () => localOperationsService.quickUpdateOrderStatus(orderId, status)
    ),
  getTechnicianOrders: (params = {}, config = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.getTechnicianOrders(params, config);
        return {
          data: {
            ...response.data,
            orders: (response.data?.orders || []).map(mapRemoteOrder),
            completedOrders: (response.data?.completedOrders || []).map(mapRemoteOrder),
          },
        };
      },
      async () => {
        throw new Error('Technician orders are unavailable in local mode');
      }
    ),
  getTechnicianOrderById: (orderId, config = {}) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.getTechnicianOrderById(orderId, config);
        return { ...response, data: { ...response.data, order: response.data?.order ? mapRemoteOrder(response.data.order) : null } };
      },
      async () => { throw new Error('Technician order is unavailable in local mode'); }
    ),
  updateTechnicianWarehouseReceipt: (orderId, received) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.updateTechnicianWarehouseReceipt(orderId, received);
        return {
          ...response,
          data: {
            ...response.data,
            order: response.data?.order ? mapRemoteOrder(response.data.order) : null,
          },
        };
      },
      async () => { throw new Error('Warehouse receipt updates are unavailable in local mode'); }
    ),
  updateTechnicianStatus: (orderId, status, extra = {}) =>
    withFallback(
      async () => {
        const combined = typeof status === 'object' && status !== null ? { ...status, ...extra } : { status, ...extra };
        const { eventOriginToken, ...payload } = combined;
        const response = await remoteOperationsService.updateTechnicianStatus(orderId, payload);
        broadcastOperationsRefresh('technician-status-updated', { originToken: eventOriginToken });
        return {
          ...response,
          data: {
            ...response.data,
            order: response.data?.order ? mapRemoteOrder(response.data.order) : null,
          },
        };
      },
      async () => {
        throw new Error('Technician status updates are unavailable in local mode');
      }
    ),
  updateTechnicianAvailability: (technicianId, status) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.updateTechnicianAvailability(technicianId, status);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Technician availability updates are unavailable in local mode');
      }
    ),
  uploadPhoto: (orderId, data) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.uploadPhoto(orderId, data);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Photo uploads are unavailable in local mode');
      }
    ),
  requestClosure: (orderId, data) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.requestClosure(orderId, data);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Closure requests are unavailable in local mode');
      }
    ),
  submitClosureOtp: (orderId, otpCode) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.submitClosureOtp(orderId, otpCode);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('OTP submission is unavailable in local mode');
      }
    ),
  completeInternal: (orderId) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.completeInternal(orderId);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Direct internal completion is unavailable in local mode');
      }
    ),
  getClosureMonitor: () =>
    withFallback(
      () => remoteOperationsService.getClosureMonitor(),
      async () => {
        throw new Error('The closure monitor is unavailable in local mode');
      }
    ),
  reconcileClosure: (orderId) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.reconcileClosure(orderId);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Closure reconciliation is unavailable in local mode');
      }
    ),
  approveClosure: (orderId) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.approveClosure(orderId);
        window.dispatchEvent(new CustomEvent('operations-updated'));
        return response;
      },
      async () => {
        throw new Error('Closure approval is unavailable in local mode');
      }
    ),
  getDailyTasks: (selectedDate) =>
    withFallback(
      async () => {
        const response = await remoteOperationsService.getDashboard();
        const orders = sortOrders((response.data?.orders || []).map(mapRemoteOrder));
        return { data: getDailyTasksPayload(orders, selectedDate) };
      },
      () => localOperationsService.getDailyTasks(selectedDate)
    ),
  getSummary: () =>
    withFallback(
      () => remoteOperationsService.getSummary(),
      () => localOperationsService.getSummary()
    ),
};

export const notificationsService = {
  getConfig: async () => {
    try {
      return await remoteNotificationsService.getConfig();
    } catch (error) {
      if (!allowDemoFallback) {
        throw error;
      }

      return {
        data: {
          enabled: false,
          publicKey: null,
        },
      };
    }
  },
  subscribe: async (subscription) => {
    try {
      return await remoteNotificationsService.subscribe(subscription);
    } catch (error) {
      if (!allowDemoFallback) {
        throw error;
      }

      return {
        data: {
          ok: false,
          local: true,
        },
      };
    }
  },
  list: async () => {
    try {
      return await remoteNotificationsService.list();
    } catch (error) {
      if (!allowDemoFallback) {
        throw error;
      }

      const activeUser = getActiveAuthUser();
      const activeRole = normalizeRole(activeUser?.role);
      const items = readStoredNotifications().filter(
        (item) =>
          String(item.userId) === String(activeUser?.id || '') &&
          (!item.targetRole || normalizeRole(item.targetRole) === activeRole)
      );
      return {
        data: {
          notifications: items,
          unreadCount: items.filter((item) => !item.isRead).length,
        },
      };
    }
  },
  markAllRead: async () => {
    try {
      return await remoteNotificationsService.markAllRead();
    } catch (error) {
      if (!allowDemoFallback) {
        throw error;
      }
      const activeUser = getActiveAuthUser();
      const activeRole = normalizeRole(activeUser?.role);
      const nextItems = readStoredNotifications().map((item) =>
        String(item.userId) === String(activeUser?.id || '') &&
        (!item.targetRole || normalizeRole(item.targetRole) === activeRole)
          ? { ...item, isRead: true }
          : item
      );
      writeStoredNotifications(nextItems);
      return { data: { ok: true } };
    }
  },
  markRead: async (id) => {
    try {
      return await remoteNotificationsService.markRead(id);
    } catch (error) {
      if (!allowDemoFallback) {
        throw error;
      }
      const activeUser = getActiveAuthUser();
      const activeRole = normalizeRole(activeUser?.role);
      const nextItems = readStoredNotifications().map((item) =>
        String(item.id) === String(id) &&
        String(item.userId) === String(activeUser?.id || '') &&
        (!item.targetRole || normalizeRole(item.targetRole) === activeRole)
          ? { ...item, isRead: true }
          : item
      );
      writeStoredNotifications(nextItems);
      return { data: { ok: true } };
    }
  },
};

export const footerService = {
  get: async () => {
    try {
      return await remoteSettingsService.getFooter();
    } catch {
      return delay({ data: { footer: readStoredFooterSettings() } });
    }
  },
  adminGet: () =>
    withFallback(
      () => remoteSettingsService.getAdminFooter(),
      () => delay({ data: { footer: readStoredFooterSettings() } })
    ),
  update: (payload) =>
    withFallback(
      () => remoteSettingsService.updateFooter(payload),
      () => delay({ data: { message: 'Footer updated', footer: writeStoredFooterSettings(payload) } })
    ),
};

export const homeService = {
  get: async () => {
    try {
      return await remoteSettingsService.getHome();
    } catch {
      return delay({ data: { homeSettings: readStoredHomeSettings() } });
    }
  },
  adminGet: () =>
    withFallback(
      () => remoteSettingsService.getAdminHome(),
      () => delay({ data: { homeSettings: readStoredHomeSettings() } })
    ),
  update: (payload) =>
    withFallback(
      () => remoteSettingsService.updateHome(payload),
      () => delay({ data: { message: 'Home settings updated', homeSettings: writeStoredHomeSettings(payload) } })
    ),
};

const readStoredOrderSources = () => safeJson(readStorage('orderSourceConnections'), {
  sources: [
    {
      sourceId: 'zamil',
      displayName: 'Zamil',
      autoSyncEnabled: false,
      syncIntervalMinutes: 30,
      status: 'ready',
      lastSyncAt: null,
      lastSyncMessage: 'Manual sync is available. Automatic sync is disabled by default.',
    },
  ],
});

const writeStoredOrderSource = (sourceId, patch = {}) => {
  const current = readStoredOrderSources();
  const sources = Array.isArray(current.sources) ? current.sources : [];
  const nextSources = sources.map((source) => (
    source.sourceId === sourceId
      ? { ...source, ...patch, updatedAt: new Date().toISOString() }
      : source
  ));
  const payload = { sources: nextSources };
  writeStorage('orderSourceConnections', JSON.stringify(payload));
  return nextSources.find((source) => source.sourceId === sourceId) || null;
};

export const orderSourceService = {
  list: () =>
    withFallback(
      () => remoteSettingsService.getOrderSources(),
      () => delay({ data: readStoredOrderSources() })
    ),
  update: (sourceId, payload) =>
    withFallback(
      () => remoteSettingsService.updateOrderSource(sourceId, payload),
      () => delay({ data: { source: writeStoredOrderSource(sourceId, payload) } })
    ),
  sync: (sourceId, payload = { mode: 'smart' }) =>
    withFallback(
      () => remoteSettingsService.syncOrderSource(sourceId, payload),
      () => {
        const source = writeStoredOrderSource(sourceId, {
          status: 'ready',
          lastSyncAt: new Date().toISOString(),
          lastSyncMessage: 'Local demo sync completed.',
        });
        return delay({ data: { source, sync: { processed: 0, message: source.lastSyncMessage } } });
      }
    ),
  processQueue: (sourceId) =>
    withFallback(
      () => remoteSettingsService.processOrderSourceQueue(sourceId),
      () => delay({ data: { queue: { processed: 0, succeeded: 0, failed: 0, message: 'Local demo queue processed.' } } })
    ),
};

export const kumeeltechAppControlService = {
  get: () => remoteSettingsService.getKumeeltechAppControl(),
  updateControl: (payload) => remoteSettingsService.updateKumeeltechAppControl(payload),
  listDevices: (params = {}) => remoteSettingsService.listKumeeltechDevices(params),
  updateDevice: (deviceId, payload) => remoteSettingsService.updateKumeeltechDevice(deviceId, payload),
};

export const tarkibProAppControlService = {
  get: () => remoteSettingsService.getTarkibProAppControl(),
  updateControl: (payload) => remoteSettingsService.updateTarkibProAppControl(payload),
  listDevices: (params = {}) => remoteSettingsService.listTarkibProDevices(params),
  updateDevice: (deviceId, payload) => remoteSettingsService.updateTarkibProDevice(deviceId, payload),
  listLogs: (params = {}) => remoteSettingsService.listTarkibProLogs(params),
};

export { API_BASE_URL };

export default apiClient;
