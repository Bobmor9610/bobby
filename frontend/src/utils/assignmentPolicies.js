// Converts the server policy snapshot (snake_case rows) to an editable draft and back
// to the strict save command the Worker accepts. Limits are hard: zero means "not allowed"
// and an empty field is never treated as zero or as unlimited.

export const POLICY_STRATEGIES = Object.freeze(['balanced', 'priority']);
export const POLICY_EXCEL_MODES = Object.freeze(['disabled', 'prefer', 'match_only']);
export const POLICY_UNMATCHED_ACTIONS = Object.freeze(['review', 'area_pool']);

const toText = (value) => (value === null || value === undefined ? '' : String(value));

export function createPolicyKey(cityCode, random = Math.random) {
  const base = String(cityCode || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'area';
  const suffix = Math.floor(random() * 36 ** 6).toString(36).padStart(6, '0');
  return `${base}-${suffix}`;
}

export function createEmptyPolicyDraft({ cityCode = '', validFrom = '', validTo = '' } = {}) {
  return {
    isNew: true,
    policyKey: '',
    cityCode,
    districtKey: '',
    validFrom,
    validTo,
    enabled: false,
    strategy: 'balanced',
    excelMode: 'disabled',
    unmatchedAction: 'review',
    managers: [],
  };
}

export function buildPolicyDraft(policy = {}, managerLimits = []) {
  const limitsById = new Map((managerLimits || []).map((limit) => [Number(limit.manager_id), limit]));
  return {
    isNew: false,
    policyKey: toText(policy.policy_key),
    cityCode: toText(policy.city_code),
    districtKey: toText(policy.district_key),
    validFrom: toText(policy.valid_from).slice(0, 10),
    validTo: toText(policy.valid_to).slice(0, 10),
    enabled: policy.enabled === true,
    strategy: POLICY_STRATEGIES.includes(policy.strategy) ? policy.strategy : 'balanced',
    excelMode: POLICY_EXCEL_MODES.includes(policy.excel_mode) ? policy.excel_mode : 'disabled',
    unmatchedAction: POLICY_UNMATCHED_ACTIONS.includes(policy.unmatched_action) ? policy.unmatched_action : 'review',
    managers: (policy.managers || []).map((manager) => {
      const limit = limitsById.get(Number(manager.manager_id)) || {};
      return {
        managerId: Number(manager.manager_id),
        enabled: manager.enabled === true,
        dailyOrders: toText(manager.daily_orders),
        dailyDevices: toText(manager.daily_devices),
        priority: toText(manager.priority),
        globalDailyOrders: toText(limit.daily_orders),
        globalDailyDevices: toText(limit.daily_devices),
      };
    }),
  };
}

export function createManagerLink(managerId, managerLimits = [], priority = 0) {
  const limit = (managerLimits || []).find((item) => Number(item.manager_id) === Number(managerId)) || {};
  return {
    managerId: Number(managerId),
    enabled: true,
    dailyOrders: '',
    dailyDevices: '',
    priority: String(priority),
    globalDailyOrders: toText(limit.daily_orders),
    globalDailyDevices: toText(limit.daily_devices),
  };
}

const parseLimit = (value, max) => {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text)) return null;
  const number = Number(text);
  return number <= max ? number : null;
};

// Field-level errors keyed so the editor can show them next to the inputs.
export function validatePolicyDraft(draft, { reason = '', managers = [] } = {}) {
  const errors = {};
  if (!draft.cityCode) errors.cityCode = 'required';
  if (draft.districtKey !== draft.districtKey.trim()) errors.districtKey = 'trim';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.validFrom)) errors.validFrom = 'required';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.validTo)) errors.validTo = 'required';
  else if (draft.validFrom && draft.validTo < draft.validFrom) errors.validTo = 'beforeStart';
  if (!draft.managers.length) errors.managers = 'required';
  if (draft.enabled && !draft.managers.some((manager) => manager.enabled)) errors.managers = 'enabledRequired';
  const managersById = new Map(managers.map((manager) => [Number(manager.id), manager]));
  draft.managers.forEach((link) => {
    const prefix = `manager.${link.managerId}`;
    if (parseLimit(link.dailyOrders, 10000) === null) errors[`${prefix}.dailyOrders`] = 'limit';
    if (parseLimit(link.dailyDevices, 100000) === null) errors[`${prefix}.dailyDevices`] = 'limit';
    if (parseLimit(link.priority, 1000) === null) errors[`${prefix}.priority`] = 'limit';
    if (parseLimit(link.globalDailyOrders, 10000) === null) errors[`${prefix}.globalDailyOrders`] = 'limit';
    if (parseLimit(link.globalDailyDevices, 100000) === null) errors[`${prefix}.globalDailyDevices`] = 'limit';
    const facts = managersById.get(Number(link.managerId));
    if (link.enabled && facts && draft.cityCode && !(facts.coverageCityCodes || []).includes(draft.cityCode)) {
      errors[`${prefix}.coverage`] = 'notCovering';
    }
  });
  const trimmedReason = String(reason || '').trim();
  if (!trimmedReason || trimmedReason.length > 500) errors.reason = 'required';
  return errors;
}

export function draftToSaveCommand(draft, { expectedVersion, reason, random } = {}) {
  const policyKey = draft.policyKey || createPolicyKey(draft.cityCode, random);
  return {
    expectedVersion,
    reason: String(reason || '').trim(),
    policy: {
      policyKey,
      cityCode: draft.cityCode,
      districtKey: draft.districtKey.trim(),
      validFrom: draft.validFrom,
      validTo: draft.validTo,
      enabled: draft.enabled,
      strategy: draft.strategy,
      excelMode: draft.excelMode,
      unmatchedAction: draft.unmatchedAction,
    },
    managers: draft.managers.map((link) => ({
      managerId: link.managerId,
      enabled: link.enabled,
      dailyOrders: Number(link.dailyOrders),
      dailyDevices: Number(link.dailyDevices),
      priority: Number(link.priority),
    })),
    managerLimits: draft.managers.map((link) => ({
      managerId: link.managerId,
      dailyOrders: Number(link.globalDailyOrders),
      dailyDevices: Number(link.globalDailyDevices),
    })),
  };
}

// Used and remaining capacity for one manager on the selected date: the global cap
// across all areas, and this policy's area cap. A remaining value below zero means the
// current load already exceeds a lowered limit; it is shown, never auto-corrected.
export function describeManagerCapacity(link, load, { cityCode = '', districtKey = '' } = {}) {
  const usedOrders = Number(load?.usedOrders) || 0;
  const usedDevices = Number(load?.usedDevices) || 0;
  const area = (load?.areas || []).filter((item) => item.cityCode === cityCode && (!districtKey || item.districtKey === districtKey));
  const areaOrders = area.reduce((sum, item) => sum + (Number(item.usedOrders) || 0), 0);
  const areaDevices = area.reduce((sum, item) => sum + (Number(item.usedDevices) || 0), 0);
  const remaining = (limit, used) => (String(limit ?? '').trim() === '' ? null : Number(limit) - used);
  return {
    global: {
      usedOrders,
      usedDevices,
      remainingOrders: remaining(link.globalDailyOrders, usedOrders),
      remainingDevices: remaining(link.globalDailyDevices, usedDevices),
    },
    area: {
      usedOrders: areaOrders,
      usedDevices: areaDevices,
      remainingOrders: remaining(link.dailyOrders, areaOrders),
      remainingDevices: remaining(link.dailyDevices, areaDevices),
    },
  };
}

export function isPolicyDraftDirty(draft, original) {
  return JSON.stringify(draft) !== JSON.stringify(original);
}
