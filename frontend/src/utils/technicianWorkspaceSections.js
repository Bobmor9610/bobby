import { getOrderDeviceCount, getOrderTaskDate, nextDateString } from './internalOrders';

// `/technician?scope=*` is the canonical URL for the dated task pages; the
// sidebar, the in-page tabs and the page heading all resolve through here.
const SCOPE_SECTIONS = Object.freeze({ today: 'today', custom: 'today', tomorrow: 'tomorrow', week: 'week' });
export const TECHNICIAN_SCOPE_SECTION_KEYS = Object.freeze(['today', 'tomorrow', 'week']);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const WEEK_LENGTH = 7;

export const isTechnicianScopeSection = (sectionKey) => TECHNICIAN_SCOPE_SECTION_KEYS.includes(sectionKey);

export function resolveTechnicianRouteSection(requestedSectionKey = '', search = '') {
  const requested = String(requestedSectionKey || '').trim();
  if (requested) return requested;
  const scope = new URLSearchParams(String(search || '').replace(/^\?/, '')).get('scope');
  return SCOPE_SECTIONS[String(scope || '').trim()] || '';
}

export const addTechnicianDays = (date, days) => {
  let value = date;
  for (let index = 0; index < days; index += 1) value = nextDateString(value);
  return value;
};

export function getTechnicianScopeRange(sectionKey, operationalDate, customDate = '') {
  if (sectionKey === 'today') {
    const date = DATE_PATTERN.test(String(customDate || '')) ? customDate : operationalDate;
    return { from: date, to: date, isOperationalDay: date === operationalDate };
  }
  if (sectionKey === 'tomorrow') {
    const date = nextDateString(operationalDate);
    return { from: date, to: date, isOperationalDay: false };
  }
  if (sectionKey === 'week') {
    return { from: operationalDate, to: addTechnicianDays(operationalDate, WEEK_LENGTH - 1), isOperationalDay: false };
  }
  return null;
}

export function buildTechnicianDayPath(date, operationalDate) {
  const normalized = String(date || '').trim();
  if (!DATE_PATTERN.test(normalized) || normalized === operationalDate) return '/technician?scope=today';
  if (normalized === nextDateString(operationalDate)) return '/technician?scope=tomorrow';
  return `/technician?scope=custom&date=${normalized}`;
}

export function formatTechnicianScopeDate(date, lang = 'ar') {
  if (!DATE_PATTERN.test(String(date || ''))) return '';
  try {
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      calendar: 'gregory',
      numberingSystem: 'latn',
      timeZone: 'UTC',
    }).format(new Date(`${date}T00:00:00Z`));
  } catch {
    return date;
  }
}

const status = (order) => String(order?.status || '').trim();
const hasCoordinatedSlot = (order) => Boolean(String(order?.scheduledTime || '').trim());
const isUndistributed = (order) => !String(order?.technicianId ?? '').trim();

// Match the API pending_distribution queue: orders still assigned to the
// manager await distribution. Null assignments remain a separate state.
export function summarizeTechnicianScopeOrders(orders = [], managerTechnicianId = null) {
  return orders.reduce(
    (summary, order) => ({
      orders: summary.orders + 1,
      devices: summary.devices + (Number(getOrderDeviceCount(order)) || 0),
      inTransit: summary.inTransit + (status(order) === 'in_transit' ? 1 : 0),
      coordinated: summary.coordinated + (hasCoordinatedSlot(order) ? 1 : 0),
      notCoordinated: summary.notCoordinated + (hasCoordinatedSlot(order) ? 0 : 1),
      warehouseNotReceived: summary.warehouseNotReceived + (order?.warehouseReceivedAt ? 0 : 1),
      pendingDistribution: summary.pendingDistribution + (managerTechnicianId != null && String(order?.technicianId ?? '') === String(managerTechnicianId) ? 1 : 0),
    }),
    { orders: 0, devices: 0, inTransit: 0, coordinated: 0, notCoordinated: 0, warehouseNotReceived: 0, pendingDistribution: 0 }
  );
}

// Load per team member for the orders currently loaded in the section. Members
// with no orders stay visible so the manager can see who still has capacity.
export function buildTechnicianTeamLoad(orders = [], technicians = []) {
  const rows = new Map();
  technicians.filter(Boolean).forEach((technician) => {
    rows.set(String(technician.id), { id: String(technician.id), name: technician.name || '—', orders: 0, devices: 0, inTransit: 0 });
  });
  orders.forEach((order) => {
    if (isUndistributed(order)) return;
    const id = String(order.technicianId);
    const row = rows.get(id) || { id, name: order.technicianName || '—', orders: 0, devices: 0, inTransit: 0 };
    row.orders += 1;
    row.devices += Number(getOrderDeviceCount(order)) || 0;
    if (status(order) === 'in_transit') row.inTransit += 1;
    rows.set(id, row);
  });
  return Array.from(rows.values());
}

export function buildTechnicianWeekDays(orders = [], fromDate, days = WEEK_LENGTH) {
  const buckets = [];
  let date = fromDate;
  for (let index = 0; index < days; index += 1) {
    buckets.push({ date, orders: 0, devices: 0 });
    date = nextDateString(date);
  }
  const byDate = new Map(buckets.map((bucket) => [bucket.date, bucket]));
  let undated = 0;
  orders.forEach((order) => {
    const bucket = byDate.get(getOrderTaskDate(order));
    if (!bucket) {
      undated += 1;
      return;
    }
    bucket.orders += 1;
    bucket.devices += Number(getOrderDeviceCount(order)) || 0;
  });
  return { days: buckets, undated };
}

export function groupTechnicianOrdersByTaskDate(orders = []) {
  const groups = new Map();
  orders.forEach((order) => {
    const date = getOrderTaskDate(order) || '';
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(order);
  });
  return Array.from(groups.entries())
    .sort(([left], [right]) => (left || '9999').localeCompare(right || '9999'))
    .map(([date, items]) => ({ date, orders: items }));
}
