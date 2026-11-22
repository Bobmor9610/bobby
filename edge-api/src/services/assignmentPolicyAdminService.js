import { AUDIT_EVENT_TYPES } from './auditService.js';
import { isAssignmentDate } from './assignmentCapacityService.js';

// Reads and saves area policies for the assignments section. Saving a policy never
// runs or enables the engine; the policy flags and the database guard stay separate.
const ROLES = ['admin', 'operations_manager'];
const POLICY_KEYS = ['policyKey', 'cityCode', 'districtKey', 'validFrom', 'validTo', 'enabled', 'strategy', 'excelMode', 'unmatchedAction'];
const MANAGER_KEYS = ['managerId', 'enabled', 'dailyOrders', 'dailyDevices', 'priority'];
const LIMIT_KEYS = ['managerId', 'dailyOrders', 'dailyDevices'];
const STRATEGIES = ['balanced', 'priority'];
const EXCEL_MODES = ['disabled', 'prefer', 'match_only'];
const UNMATCHED_ACTIONS = ['review', 'area_pool'];

// Stable codes for the database rejections the editor can show next to the fields.
const DATABASE_REJECTIONS = [
  ['Overlapping area policy', 'ASSIGNMENT_POLICY_OVERLAP'],
  ['Enabled policy requires an enabled manager', 'ASSIGNMENT_POLICY_MANAGER_REQUIRED'],
  ['Active canonical city required', 'ASSIGNMENT_POLICY_CITY_INVALID'],
  ['Active top-level managers required', 'ASSIGNMENT_POLICY_MANAGER_INVALID'],
  ['Global manager limits required', 'ASSIGNMENT_POLICY_LIMITS_REQUIRED'],
  ['Limits may only change managers in this policy', 'ASSIGNMENT_POLICY_LIMITS_SCOPE'],
  ['Policy catalog limit reached', 'ASSIGNMENT_POLICY_CATALOG_FULL'],
];

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const hasOnlyKeys = (value, keys) => isPlainObject(value) && Object.keys(value).every((key) => keys.includes(key));
const isIntegerBetween = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const isManagerId = (value) => Number.isSafeInteger(value) && value > 0;

function isTopLevelManager(manager) {
  return manager?.teamRole === 'manager' && !manager.managerTechnicianId;
}

export function validateAssignmentPolicyCommand(body) {
  if (!hasOnlyKeys(body, ['expectedVersion', 'reason', 'policy', 'managers', 'managerLimits'])) return 'INVALID_POLICY_COMMAND';
  const { expectedVersion, reason, policy, managers, managerLimits } = body;
  if (!isIntegerBetween(expectedVersion, 0, Number.MAX_SAFE_INTEGER)) return 'INVALID_POLICY_VERSION';
  if (typeof reason !== 'string' || reason.trim().length < 1 || reason.trim().length > 500) return 'POLICY_REASON_REQUIRED';
  if (!hasOnlyKeys(policy, POLICY_KEYS) || POLICY_KEYS.some((key) => policy[key] === undefined)) return 'INVALID_POLICY';
  if (typeof policy.policyKey !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(policy.policyKey)) return 'INVALID_POLICY_KEY';
  if (typeof policy.cityCode !== 'string' || !/^[a-z0-9][a-z0-9_:-]{0,63}$/.test(policy.cityCode)) return 'ASSIGNMENT_POLICY_CITY_INVALID';
  if (typeof policy.districtKey !== 'string' || policy.districtKey !== policy.districtKey.trim() || policy.districtKey.length > 120) {
    return 'INVALID_POLICY_DISTRICT';
  }
  if (!isAssignmentDate(policy.validFrom) || !isAssignmentDate(policy.validTo) || policy.validTo < policy.validFrom) return 'INVALID_POLICY_PERIOD';
  if (typeof policy.enabled !== 'boolean' || !STRATEGIES.includes(policy.strategy)
    || !EXCEL_MODES.includes(policy.excelMode) || !UNMATCHED_ACTIONS.includes(policy.unmatchedAction)) return 'INVALID_POLICY';
  if (!Array.isArray(managers) || managers.length < 1 || managers.length > 100) return 'INVALID_MANAGER_COUNT';
  if (!Array.isArray(managerLimits) || managerLimits.length < 1 || managerLimits.length > 100) return 'ASSIGNMENT_POLICY_LIMITS_REQUIRED';
  const managerIds = new Set();
  for (const manager of managers) {
    if (!hasOnlyKeys(manager, MANAGER_KEYS) || !isManagerId(manager.managerId) || typeof manager.enabled !== 'boolean'
      || !isIntegerBetween(manager.dailyOrders, 0, 10000) || !isIntegerBetween(manager.dailyDevices, 0, 100000)
      || !isIntegerBetween(manager.priority, 0, 1000)) return 'INVALID_POLICY_MANAGER';
    if (managerIds.has(manager.managerId)) return 'DUPLICATE_POLICY_MANAGER';
    managerIds.add(manager.managerId);
  }
  const limitIds = new Set();
  for (const limit of managerLimits) {
    if (!hasOnlyKeys(limit, LIMIT_KEYS) || !isManagerId(limit.managerId)
      || !isIntegerBetween(limit.dailyOrders, 0, 10000) || !isIntegerBetween(limit.dailyDevices, 0, 100000)) return 'INVALID_MANAGER_LIMIT';
    if (!managerIds.has(limit.managerId)) return 'ASSIGNMENT_POLICY_LIMITS_SCOPE';
    limitIds.add(limit.managerId);
  }
  if ([...managerIds].some((id) => !limitIds.has(id))) return 'ASSIGNMENT_POLICY_LIMITS_REQUIRED';
  if (policy.enabled && !managers.some((manager) => manager.enabled)) return 'ASSIGNMENT_POLICY_MANAGER_REQUIRED';
  return '';
}

// Per-manager usage for one day, summed across areas, plus the per-area split the editor shows.
export function summarizeManagerLoads(loads = [], date = '') {
  const byManager = new Map();
  for (const load of Array.isArray(loads) ? loads : []) {
    if (String(load?.task_date || '').slice(0, 10) !== date) continue;
    const managerId = Number(load.manager_id);
    const entry = byManager.get(managerId) || { managerId, usedOrders: 0, usedDevices: 0, areas: [] };
    const usedOrders = Number(load.used_orders) || 0;
    const usedDevices = Number(load.used_devices) || 0;
    entry.usedOrders += usedOrders;
    entry.usedDevices += usedDevices;
    entry.areas.push({ cityCode: String(load.city_code || ''), districtKey: String(load.district_key || ''), usedOrders, usedDevices });
    byManager.set(managerId, entry);
  }
  return [...byManager.values()].sort((left, right) => left.managerId - right.managerId);
}

function readDatabaseRejection(error) {
  const message = String(error?.message || '');
  const match = DATABASE_REJECTIONS.find(([text]) => message.includes(text));
  if (match) return { status: 422, code: match[1] };
  if (String(error?.code || '') === '42501') return { status: 403, code: 'ASSIGNMENT_ACCESS_DENIED' };
  if (['22023', '23514', '23503', '23505'].includes(String(error?.code || ''))) return { status: 422, code: 'INVALID_POLICY' };
  return null;
}

// One row per automation run with counts summed from its committed pages only.
export function summarizeAutomationRuns({ runs = [], pages = [] } = {}) {
  const totals = new Map();
  for (const page of Array.isArray(pages) ? pages : []) {
    const entry = totals.get(page.run_id) || { scannedCount: 0, assignedCount: 0, reviewCount: 0, conflictPages: 0 };
    if (page.status === 'committed') {
      entry.scannedCount += Number(page.scanned) || 0;
      entry.reviewCount += Number(page.review) || 0;
      entry.assignedCount += Array.isArray(page.assignments) ? page.assignments.length : 0;
    } else if (page.status === 'conflict') {
      entry.conflictPages += 1;
    }
    totals.set(page.run_id, entry);
  }
  return (Array.isArray(runs) ? runs : []).map((run) => ({
    id: String(run.id),
    trigger: String(run.trigger_kind || ''),
    status: String(run.status || ''),
    dateFrom: String(run.date_from || ''),
    dateTo: String(run.date_to || ''),
    pageCount: Number(run.page_count) || 0,
    attemptCount: Number(run.attempt_count) || 0,
    createdAt: run.created_at || null,
    completedAt: run.completed_at || null,
    lastError: String(run.last_error || ''),
    ...(totals.get(run.id) || { scannedCount: 0, assignedCount: 0, reviewCount: 0, conflictPages: 0 }),
  }));
}

export function createAssignmentPolicyAdminService(deps) {
  const { getDatabase, requireRoles, readJson, json, writeAuditLog } = deps;

  async function access(request, env) {
    const actor = await requireRoles(request, env, ROLES);
    const actorId = Number(actor?.sub ?? actor?.id);
    if (!actor || !ROLES.includes(actor.role) || !Number.isSafeInteger(actorId) || actorId <= 0
      || (actor.sub !== undefined && actor.id !== undefined && Number(actor.sub) !== Number(actor.id))) {
      return { response: json({ code: 'ASSIGNMENT_ACCESS_DENIED' }, 403, request, env) };
    }
    const db = getDatabase(env);
    if (!db?.assignmentPolicies || !db?.referenceCatalogs) {
      return { response: json({ code: 'ASSIGNMENT_POLICY_STORE_REQUIRED' }, 503, request, env) };
    }
    return { actor, actorUserId: actorId, db };
  }

  async function read(request, env, url) {
    const auth = await access(request, env);
    if (auth.response) return auth.response;
    const date = String(url.searchParams.get('date') || '').trim();
    if (!isAssignmentDate(date)) return json({ code: 'INVALID_ASSIGNMENT_DATE' }, 400, request, env);
    const store = auth.db.assignmentPolicies;
    const [catalog, snapshot, managers, capacity] = await Promise.all([
      auth.db.referenceCatalogs.listActive(),
      store.readSnapshot(),
      store.readManagerFacts(),
      store.readCapacitySnapshot({ dateFrom: date, dateTo: date }),
    ]);
    if (!snapshot || !Number.isSafeInteger(snapshot.version) || !Array.isArray(managers) || !Array.isArray(catalog?.cities)) {
      throw new Error('Assignment policy context is incomplete');
    }
    return json({
      version: snapshot.version,
      writeGuardEnabled: snapshot.writeGuardEnabled === true,
      policies: Array.isArray(snapshot.policies) ? snapshot.policies : [],
      managerLimits: Array.isArray(snapshot.managerLimits) ? snapshot.managerLimits : [],
      managers: managers.filter(isTopLevelManager).map((manager) => ({
        id: Number(manager.id),
        name: String(manager.name || ''),
        accountStatus: String(manager.accountStatus || ''),
        status: String(manager.status || ''),
        coverageCityCodes: Array.isArray(manager.coverageCityCodes) ? manager.coverageCityCodes : [],
      })),
      cities: catalog.cities.map((city) => ({ code: city.code, nameAr: city.nameAr || '', nameEn: city.nameEn || '' })),
      capacity: {
        date,
        loads: summarizeManagerLoads(capacity?.loads, date),
        incompleteCount: Number(capacity?.incompleteCount) || 0,
      },
      engine: {
        httpEnabled: env.ASSIGNMENT_POLICY_HTTP_ENABLED === 'true',
        writesEnabled: env.ASSIGNMENT_POLICY_WRITES_ENABLED === 'true',
      },
    }, 200, request, env);
  }

  async function save(request, env) {
    const auth = await access(request, env);
    if (auth.response) return auth.response;
    const body = await readJson(request);
    const invalid = validateAssignmentPolicyCommand(body);
    if (invalid) return json({ code: invalid }, 422, request, env);

    const managers = await auth.db.assignmentPolicies.readManagerFacts();
    if (!Array.isArray(managers)) throw new Error('Assignment manager facts are unavailable');
    const managersById = new Map(managers.map((manager) => [Number(manager.id), manager]));
    for (const entry of body.managers) {
      const manager = managersById.get(entry.managerId);
      if (!isTopLevelManager(manager) || manager.accountStatus !== 'active') {
        return json({ code: 'ASSIGNMENT_POLICY_MANAGER_INVALID', managerId: entry.managerId }, 422, request, env);
      }
      // Choosing a manager never widens coverage: an enabled link must already cover the city.
      if (entry.enabled && !(manager.coverageCityCodes || []).includes(body.policy.cityCode)) {
        return json({ code: 'MANAGER_NOT_COVERING_CITY', managerId: entry.managerId }, 422, request, env);
      }
    }

    let saved;
    try {
      saved = await auth.db.assignmentPolicies.saveAreaPolicy({
        expectedVersion: body.expectedVersion,
        actorUserId: auth.actorUserId,
        reason: body.reason.trim(),
        policy: {
          policy_key: body.policy.policyKey,
          city_code: body.policy.cityCode,
          district_key: body.policy.districtKey,
          valid_from: body.policy.validFrom,
          valid_to: body.policy.validTo,
          enabled: body.policy.enabled,
          strategy: body.policy.strategy,
          excel_mode: body.policy.excelMode,
          unmatched_action: body.policy.unmatchedAction,
        },
        managers: body.managers.map((manager) => ({
          manager_id: manager.managerId,
          enabled: manager.enabled,
          daily_orders: manager.dailyOrders,
          daily_devices: manager.dailyDevices,
          priority: manager.priority,
        })),
        managerLimits: body.managerLimits.map((limit) => ({
          manager_id: limit.managerId,
          daily_orders: limit.dailyOrders,
          daily_devices: limit.dailyDevices,
        })),
      });
    } catch (error) {
      const rejection = readDatabaseRejection(error);
      if (!rejection) throw error;
      return json({ code: rejection.code }, rejection.status, request, env);
    }

    if (saved?.outcome === 'conflict') {
      return json({ code: 'ASSIGNMENT_POLICY_VERSION_CONFLICT', version: saved.version }, 409, request, env);
    }
    if (saved?.outcome !== 'saved' || !Number.isSafeInteger(saved.snapshot?.version)) {
      throw new Error('Assignment policy save returned an unexpected result');
    }
    if (typeof writeAuditLog === 'function') {
      await writeAuditLog(env, request, {
        eventType: AUDIT_EVENT_TYPES.SETTINGS_UPDATED,
        actor: auth.actor,
        action: 'assignment_area_policy_saved',
        targetType: 'assignment_area_policy',
        targetId: body.policy.policyKey,
        targetLabel: body.policy.policyKey,
        before: { version: body.expectedVersion },
        after: { version: saved.snapshot.version, enabled: body.policy.enabled, managerCount: body.managers.length },
        metadata: { cityCode: body.policy.cityCode, districtKey: body.policy.districtKey, reason: body.reason.trim() },
      });
    }
    return json({ version: saved.snapshot.version, snapshot: saved.snapshot }, 200, request, env);
  }

  async function listRuns(request, env) {
    const auth = await access(request, env);
    if (auth.response) return auth.response;
    if (typeof auth.db.assignmentPolicies.listAutomationRuns !== 'function') {
      return json({ code: 'ASSIGNMENT_POLICY_STORE_REQUIRED' }, 503, request, env);
    }
    const data = await auth.db.assignmentPolicies.listAutomationRuns({ limit: 20 });
    return json({ runs: summarizeAutomationRuns(data) }, 200, request, env);
  }

  return { read, save, listRuns };
}
