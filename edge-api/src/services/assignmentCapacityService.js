export function isAssignmentDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
export function normalizeAssignmentDistrict(value) {
  return String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}
export function isAssignmentCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}
function count(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  return isAssignmentCount(value) ? value : null;
}

// Snapshot rows are already rolled up from manager and member orders by the database.
// Never add member rows a second time here. Incomplete facts block every automatic decision.
export function readAssignmentCapacity(snapshot, { managerId, taskDate, cityCode, districtKey }) {
  if (!snapshot || !isAssignmentCount(snapshot.incompleteCount) || snapshot.incompleteCount !== 0
    || !Array.isArray(snapshot.loads)) return { error: 'CAPACITY_INCOMPLETE' };
  if (!isAssignmentDate(snapshot.dateFrom) || !isAssignmentDate(snapshot.dateTo)
    || snapshot.dateFrom > taskDate || snapshot.dateTo < taskDate
    || snapshot.dateTo < snapshot.dateFrom
    || (Date.parse(snapshot.dateTo) - Date.parse(snapshot.dateFrom)) / 86400000 > 30) {
    return { error: 'CAPACITY_DATE_RANGE' };
  }
  const global = { orders: 0, devices: 0 };
  const area = { orders: 0, devices: 0 };
  const seen = new Set();
  for (const row of snapshot.loads) {
    const id = count(row.manager_id);
    const orders = count(row.used_orders);
    const devices = count(row.used_devices);
    const key = JSON.stringify([id, row.task_date, row.city_code, row.district_key]);
    if (!id || orders === null || devices === null || !isAssignmentDate(row.task_date)
      || row.task_date < snapshot.dateFrom || row.task_date > snapshot.dateTo
      || typeof row.city_code !== 'string' || !row.city_code.trim()
      || typeof row.district_key !== 'string' || seen.has(key)) return { error: 'CAPACITY_INCOMPLETE' };
    seen.add(key);
    if (id !== managerId || row.task_date !== taskDate) continue;
    global.orders += orders; global.devices += devices;
    if (row.city_code === cityCode && (!districtKey || normalizeAssignmentDistrict(row.district_key) === districtKey)) {
      area.orders += orders; area.devices += devices;
    }
  }
  if (![global.orders,global.devices,area.orders,area.devices].every(isAssignmentCount)) return { error: 'CAPACITY_INCOMPLETE' };
  return { global, area };
}

export function projectAssignmentCapacity(before, limits, devices) {
  const valid = (entry) => entry && isAssignmentCount(entry.daily_orders) && isAssignmentCount(entry.daily_devices);
  if (!valid(limits.global) || !valid(limits.area)) return { error: 'INVALID_MANAGER_LIMITS' };
  const after = {
    global: { orders: before.global.orders + 1, devices: before.global.devices + devices },
    area: { orders: before.area.orders + 1, devices: before.area.devices + devices },
  };
  const reasonCodes = [];
  if (after.global.orders > limits.global.daily_orders || after.area.orders > limits.area.daily_orders) reasonCodes.push('DAILY_ORDER_LIMIT');
  if (after.global.devices > limits.global.daily_devices || after.area.devices > limits.area.daily_devices) reasonCodes.push('DAILY_DEVICE_LIMIT');
  if (reasonCodes.length) return { reasonCodes, after };
  const utilization = Math.max(after.global.orders / limits.global.daily_orders,
    after.global.devices / limits.global.daily_devices, after.area.orders / limits.area.daily_orders,
    after.area.devices / limits.area.daily_devices);
  return { after, reasonCodes, utilization };
}
