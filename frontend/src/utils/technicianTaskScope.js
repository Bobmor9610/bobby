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

const mergeWorkspaceRowsById = (currentRows = [], nextRows = []) => {
  const rowsById = new Map();
  [...currentRows, ...nextRows].forEach((row) => {
    const id = String(row?.id || '').trim();
    if (id && !rowsById.has(id)) rowsById.set(id, row);
  });
  return Array.from(rowsById.values());
};

export const loadTechnicianWorkspacePages = async (fetchPage, query = {}, maxPages = 10) => {
  if (typeof fetchPage !== 'function') throw new TypeError('A workspace page loader is required');
  const boundedMaxPages = Math.max(1, Math.min(10, Number(maxPages) || 10));
  let page = Math.max(1, Number(query.page) || 1);
  let payload = (await fetchPage({ ...query, page })) || {};
  let loadedPages = 1;

  while (payload?.pagination?.hasMore) {
    if (loadedPages >= boundedMaxPages) {
      throw new Error('More than 1000 technician orders matched; narrow the date or queue filter.');
    }
    page += 1;
    const nextPayload = (await fetchPage({ ...query, page })) || {};
    payload = {
      ...payload,
      orders: mergeWorkspaceRowsById(payload.orders, nextPayload.orders),
      completedOrders: mergeWorkspaceRowsById(payload.completedOrders, nextPayload.completedOrders),
      pagination: nextPayload.pagination || { page, pageSize: query.pageSize || 100, hasMore: false },
    };
    loadedPages += 1;
  }

  return payload;
};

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
