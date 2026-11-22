import {
  isAssignmentDate, isAssignmentCount, normalizeAssignmentDistrict,
  readAssignmentCapacity, projectAssignmentCapacity,
} from './assignmentCapacityService.js';

const positiveId = (value) => (typeof value === 'number' || (typeof value === 'string' && /^[1-9]\d*$/.test(value)))
  && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;

// Server-owned snapshots only. Pure proposal: no storage, clock, side effects or reservations.
export function evaluateAssignment({ order = {}, policySnapshot, managers = [], capacitySnapshot, cityResolver } = {}) {
  const version = policySnapshot?.version;
  let policyKey = null;
  const decision = (reasonCodes, extras = {}) => ({
    action: 'review', managerId: null, policyKey, policyVersion: version ?? null,
    reasonCodes, capacityBefore: null, capacityAfter: null, rejectedCandidates: [], ...extras,
  });
  if (!isAssignmentCount(version) || !Array.isArray(policySnapshot?.policies)
    || !Array.isArray(policySnapshot?.managerLimits)) return decision(['INVALID_POLICY_SNAPSHOT']);
  if (['completed','canceled'].includes(order.status)) return decision(['ORDER_INACTIVE']);
  if (order.technicianId || order.technician_id) return decision(['ORDER_ALREADY_ASSIGNED']);
  // These are business calendar dates, already interpreted in Asia/Riyadh by intake.
  // A timestamp or created_at is deliberately not a work date.
  if ((order.scheduled_date && order.scheduledDate && order.scheduled_date !== order.scheduledDate)
    || (order.preferred_date && order.preferredDate && order.preferred_date !== order.preferredDate)) return decision(['INVALID_TASK_DATE']);
  const taskDate = order.scheduled_date || order.scheduledDate || order.preferred_date || order.preferredDate || order.taskDate;
  if (!isAssignmentDate(taskDate) || (order.taskDate && order.taskDate !== taskDate)) return decision(['INVALID_TASK_DATE']);
  const deviceCount = order.deviceCount ?? order.ac_count;
  if ((order.deviceCount !== undefined && order.ac_count !== undefined && order.deviceCount !== order.ac_count)
    || !isAssignmentCount(deviceCount) || deviceCount === 0) return decision(['INVALID_DEVICE_COUNT']);
  const location = cityResolver?.resolveOrder(order);
  if (!location || location.action !== 'resolved') return decision([location?.reasonCode || 'CITY_UNKNOWN']);
  const cityCode = location.cityCode;
  const district = normalizeAssignmentDistrict(order.district);
  const geographic = policySnapshot.policies.filter((p) => p.city_code === cityCode
    && (!p.district_key || normalizeAssignmentDistrict(p.district_key) === district));
  if (geographic.some((p) => typeof p.enabled !== 'boolean' || !isAssignmentDate(p.valid_from)
    || !isAssignmentDate(p.valid_to) || p.valid_from > p.valid_to)) return decision(['INVALID_POLICY']);
  const current = geographic.filter((p) => p.valid_from <= taskDate && p.valid_to >= taskDate);
  // An explicit disabled district policy pauses that district; do not escape to a city policy.
  const specific = current.filter((p) => normalizeAssignmentDistrict(p.district_key) === district && p.district_key);
  const scope = specific.length ? specific : current.filter((p) => !p.district_key);
  if (scope.length > 1) return decision(['POLICY_CONFLICT']);
  const policy = scope[0];
  if (!policy) return decision(['NO_AREA_POLICY']);
  policyKey = policy.policy_key;
  if (typeof policyKey !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(policyKey)
    || typeof policy.district_key !== 'string') return decision(['INVALID_POLICY']);
  if (!policy.enabled) return decision(['AREA_POLICY_DISABLED']);
  if (!['balanced','priority'].includes(policy.strategy) || !['disabled','prefer','match_only'].includes(policy.excel_mode)
    || !['review','area_pool'].includes(policy.unmatched_action) || !Array.isArray(policy.managers)
    || policy.managers.some((m) => !positiveId(m.manager_id) || typeof m.enabled !== 'boolean'
      || !isAssignmentCount(m.priority) || m.priority > 1000)
    || new Set(policy.managers.map((m) => Number(m.manager_id))).size !== policy.managers.length) return decision(['INVALID_POLICY']);
  if (!Array.isArray(managers) || managers.some((m) => !positiveId(m.id))
    || new Set(managers.map((m) => Number(m.id))).size !== managers.length) return decision(['INVALID_MANAGER_FACTS']);
  if (policySnapshot.managerLimits.some((m) => !positiveId(m.manager_id))
    || new Set(policySnapshot.managerLimits.map((m) => Number(m.manager_id))).size !== policySnapshot.managerLimits.length) return decision(['INVALID_MANAGER_LIMITS']);
  const pool = policy.managers.filter((m) => m.enabled);
  const rejectedCandidates = [];
  let eligible = [];
  for (const member of [...pool].sort((a,b) => Number(a.manager_id)-Number(b.manager_id))) {
    const id = Number(member.manager_id);
    const manager = managers.find((m) => Number(m.id) === id);
    const reject = (reasonCodes) => rejectedCandidates.push({ managerId: id, reasonCodes });
    if (!manager || manager.teamRole !== 'manager' || manager.managerTechnicianId || manager.accountStatus !== 'active') {
      reject(['MANAGER_INELIGIBLE']); continue;
    }
    if (manager.status !== 'available') { reject(['MANAGER_UNAVAILABLE']); continue; }
    if (!Array.isArray(manager.coverageCityCodes) || !manager.coverageCityCodes.includes(cityCode)) {
      reject(['MANAGER_OUTSIDE_COVERAGE']); continue;
    }
    const before = readAssignmentCapacity(capacitySnapshot, {
      managerId: id, taskDate, cityCode, districtKey: normalizeAssignmentDistrict(policy.district_key),
    });
    if (before.error) return decision([before.error]);
    const limits = { global: policySnapshot.managerLimits.find((m) => Number(m.manager_id) === id), area: member };
    const projected = projectAssignmentCapacity(before, limits, deviceCount);
    if (projected.error) { reject([projected.error]); continue; }
    if (projected.reasonCodes.length) { reject(projected.reasonCodes); continue; }
    eligible.push({ id, priority: member.priority, utilization: projected.utilization, before, after: projected.after });
  }
  const excelId = positiveId(order.excelManagerId);
  if (policy.excel_mode !== 'disabled') {
    const matched = eligible.find((m) => m.id === excelId);
    if (policy.excel_mode === 'match_only') {
      if (matched) eligible = [matched];
      else if (policy.unmatched_action === 'review') return decision(['EXCEL_NO_ELIGIBLE_MATCH', ...new Set(rejectedCandidates.flatMap((m) => m.reasonCodes))], { rejectedCandidates });
    } else if (!pool.some((m) => Number(m.manager_id) === excelId) && policy.unmatched_action === 'review') {
      return decision(['EXCEL_NO_ELIGIBLE_MATCH'], { rejectedCandidates });
    }
  }
  eligible.sort((a,b) => {
    if (policy.excel_mode === 'prefer' && (a.id === excelId) !== (b.id === excelId)) return a.id === excelId ? -1 : 1;
    return (policy.strategy === 'priority' ? a.priority-b.priority : a.utilization-b.utilization) || a.id-b.id;
  });
  const winner = eligible[0];
  if (!winner) return decision(['NO_ELIGIBLE_MANAGER', ...new Set(rejectedCandidates.flatMap((m) => m.reasonCodes))], { rejectedCandidates });
  return decision([policy.strategy === 'priority' ? 'PRIORITY_SELECTION' : 'BALANCED_SELECTION',
    ...(policy.excel_mode !== 'disabled' && winner.id === excelId ? ['EXCEL_OPTION_MATCH'] : [])], {
    action: 'assign', managerId: winner.id, capacityBefore: winner.before, capacityAfter: winner.after,
    rejectedCandidates,
  });
}

// One bounded preview. These local projections are not persistent reservations.
// The commit phase must revalidate every decision against current database capacity.
export function previewAssignmentBatch({ orders, capacitySnapshot, ...context } = {}) {
  if (!Array.isArray(orders) || orders.length > 500 || orders.some((o) => !positiveId(o?.id))
    || new Set(orders.map((o) => Number(o.id))).size !== orders.length) {
    throw new TypeError('Preview requires at most 500 unique positive order IDs');
  }
  const projected = capacitySnapshot && {
    ...capacitySnapshot,
    loads: Array.isArray(capacitySnapshot.loads) ? capacitySnapshot.loads.map((r) => ({ ...r })) : capacitySnapshot.loads,
  };
  return [...orders].sort((a,b) => Number(a.id)-Number(b.id)).map((order) => {
    const result = evaluateAssignment({ ...context, order, capacitySnapshot: projected });
    if (result.action === 'assign') {
      const taskDate = order.scheduled_date || order.scheduledDate || order.preferred_date || order.preferredDate || order.taskDate;
      const cityCode = context.cityResolver.resolveOrder(order).cityCode;
      const district = normalizeAssignmentDistrict(order.district);
      const deviceCount = order.deviceCount ?? order.ac_count;
      const row = projected.loads.find((r) => Number(r.manager_id) === result.managerId
        && r.task_date === taskDate && r.city_code === cityCode
        && normalizeAssignmentDistrict(r.district_key) === district);
      if (row) {
        row.used_orders = Number(row.used_orders) + 1;
        row.used_devices = Number(row.used_devices) + deviceCount;
      } else projected.loads.push({
        manager_id: result.managerId, task_date: taskDate, city_code: cityCode,
        district_key: district, used_orders: 1, used_devices: deviceCount,
      });
    }
    return { orderId: Number(order.id), ...result };
  });
}
