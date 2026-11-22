import { getOperationalDate, nextDateString } from './internalOrders';

export const TECHNICIAN_ORDER_PAGE_SIZE = 50;

const clean = (value) => String(value ?? '').trim();
const SUPPORTED_SCOPES = new Set(['today', 'tomorrow', 'week', 'custom']);

export function parseTechnicianOrderUrlQuery(search = '') {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  const scope = clean(params.get('scope'));
  const technicianId = clean(params.get('technicianId'));
  const date = clean(params.get('date'));
  const parsed = {
    scope: SUPPORTED_SCOPES.has(scope) ? scope : '',
    technicianId: /^\d+$/.test(technicianId) ? technicianId : '',
  };
  if (scope === 'custom') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ...parsed, scope: 'today' };
    parsed.customDate = date;
  }
  return parsed;
}

const addDays = (date, days) => {
  let value = date;
  for (let index = 0; index < days; index += 1) value = nextDateString(value);
  return value;
};

export const createTechnicianOrderQuery = (overrides = {}) => ({
  page: 1,
  pageSize: TECHNICIAN_ORDER_PAGE_SIZE,
  search: '', source: '', status: '', technicianId: '', assignmentState: '',
  technicianIds: '', city: '', cities: '', district: '', acTypes: '', warehouseReceipt: '', dateFrom: '', dateTo: '', workQueue: '',
  operationalDate: getOperationalDate(), slaRisk: '', scope: '', customDate: '',
  ...overrides,
});

export function buildTechnicianOrderParams(query = {}) {
  const operationalDate = clean(query.operationalDate) || getOperationalDate();
  const scope = clean(query.scope);
  let dateFrom = clean(query.dateFrom);
  let dateTo = clean(query.dateTo);
  if (scope === 'today') dateFrom = dateTo = operationalDate;
  if (scope === 'tomorrow') dateFrom = dateTo = nextDateString(operationalDate);
  if (scope === 'week') {
    dateFrom = operationalDate;
    dateTo = addDays(operationalDate, 6);
  }
  if (scope === 'custom') dateFrom = dateTo = clean(query.customDate);
  const params = {
    page: Math.max(1, Number(query.page) || 1),
    pageSize: TECHNICIAN_ORDER_PAGE_SIZE,
    search: clean(query.search), source: clean(query.source), status: clean(query.status),
    technicianId: clean(query.technicianId), assignmentState: clean(query.assignmentState),
    technicianIds: clean(query.technicianIds), city: clean(query.city), cities: clean(query.cities),
    district: clean(query.district), acTypes: clean(query.acTypes), warehouseReceipt: clean(query.warehouseReceipt), dateFrom, dateTo,
    workQueue: clean(query.workQueue), operationalDate, slaRisk: query.slaRisk === true || clean(query.slaRisk) === 'true' ? 'true' : '',
  };
  return Object.fromEntries(Object.entries(params).filter(([, value]) => value !== ''));
}

export const getTechnicianOrderQueryKey = (query) => JSON.stringify(buildTechnicianOrderParams(query));

export function queryForTechnicianSection(section, operationalDate = getOperationalDate()) {
  const base = createTechnicianOrderQuery({ operationalDate });
  if (['today', 'tomorrow', 'week'].includes(section)) return { ...base, scope: section };
  if (section === 'closure') return { ...base, workQueue: 'closure' };
  if (section === 'follow-up') return { ...base, workQueue: 'follow-up' };
  if (section === 'completed') return { ...base, workQueue: 'completed', status: 'completed' };
  if (section === 'returns') return { ...base, workQueue: 'returns' };
  return { ...base, workQueue: 'active' };
}

export const submitTechnicianOrderQuery = (draft, patch = {}) => ({ ...draft, ...patch, page: 1, pageSize: TECHNICIAN_ORDER_PAGE_SIZE });

// Use submitted server filters, not the currently selected UI tab's label.
export function getTechnicianExportFileDate(query, fallbackDate) {
  const { dateFrom, dateTo } = buildTechnicianOrderParams(query);
  if (dateFrom && dateTo && dateFrom !== dateTo) return `${dateFrom}-to-${dateTo}`;
  return dateFrom || dateTo || fallbackDate;
}
