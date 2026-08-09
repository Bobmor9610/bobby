import {
  getOrderDeliveryDate,
  getOrderDeviceCount,
  getOrderInstallationDate,
  getOrderPickupDate,
  getOrderSoId,
  getOrderTaskDate,
  getOrderWoId,
} from '../internalOrders';
import { doesTechnicianCoverCity, getTechnicianCoverageOption, normalizeTechnicianCoverageKey } from '../technicianCoverage';

export const technicianStatusOptions = [
  { value: 'available', ar: 'متاح', en: 'Available' },
  { value: 'busy', ar: 'مشغول', en: 'Busy' },
];

export const taskSort = (left, right) =>
  `${left.city || ''} ${left.district || ''} ${left.scheduledTime || ''}`.localeCompare(
    `${right.city || ''} ${right.district || ''} ${right.scheduledTime || ''}`,
    'ar'
  );

export const compareTasksForMobile = (left, right) => {
  const assignmentDiff = Number(Boolean(left.technicianId)) - Number(Boolean(right.technicianId));
  if (assignmentDiff !== 0) return assignmentDiff;
  const priorityDiff = Number(String(right.priority || '') === 'urgent') - Number(String(left.priority || '') === 'urgent');
  return priorityDiff !== 0 ? priorityDiff : taskSort(left, right);
};

export const getTeamLoadTone = (technician) => {
  const todayOrdersCount = Number(technician?.todayOrdersCount || 0);
  const activeOrdersCount = Number(technician?.activeOrdersCount || 0);
  const todayDevicesCount = Number(technician?.todayDevicesCount || 0);
  if (todayOrdersCount >= 6 || activeOrdersCount >= 12 || todayDevicesCount >= 18) return 'high';
  if (todayOrdersCount >= 3 || activeOrdersCount >= 6 || todayDevicesCount >= 9) return 'medium';
  return 'normal';
};

export const createTeamForm = () => ({
  firstName: '', lastName: '', email: '', phone: '', password: '', excelTechnicianCode: '',
  coverageKeys: ['riyadh'], notes: '', status: 'available', availabilityByCoverage: {},
});

export const normalizeTeamCapacityValue = (value) =>
  Math.max(0, Math.min(99, Number.parseInt(value, 10) || 0));

export const buildAvailabilityDraftForCoverage = (technician = {}, coverageKeys = []) => {
  const saved = technician?.coverageAvailability && typeof technician.coverageAvailability === 'object'
    ? technician.coverageAvailability
    : {};
  const statusAvailable = String(technician?.status || 'available') === 'available';

  return (coverageKeys || []).filter(Boolean).reduce((next, coverageKey) => {
    const entry = saved[coverageKey] || {};
    next[coverageKey] = {
      isAvailable: entry.isAvailable !== undefined ? Boolean(entry.isAvailable) : statusAvailable,
      dailyAcCapacity: normalizeTeamCapacityValue(entry.dailyAcCapacity ?? entry.capacity ?? 0),
    };
    return next;
  }, {});
};

export const normalizeAssignmentAreaKey = (value) =>
  String(value || '').trim().toLowerCase().normalize('NFKC').replace(/al[-\s]+/g, 'al')
    .replace(/^حي\s+/i, '').replace(/[^a-z0-9\u0600-\u06ff]+/g, '');

export const buildAssignmentDistrictKey = (city, district) => {
  const cityKey = normalizeAssignmentAreaKey(city);
  const districtKey = normalizeAssignmentAreaKey(district);
  return cityKey && districtKey ? `${cityKey}|${districtKey}` : '';
};

export const buildTechnicianAssignmentAreas = (technicians = [], orders = []) => {
  const areas = new Map();
  technicians.forEach((technician) =>
    areas.set(String(technician.id), {
      cities: new Set(),
      districts: new Set(),
      orders: [],
      loadByDate: new Map(),
      devicesByDate: new Map(),
    })
  );
  orders.forEach((order) => {
    const technicianId = String(order?.technicianId || '');
    if (!technicianId || !areas.has(technicianId)) return;
    const entry = areas.get(technicianId);
    const cityKey = normalizeAssignmentAreaKey(order.city);
    const districtKey = buildAssignmentDistrictKey(order.city, order.district);
    const taskDate = getOrderTaskDate(order);
    entry.orders.push(order);
    if (cityKey) entry.cities.add(cityKey);
    if (districtKey) entry.districts.add(districtKey);
    if (taskDate) {
      entry.loadByDate.set(taskDate, (entry.loadByDate.get(taskDate) || 0) + 1);
      entry.devicesByDate.set(taskDate, (entry.devicesByDate.get(taskDate) || 0) + getOrderDeviceCount(order));
    }
  });
  return areas;
};

export const getTechnicianCapacityForOrder = (technician = {}, order = {}) => {
  const coverageKeys = Array.isArray(technician.coverageKeys) ? technician.coverageKeys : [technician.zone].filter(Boolean);
  const coverageKey = coverageKeys.find((key) => doesTechnicianCoverCity(key, order.city)) || coverageKeys[0] || '';
  const availability = technician.coverageAvailability?.[coverageKey] || {};
  return {
    coverageKey,
    isAvailable: availability.isAvailable !== undefined
      ? Boolean(availability.isAvailable)
      : String(technician.status || 'available') === 'available',
    dailyAcCapacity: normalizeTeamCapacityValue(availability.dailyAcCapacity ?? availability.capacity ?? 0),
  };
};

export const suggestTechniciansForOrder = (order = {}, technicians = [], technicianAreas = new Map(), t = {}) => {
  const cityKey = normalizeAssignmentAreaKey(order.city);
  const districtKey = buildAssignmentDistrictKey(order.city, order.district);
  const taskDate = getOrderTaskDate(order);
  return technicians.map((technician) => {
    const data = technicianAreas.get(String(technician.id)) || {
      cities: new Set(),
      districts: new Set(),
      orders: [],
      loadByDate: new Map(),
      devicesByDate: new Map(),
    };
    const dateLoad = taskDate ? Number(data.loadByDate?.get(taskDate) || 0) : 0;
    const dateDevices = taskDate ? Number(data.devicesByDate?.get(taskDate) || 0) : 0;
    const orderDevices = getOrderDeviceCount(order);
    const capacity = getTechnicianCapacityForOrder(technician, order);
    const hasCapacityLimit = capacity.dailyAcCapacity > 0;
    const projectedDevices = dateDevices + orderDevices;
    const remainingCapacity = hasCapacityLimit ? capacity.dailyAcCapacity - dateDevices : Number.POSITIVE_INFINITY;
    const overloaded = hasCapacityLimit && projectedDevices > capacity.dailyAcCapacity;
    const sameDistrict = Boolean(districtKey && data.districts.has(districtKey));
    const sameCity = Boolean(
      cityKey &&
      (data.cities.has(cityKey) || doesTechnicianCoverCity(technician.coverageKeys || technician.zone, order.city))
    );
    const available = String(technician.status || 'available') === 'available' && capacity.isAvailable;
    let score = 0;
    const reasons = [];
    if (sameDistrict) { score += 50; reasons.push(t.assignmentSuggestionSameDistrict); }
    else if (sameCity) { score += 30; reasons.push(t.assignmentSuggestionSameCity); }
    else reasons.push(t.assignmentSuggestionDifferentArea);
    if (!data.orders.length) { score += 5; reasons.push(t.assignmentSuggestionNewTechnician); }
    if (available) score += 8;
    else score -= 20;
    if (hasCapacityLimit) {
      if (overloaded) {
        score -= 25 + Math.abs(remainingCapacity);
        reasons.push(t.assignmentSuggestionOverCapacity);
      } else {
        score += Math.min(12, Math.max(0, remainingCapacity));
        reasons.push(t.assignmentSuggestionWithinCapacity);
      }
    }
    score += Math.max(0, 12 - dateLoad * 2);
    return {
      technician,
      score,
      reasons,
      taskDate,
      dateLoad,
      dateDevices,
      dailyAcCapacity: capacity.dailyAcCapacity,
      overloaded,
      proximityRank: sameDistrict ? 0 : sameCity ? 1 : 2,
      available,
    };
  }).sort((left, right) =>
    left.proximityRank - right.proximityRank ||
    Number(left.overloaded) - Number(right.overloaded) ||
    Number(right.available) - Number(left.available) ||
    right.score - left.score ||
    left.dateLoad - right.dateLoad ||
    String(left.technician.name || '').localeCompare(String(right.technician.name || ''), 'ar')
  );
};

export const getOperationsOrderReference = (order) => getOrderWoId(order) || getOrderSoId(order) || '—';

export const isRegionalLeadTechnician = (technician = {}, getCoverageOption) => {
  const keys = Array.isArray(technician.coverageKeys) ? technician.coverageKeys : [technician.zone].filter(Boolean);
  return keys.some((key) => getCoverageOption(key)?.type === 'region');
};

export const buildAssignableTechniciansByCity = (orders = [], technicians = []) => {
  const result = new Map();
  orders.forEach((order) => {
    const cityKey = normalizeTechnicianCoverageKey(order.city) || String(order.city || '').trim();
    if (result.has(cityKey)) return;
    const eligible = technicians.filter((technician) =>
      doesTechnicianCoverCity(technician.coverageKeys || technician.zone, order.city)
    );
    const regionalLeads = eligible.filter((technician) =>
      isRegionalLeadTechnician(technician, getTechnicianCoverageOption)
    );
    result.set(cityKey, regionalLeads.length ? regionalLeads : eligible);
  });
  return result;
};

export const formatLastUpdatedAt = (date, lang) => {
  if (!date) return '—';
  try {
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-US', {
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleTimeString();
  }
};

export const getTaskDateReasonLabel = (order, t) => {
  const taskDate = getOrderTaskDate(order);
  if (!taskDate) return t.taskDateReasonCreated;
  if (String(order?.scheduledDate || '').slice(0, 10) === taskDate) return t.taskDateReasonScheduled;
  if (getOrderDeliveryDate(order) === taskDate) return t.taskDateReasonDelivery;
  if (getOrderInstallationDate(order) === taskDate) return t.taskDateReasonInstallation;
  if (getOrderPickupDate(order) === taskDate) return t.taskDateReasonPickup;
  if (String(order?.preferredDate || '').slice(0, 10) === taskDate) return t.taskDateReasonPreferred;
  return t.taskDateReasonCreated;
};

export const addDaysToDateString = (dateValue, days) => {
  const baseDate = new Date(`${String(dateValue || '').slice(0, 10)}T12:00:00`);
  if (Number.isNaN(baseDate.getTime())) return String(dateValue || '').slice(0, 10);
  baseDate.setDate(baseDate.getDate() + Number(days || 0));
  return baseDate.toISOString().slice(0, 10);
};

export const buildWorkspaceOrdersPageState = ({ pageSize, responsesByDate = {} } = {}) => {
  const boundedPageSize = Math.min(100, Math.max(1, Number(pageSize) || 40));
  const entries = Object.entries(responsesByDate || {});
  return {
    page: 1,
    pageSize: boundedPageSize,
    hasMore: entries.some(([, response]) => Boolean(response?.hasMore)),
    nextCursorByDate: Object.fromEntries(entries.map(([date, response]) => [date, response?.nextCursor || null])),
  };
};

export const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
