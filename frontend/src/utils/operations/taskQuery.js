const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_ORDER = [
  'pending',
  'scheduled',
  'in_transit',
  'completed',
  'canceled',
  'return_request',
  'return',
  'suspended',
];
const STATUS_VALUES = new Set(STATUS_ORDER);
const SORT_VALUES = new Set(['id', 'createdAt', 'updatedAt', 'scheduledDate', 'status', 'city', 'customerName']);
const SORT_DIRECTIONS = new Set(['asc', 'desc']);

const isDate = (value) => {
  const text = String(value || '').trim();
  if (!DATE_PATTERN.test(text)) return false;
  const date = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
};

const shiftDate = (value, amount) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
};

const startOfWeek = (value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - mondayOffset);
  return date.toISOString().slice(0, 10);
};

const safeText = (value, maxLength) => {
  const text = String(value || '').trim().replace(/\s+/g, ' ');
  const hasControls = Array.from(text).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
  return text && text.length <= maxLength && !hasControls ? text : '';
};

const resolveWeek = (week, operationalDate) => {
  const rawStart = typeof week === 'string' ? week : week?.startDate || week?.start;
  const fallbackDate = isDate(operationalDate) ? operationalDate : '1970-01-01';
  const startDate = isDate(rawStart) ? startOfWeek(rawStart) : startOfWeek(fallbackDate);
  const rawEnd = typeof week === 'object' ? week?.endDate || week?.end : '';
  const endDate = isDate(rawEnd) && rawEnd >= startDate ? rawEnd : shiftDate(startDate, 6);
  return { startDate, endDate };
};

const readSourceParams = (params) => {
  if (params instanceof URLSearchParams) return new URLSearchParams(params);
  if (typeof params === 'string') return new URLSearchParams(params.replace(/^\?/, ''));
  const result = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') result.set(key, String(value));
  });
  return result;
};

const isPositiveId = (value) => /^[1-9]\d*$/.test(String(value || '').trim());

export function normalizeTaskSearchParams(mode, params, operationalDate) {
  const normalizedMode = mode === 'weekly' ? 'weekly' : 'daily';
  const source = readSourceParams(params);
  const safeOperationalDate = isDate(operationalDate) ? operationalDate : '1970-01-01';
  const week = resolveWeek(source.get('week') || safeOperationalDate, safeOperationalDate);
  const rawDate = source.get('date');
  const activeDate = normalizedMode === 'daily' && isDate(rawDate) ? rawDate : safeOperationalDate;
  const requestedFrom = source.get('from') || source.get('day') || source.get('week');
  const dateFrom = normalizedMode === 'weekly'
    ? (isDate(requestedFrom) ? requestedFrom : week.startDate)
    : '';
  const requestedTo = source.get('to');
  const maximumDateTo = normalizedMode === 'weekly' ? shiftDate(dateFrom, 30) : '';
  const dateTo = normalizedMode === 'weekly' && isDate(requestedTo) && requestedTo >= dateFrom && requestedTo <= maximumDateTo
    ? requestedTo
    : normalizedMode === 'weekly' ? shiftDate(dateFrom, 6) : '';
  const rawStatus = safeText(source.get('status'), 160);
  const statuses = rawStatus.split(',').filter(Boolean);
  const status = statuses.length > 0 && statuses.length <= 12 && statuses.every((value) => STATUS_VALUES.has(value))
    ? STATUS_ORDER.filter((value) => statuses.includes(value)).join(',')
    : 'all';
  const rawTechnician = safeText(source.get('technician') || source.get('technicianId'), 32);
  const technician = rawTechnician === 'unassigned' || isPositiveId(rawTechnician) ? rawTechnician : 'all';
  const technicianIds = safeText(source.get('technicianIds'), 512)
    .split(',').filter(isPositiveId).slice(0, 12).join(',');
  const cityValue = safeText(source.get('city'), 80);
  const city = cityValue && !cityValue.includes(',') ? cityValue : 'all';
  const cities = safeText(source.get('cities'), 960);
  const sources = safeText(source.get('sources'), 960);
  const acTypes = safeText(source.get('acTypes'), 960);
  const warehouseReceiptValue = safeText(source.get('warehouseReceipt'), 16);
  const warehouseReceipt = ['received', 'not_received'].includes(warehouseReceiptValue) ? warehouseReceiptValue : '';
  const searchValue = safeText(source.get('search'), 80);
  const search = searchValue.length >= 2 ? searchValue : '';
  const sortByValue = safeText(source.get('sortBy'), 32);
  const sortBy = SORT_VALUES.has(sortByValue) ? sortByValue : 'scheduledDate';
  const sortDirValue = safeText(source.get('sortDir'), 8).toLowerCase();
  const sortDir = SORT_DIRECTIONS.has(sortDirValue) ? sortDirValue : 'asc';
  const cursor = safeText(source.get('cursor'), 2048);
  const slaRisk = String(source.get('slaRisk') || '').trim().toLowerCase() === 'true';

  const canonical = new URLSearchParams();
  if (normalizedMode === 'weekly') {
    canonical.set('from', dateFrom);
    canonical.set('to', dateTo);
  } else {
    canonical.set('date', activeDate);
  }
  if (status !== 'all') canonical.set('status', status);
  if (technician !== 'all') canonical.set('technician', technician);
  if (technicianIds) canonical.set('technicianIds', technicianIds);
  if (city !== 'all') canonical.set('city', city);
  if (cities) canonical.set('cities', cities);
  if (sources) canonical.set('sources', sources);
  if (acTypes) canonical.set('acTypes', acTypes);
  if (warehouseReceipt) canonical.set('warehouseReceipt', warehouseReceipt);
  if (slaRisk) canonical.set('slaRisk', 'true');
  if (search) canonical.set('search', search);
  if (sortBy !== 'scheduledDate') canonical.set('sortBy', sortBy);
  if (sortDir !== 'asc') canonical.set('sortDir', sortDir);
  if (cursor) canonical.set('cursor', cursor);

  const canonicalSearch = canonical.toString();
  return {
    state: {
      mode: normalizedMode,
      activeDate,
      dateFrom,
      dateTo,
      status,
      technician,
      technicianIds,
      city,
      cities,
      sources,
      acTypes,
      warehouseReceipt,
      slaRisk,
      search,
      sortBy,
      sortDir,
      cursor,
    },
    searchParams: canonical,
    canonicalSearch,
    changed: source.toString() !== canonicalSearch,
  };
}

export function buildTaskFilterReplacement({ canonicalSearch, mode, name, operationalDate, value }) {
  const next = new URLSearchParams(canonicalSearch);
  next.delete('cursor');
  if (name === 'dateFrom' && mode === 'weekly') {
    const nextFrom = String(value || '');
    if (!isDate(nextFrom)) return normalizeTaskSearchParams(mode, next, operationalDate).canonicalSearch;
    next.set('from', nextFrom);
    const currentTo = next.get('to');
    if (!isDate(currentTo) || currentTo < nextFrom || currentTo > shiftDate(nextFrom, 30)) {
      next.set('to', shiftDate(nextFrom, 6));
    }
  } else if (name === 'dateTo' && mode === 'weekly') next.set('to', String(value || ''));
  else if (name === 'activeDate') next.set('date', String(value || ''));
  else if (name === 'slaRisk') value ? next.set('slaRisk', 'true') : next.delete('slaRisk');
  else if (name === 'technician') value === 'all' ? next.delete('technician') : next.set('technician', String(value || ''));
  else if (['technicianIds', 'cities', 'sources', 'acTypes', 'warehouseReceipt'].includes(name)) value ? next.set(name, String(value)) : next.delete(name);
  else if (name === 'status' || name === 'city') value === 'all' ? next.delete(name) : next.set(name, String(value || ''));
  else if (name === 'search') value ? next.set('search', String(value)) : next.delete('search');
  else if (name === 'sortBy') value === 'scheduledDate' ? next.delete('sortBy') : next.set('sortBy', String(value || ''));
  else if (name === 'sortDir') value === 'asc' ? next.delete('sortDir') : next.set('sortDir', String(value || ''));
  return normalizeTaskSearchParams(mode, next, operationalDate).canonicalSearch;
}

export function selectWeeklyActiveDay(metadata, week, operationalDate) {
  const normalizedWeek = resolveWeek(week, operationalDate);
  if (isDate(operationalDate) && operationalDate >= normalizedWeek.startDate && operationalDate <= normalizedWeek.endDate) {
    return operationalDate;
  }

  const days = (Array.isArray(metadata?.days) ? metadata.days : Array.isArray(metadata?.byDate) ? metadata.byDate : [])
    .filter((day) => isDate(day?.date) && day.date >= normalizedWeek.startDate && day.date <= normalizedWeek.endDate)
    .slice()
    .sort((left, right) => left.date.localeCompare(right.date));
  const actionable = days.find((day) => Number(day?.actionable) > 0);
  if (actionable) return actionable.date;
  const historical = days.find((day) => Number(day?.historical) > 0);
  return historical?.date || normalizedWeek.startDate;
}

const compactObject = (entries) => Object.fromEntries(entries.filter(([, value]) => value !== undefined));

export function buildTaskListParams(state = {}) {
  const activeDate = isDate(state.activeDate) ? state.activeDate : '';
  const usesDateRange = state.mode === 'weekly' || state.mode === 'all';
  const rangeFrom = usesDateRange && isDate(state.dateFrom) ? state.dateFrom : activeDate;
  const requestedRangeTo = usesDateRange && isDate(state.dateTo) ? state.dateTo : activeDate;
  const rangeTo = rangeFrom && requestedRangeTo && requestedRangeTo < rangeFrom ? '' : requestedRangeTo;
  const search = safeText(state.search, 80);
  return compactObject([
    ['archive', state.archive === 'only' ? 'only' : undefined],
    ['dateFrom', rangeFrom || undefined],
    ['dateTo', rangeTo || undefined],
    ['pageSize', 50],
    ['includeTotal', false],
    ['status', state.status && state.status !== 'all' ? state.status : undefined],
    ['technicianId', state.technician && state.technician !== 'all' ? state.technician : undefined],
    ['technicianIds', safeText(state.technicianIds, 512) || undefined],
    ['city', state.city && state.city !== 'all' ? safeText(state.city, 80) || undefined : undefined],
    ['cities', safeText(state.cities, 960) || undefined],
    ['sources', safeText(state.sources, 960) || undefined],
    ['importMethods', safeText(state.importMethods, 960) || undefined],
    ['acTypes', safeText(state.acTypes, 960) || undefined],
    ['warehouseReceipt', ['received', 'not_received'].includes(state.warehouseReceipt) ? state.warehouseReceipt : undefined],
    ['slaRisk', state.slaRisk ? true : undefined],
    ['search', search.length >= 2 ? search : undefined],
    ['cursor', safeText(state.cursor, 2048) || undefined],
    ['sortBy', SORT_VALUES.has(state.sortBy) ? state.sortBy : 'scheduledDate'],
    ['sortDir', SORT_DIRECTIONS.has(state.sortDir) ? state.sortDir : 'asc'],
  ]);
}

export function getTaskQueryKey(state = {}) {
  const params = buildTaskListParams(state);
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => query.set(key, String(value)));
  return `operations-tasks?${query.toString()}`;
}

const readOrderDate = (order) => String(
  order?.taskDate || order?.task_date || order?.installationDate || order?.installation_date ||
  order?.scheduledDate || order?.scheduled_date || order?.preferredDate || order?.preferred_date || ''
).slice(0, 10);

const readTechnician = (order) => String(order?.technicianId ?? order?.technician_id ?? order?.technician?.id ?? '');
const readSlaRisk = (order) => {
  const value = order?.slaRisk ?? order?.sla_risk ?? order?.exceedSLA ?? order?.exceed_sla;
  if (value === true || value === 1) return true;
  return ['true', 'yes', 'exceed', 'exceeded', 'risk'].includes(String(value || '').trim().toLowerCase());
};
const readSearchText = (order) => [
  order?.id,
  order?.soId,
  order?.so_id,
  order?.woId,
  order?.wo_id,
  order?.requestNumber,
  order?.customerName,
  order?.customer_name,
  order?.customerPhone,
  order?.customer_phone,
  order?.phone,
].filter(Boolean).join(' ').toLocaleLowerCase();

const sortValue = (order, sortBy) => ({
  id: order?.id,
  createdAt: order?.createdAt ?? order?.created_at,
  updatedAt: order?.updatedAt ?? order?.updated_at,
  scheduledDate: readOrderDate(order),
  status: order?.status,
  city: order?.city,
  customerName: order?.customerName ?? order?.customer_name,
}[sortBy]);

const hasOwnValue = (order, keys) => keys.some((key) =>
  Object.prototype.hasOwnProperty.call(order, key) && order[key] !== undefined && order[key] !== null
);

const hasSortValue = (order, sortBy) => {
  const aliases = {
    id: ['id'],
    createdAt: ['createdAt', 'created_at'],
    updatedAt: ['updatedAt', 'updated_at'],
    status: ['status'],
    city: ['city'],
    customerName: ['customerName', 'customer_name'],
  };
  if (sortBy === 'scheduledDate') return Boolean(readOrderDate(order));
  return hasOwnValue(order, aliases[sortBy] || []);
};

const isCompleteMutationRow = (order) => Boolean(
  order && (order.id || order.id === 0) && readOrderDate(order) && String(order.status || '').trim() &&
  Object.prototype.hasOwnProperty.call(order, 'city')
);

const belongsToState = (order, state) => {
  if (state.archive === 'only' ? !order.archivedAt : Boolean(order.archivedAt)) return false;
  const orderDate = readOrderDate(order);
  if (state.mode === 'weekly') {
    if (state.dateFrom && orderDate < state.dateFrom) return false;
    if (state.dateTo && orderDate > state.dateTo) return false;
  } else if (state.activeDate && orderDate !== state.activeDate) return false;
  if (state.status && state.status !== 'all' && !String(state.status).split(',').includes(String(order.status || ''))) return false;
  if (state.technician === 'unassigned' && readTechnician(order)) return false;
  if (state.technician && state.technician !== 'all' && state.technician !== 'unassigned' && readTechnician(order) !== String(state.technician)) return false;
  if (state.technicianIds && !String(state.technicianIds).split(',').includes(readTechnician(order))) return false;
  if (state.city && state.city !== 'all' && String(order.city || '') !== state.city) return false;
  if (state.cities && !String(state.cities).split(',').includes(String(order.cityCode || order.city || ''))) return false;
  if (state.sources && !String(state.sources).split(',').includes(String(order.orderSourceCode || order.source || ''))) return false;
  if (state.acTypes && !String(state.acTypes).split(',').includes(String(order.acType || ''))) return false;
  if (state.warehouseReceipt === 'received' && !order.warehouseReceivedAt) return false;
  if (state.warehouseReceipt === 'not_received' && order.warehouseReceivedAt) return false;
  if (state.slaRisk && !readSlaRisk(order)) return false;
  const search = safeText(state.search, 80).toLocaleLowerCase();
  if (search.length >= 2 && !readSearchText(order).includes(search)) return false;
  return true;
};

export function classifyTaskMutation(before, after, state = {}) {
  if (!isCompleteMutationRow(before) || !isCompleteMutationRow(after) || String(before.id) !== String(after.id)) {
    return 'uncertain';
  }
  const activeSort = SORT_VALUES.has(state.sortBy) ? state.sortBy : 'scheduledDate';
  if (!hasSortValue(before, activeSort) || !hasSortValue(after, activeSort)) return 'uncertain';
  if (!belongsToState(after, state)) return 'refetch';

  const membershipValues = (order) => [
    readOrderDate(order),
    String(order.status || ''),
    readTechnician(order),
    String(order.city || ''),
    readSlaRisk(order),
    safeText(state.search, 80).length >= 2 ? readSearchText(order) : '',
  ];
  if (JSON.stringify(membershipValues(before)) !== JSON.stringify(membershipValues(after))) return 'refetch';

  return String(sortValue(before, activeSort) ?? '') === String(sortValue(after, activeSort) ?? '') ? 'replace' : 'refetch';
}
