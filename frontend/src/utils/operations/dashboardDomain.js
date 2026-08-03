import {
  getOrderDeviceCount,
  isOrderClosedStatus,
  orderMatchesDailyTaskDate,
  todayString,
} from '../internalOrders';
import { normalizeTechnicianCoverageKey, technicianCoverageRegions } from '../technicianCoverage';

export const operationsRegions = technicianCoverageRegions;

export const getRegionByCity = (city) => {
  const cityKey = normalizeTechnicianCoverageKey(city);
  return operationsRegions.find((region) =>
    region.key === cityKey || region.cities.some((item) => normalizeTechnicianCoverageKey(item) === cityKey)
  ) || null;
};

export const getOrderRegionKey = (order = {}) => getRegionByCity(order.city)?.key || 'other';

export const compareOrdersByOperationsRegion = (left = {}, right = {}) => {
  const leftRegionIndex = operationsRegions.findIndex((region) => region.key === getOrderRegionKey(left));
  const rightRegionIndex = operationsRegions.findIndex((region) => region.key === getOrderRegionKey(right));
  const regionDiff = (leftRegionIndex === -1 ? 99 : leftRegionIndex) - (rightRegionIndex === -1 ? 99 : rightRegionIndex);
  if (regionDiff !== 0) return regionDiff;

  const leftRegion = getRegionByCity(left.city);
  const rightRegion = getRegionByCity(right.city);
  const leftCityKey = normalizeTechnicianCoverageKey(left.city);
  const rightCityKey = normalizeTechnicianCoverageKey(right.city);
  const leftCityIndex = leftRegion?.cities.findIndex((city) => normalizeTechnicianCoverageKey(city) === leftCityKey) ?? -1;
  const rightCityIndex = rightRegion?.cities.findIndex((city) => normalizeTechnicianCoverageKey(city) === rightCityKey) ?? -1;
  const cityDiff = (leftCityIndex === -1 ? 99 : leftCityIndex) - (rightCityIndex === -1 ? 99 : rightCityIndex);
  if (cityDiff !== 0) return cityDiff;

  return `${right.updatedAt || right.createdAt || ''}`.localeCompare(`${left.updatedAt || left.createdAt || ''}`);
};

export const shiftDateString = (value, amount) => {
  const source = value || todayString();
  const date = new Date(`${source}T12:00:00`);
  date.setDate(date.getDate() + amount);
  return date.toISOString().slice(0, 10);
};

export const buildCityInsights = (orders = [], todayDate, tomorrowDate) => {
  const grouped = new Map();
  orders.forEach((order) => {
    const city = String(order.city || '').trim() || 'غير محدد';
    const current = grouped.get(city) || { city, totalOrders: 0, activeOrders: 0, todayOrders: 0, tomorrowOrders: 0, totalDevices: 0 };
    current.totalOrders += 1;
    current.totalDevices += getOrderDeviceCount(order);
    if (!isOrderClosedStatus(order.status)) current.activeOrders += 1;
    if (orderMatchesDailyTaskDate(order, todayDate)) current.todayOrders += 1;
    if (orderMatchesDailyTaskDate(order, tomorrowDate)) current.tomorrowOrders += 1;
    grouped.set(city, current);
  });

  return [...grouped.values()].sort((left, right) =>
    right.totalOrders - left.totalOrders
    || right.totalDevices - left.totalDevices
    || `${left.city || ''}`.localeCompare(`${right.city || ''}`, 'ar')
  );
};
