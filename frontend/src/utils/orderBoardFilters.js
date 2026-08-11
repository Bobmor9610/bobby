import {
  getOrderAreaCode,
  getOrderAreaName,
  getOrderCourier,
  getOrderExceedSLA,
  getOrderExternalStatus,
  getOrderSoId,
  getOrderServiceType,
  getOrderTaskDate,
  getOrderTechCode,
  getOrderTechId,
  getOrderTechShortName,
  getOrderWithinSLA,
  getOrderWoId,
  isOrderOpenReturn,
  orderMatchesDailyTaskDate,
  orderMatchesSearchQuery,
} from './internalOrders';
import {
  getTechnicianCoverageLabel,
  normalizeTechnicianCoverageKey,
} from './technicianCoverage';

export const createOrderBoardFilters = () => ({
  date: 'all',
  search: '',
  status: 'all',
  returnSla: 'all',
  quickView: 'all',
  city: 'all',
  district: 'all',
  technician: 'all',
  assignment: 'all',
  serviceType: 'all',
  source: 'all',
  priority: 'all',
  photos: 'all',
  area: 'all',
  courier: 'all',
  sla: 'all',
});

const uniqueSorted = (items = []) =>
  Array.from(new Set(items.map((item) => String(item || '').trim()).filter(Boolean))).sort((left, right) =>
    left.localeCompare(right, 'ar')
  );

const getOrderCityFilterValue = (order = {}) => normalizeTechnicianCoverageKey(order.city) || String(order.city || '').trim();

const buildCityFilterOptions = (orders = []) => {
  const byValue = new Map();
  (orders || []).forEach((order) => {
    const value = getOrderCityFilterValue(order);
    if (!value || byValue.has(value)) return;
    const label = getTechnicianCoverageLabel(value, 'ar') || String(order.city || '').trim() || value;
    byValue.set(value, { value, label });
  });
  return Array.from(byValue.values()).sort((left, right) => left.label.localeCompare(right.label, 'ar'));
};

export const getOrderTechnicianFilterValue = (order = {}) =>
  order.technicianName || getOrderTechShortName(order) || getOrderTechCode(order) || getOrderTechId(order) || '';

export const getOrderAreaFilterValue = (order = {}) => getOrderAreaCode(order) || getOrderAreaName(order) || '';

export const getOrderSourceFilterValue = (order = {}) =>
  String(order.sourceChannel || order.source || order.importSource || order.import_source || '').trim();

export const getOrderProofPhotoCount = (order = {}) => {
  const attachedPhotos = Array.isArray(order.photos) ? order.photos.length : 0;
  const reportedPhotos = Number(order.photoCount || order.photosCount || order.proofPhotoCount) || 0;
  return Math.max(0, attachedPhotos, reportedPhotos);
};

export const orderMatchesBoardSearch = (order = {}, query = '') => {
  const search = String(query || '').trim().toLowerCase();
  if (!search) {
    return true;
  }

  if (orderMatchesSearchQuery(order, search)) {
    return true;
  }

  return [
    getOrderSoId(order),
    getOrderWoId(order),
    order.requestNumber,
    order.customerName,
    order.phone,
    order.whatsappPhone,
    order.city,
    order.district,
    getOrderExternalStatus(order),
    getOrderTechId(order),
    getOrderTechCode(order),
    getOrderAreaCode(order),
    getOrderAreaName(order),
    getOrderTechShortName(order),
    getOrderCourier(order),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .includes(search);
};

export const buildOrderFilterOptions = (orders = [], filters = {}) => {
  const selectedCity = String(filters.city || 'all');
  const cityScopedOrders =
    selectedCity === 'all' ? orders : orders.filter((order) => getOrderCityFilterValue(order) === selectedCity);

  return {
    cities: buildCityFilterOptions(orders),
    districts: uniqueSorted(cityScopedOrders.map((order) => order.district)),
    statuses: uniqueSorted(orders.map((order) => getOrderExternalStatus(order) || order.status)),
    technicians: uniqueSorted(orders.map((order) => getOrderTechnicianFilterValue(order))),
    areas: uniqueSorted(orders.map((order) => getOrderAreaFilterValue(order))),
    couriers: uniqueSorted(orders.map((order) => getOrderCourier(order))),
    sources: uniqueSorted(orders.map((order) => getOrderSourceFilterValue(order))),
  };
};

export const applyOrderBoardFilters = (orders = [], filters = {}, options = {}) => {
  const operationalDate = String(options.operationalDate || '').slice(0, 10);
  const tomorrowDate = String(options.tomorrowDate || '').slice(0, 10);

  return (Array.isArray(orders) ? orders : []).filter((order) => {
    if (filters.date !== 'all' && getOrderTaskDate(order) !== filters.date) {
      return false;
    }

    if (filters.status !== 'all' && String(getOrderExternalStatus(order) || order.status || '') !== filters.status) {
      return false;
    }

    if (filters.city !== 'all' && getOrderCityFilterValue(order) !== filters.city) {
      return false;
    }

    if (filters.district !== 'all' && String(order.district || '') !== filters.district) {
      return false;
    }

    const technicianValue = getOrderTechnicianFilterValue(order);
    if (filters.technician !== 'all' && String(technicianValue) !== filters.technician) {
      return false;
    }

    if (filters.assignment === 'assigned' && !String(order.technicianId || '').trim()) {
      return false;
    }

    if (filters.assignment === 'unassigned' && String(order.technicianId || '').trim()) {
      return false;
    }

    if (filters.serviceType !== 'all' && getOrderServiceType(order) !== filters.serviceType) {
      return false;
    }

    if (filters.source !== 'all' && getOrderSourceFilterValue(order) !== filters.source) {
      return false;
    }

    if (filters.priority !== 'all' && String(order.priority || 'normal').trim().toLowerCase() !== filters.priority) {
      return false;
    }

    const proofPhotoCount = getOrderProofPhotoCount(order);
    if (filters.photos === 'with' && proofPhotoCount === 0) {
      return false;
    }

    if (filters.photos === 'without' && proofPhotoCount > 0) {
      return false;
    }

    const areaValue = getOrderAreaFilterValue(order);
    if (filters.area !== 'all' && String(areaValue) !== filters.area) {
      return false;
    }

    if (filters.courier !== 'all' && getOrderCourier(order) !== filters.courier) {
      return false;
    }

    if (filters.sla === 'within' && getOrderWithinSLA(order) !== 'Yes') {
      return false;
    }

    if (filters.sla === 'exceed' && getOrderExceedSLA(order) !== 'Yes') {
      return false;
    }

    if (filters.returnSla === 'open' && !isOrderOpenReturn(order)) {
      return false;
    }

    if (filters.quickView === 'remainingToday') {
      if (!orderMatchesDailyTaskDate(order, operationalDate) || ['completed', 'canceled'].includes(String(order.status || '').trim())) {
        return false;
      }
    }

    if (filters.quickView === 'completedToday') {
      if (!orderMatchesDailyTaskDate(order, operationalDate) || String(order.status || '').trim() !== 'completed') {
        return false;
      }
    }

    if (filters.quickView === 'unassigned') {
      const matchesTodayOrTomorrow =
        orderMatchesDailyTaskDate(order, operationalDate) || orderMatchesDailyTaskDate(order, tomorrowDate);
      if (!matchesTodayOrTomorrow || order.technicianId) {
        return false;
      }
    }

    if (filters.quickView === 'urgentToday') {
      if (
        !orderMatchesDailyTaskDate(order, operationalDate) ||
        String(order.priority || '').trim() !== 'urgent' ||
        ['completed', 'canceled'].includes(String(order.status || '').trim())
      ) {
        return false;
      }
    }

    if (filters.quickView === 'inTransitToday') {
      if (!orderMatchesDailyTaskDate(order, operationalDate) || String(order.status || '').trim() !== 'in_transit') {
        return false;
      }
    }

    if (filters.quickView === 'schedulingGaps') {
      const matchesTodayOrTomorrow =
        orderMatchesDailyTaskDate(order, operationalDate) || orderMatchesDailyTaskDate(order, tomorrowDate);
      if (
        !matchesTodayOrTomorrow ||
        String(order.scheduledDate || '').trim() ||
        ['completed', 'canceled'].includes(String(order.status || '').trim())
      ) {
        return false;
      }
    }

    return orderMatchesBoardSearch(order, filters.search);
  });
};

export const isCoverageAssignmentSource = (source = '') =>
  ['coverage', 'coverage_exact', 'coverage_nearby', 'coverage_city'].includes(String(source || '').trim());

export const getAssignmentSourceLabel = (source = '', labels = {}) => {
  const normalized = String(source || '').trim();
  if (normalized === 'excel_code') {
    return labels.excelCode || labels.assignmentFromExcel || 'Excel code';
  }
  if (normalized === 'coverage_exact') {
    return labels.coverageExact || labels.exactDistrict || 'Same district';
  }
  if (normalized === 'coverage_nearby') {
    return labels.coverageNearby || labels.nearbyDistrict || 'Nearby district';
  }
  if (normalized === 'coverage_city' || normalized === 'coverage') {
    return labels.coverageCity || labels.assignmentFromCoverage || 'City coverage';
  }
  if (normalized === 'manual') {
    return labels.assignmentManual || 'Manual assignment';
  }
  return labels.assignmentManual || 'Manual assignment';
};
