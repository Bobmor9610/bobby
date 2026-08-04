const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ACTIVE_TECHNICIAN_STATUSES = 'pending,scheduled,in_transit,suspended,rescheduled,return_request,return,delayed,en_route,in_progress';

const normalizeDate = (value, fallback = '') => {
  const normalized = String(value || '').slice(0, 10);
  return DATE_PATTERN.test(normalized) ? normalized : fallback;
};

const addDays = (value, amount) => {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return date.toISOString().slice(0, 10);
};

export const getInitialTechnicianTaskScope = (viewKey) =>
  ['today', 'tomorrow', 'week'].includes(String(viewKey || '').trim())
    ? String(viewKey).trim()
    : 'today';

export const getTechnicianTaskDateRange = (scope, operationalDate, customDate = '') => {
  const today = normalizeDate(operationalDate);
  if (!today) {
    return { dateFrom: '', dateTo: '' };
  }
  if (scope === 'tomorrow') {
    const tomorrow = addDays(today, 1);
    return { dateFrom: tomorrow, dateTo: tomorrow };
  }
  if (scope === 'week') {
    return { dateFrom: today, dateTo: addDays(today, 6) };
  }
  if (scope === 'custom') {
    const selectedDate = normalizeDate(customDate, today);
    return { dateFrom: selectedDate, dateTo: selectedDate };
  }
  return { dateFrom: today, dateTo: today };
};

export const mergeTechnicianWorkspaceOrders = (payload = {}) => {
  const source = payload && typeof payload === 'object' ? payload : {};
  const ordersById = new Map();
  [...(source.orders || []), ...(source.completedOrders || [])].forEach((order) => {
    const key = String(order?.id || '').trim();
    if (key && !ordersById.has(key)) ordersById.set(key, order);
  });
  return Array.from(ordersById.values());
};

export const resolveTechnicianExportOrders = (displayedOrders = []) =>
  Array.isArray(displayedOrders) ? displayedOrders : [];

export const buildTechnicianWorkspaceQuery = ({
  completedDate = '',
  operationalDate = '',
  section = 'tasks',
  taskDateRange = {},
} = {}) => {
  if (section === 'tasks') {
    return {
      dateFrom: taskDateRange.dateFrom,
      dateTo: taskDateRange.dateTo,
      page: 1,
      pageSize: 100,
      status: ACTIVE_TECHNICIAN_STATUSES,
    };
  }
  if (section === 'completed') {
    const date = normalizeDate(completedDate);
    return {
      ...(date ? { dateFrom: date, dateTo: date } : {}),
      completedLimit: 100,
      includeCompleted: true,
      page: 1,
      pageSize: 100,
      status: 'completed',
    };
  }
  if (['follow-up', 'returns'].includes(section)) {
    return {
      operationalDate,
      page: 1,
      pageSize: 100,
      status: ACTIVE_TECHNICIAN_STATUSES,
      workQueue: section,
    };
  }
  if (section === 'team') {
    return {
      dateFrom: operationalDate,
      dateTo: addDays(operationalDate, 1),
      page: 1,
      pageSize: 100,
      status: ACTIVE_TECHNICIAN_STATUSES,
    };
  }
  return {
    ...getTechnicianTaskDateRange('today', operationalDate),
    page: 1,
    pageSize: 1,
  };
};
