import {
  buildPolicyDraft,
  createEmptyPolicyDraft,
  createManagerLink,
  createPolicyKey,
  describeManagerCapacity,
  draftToSaveCommand,
  validatePolicyDraft,
} from './assignmentPolicies';
import { readAssignmentSectionTab } from './assignmentSectionTabs';

const serverPolicy = {
  policy_key: 'dammam-abc123', city_code: 'dammam', district_key: '', valid_from: '2026-11-01', valid_to: '2026-12-31',
  enabled: true, strategy: 'priority', excel_mode: 'prefer', unmatched_action: 'area_pool',
  managers: [{ manager_id: 10, enabled: true, daily_orders: 10, daily_devices: 40, priority: 1 }],
};
const managerLimits = [{ manager_id: 10, daily_orders: 20, daily_devices: 80 }];
const managers = [{ id: 10, name: 'East', coverageCityCodes: ['dammam'] }, { id: 12, name: 'West', coverageCityCodes: ['jeddah'] }];

describe('assignment policy drafts', () => {
  it('round-trips a server policy into the strict save command', () => {
    const draft = buildPolicyDraft(serverPolicy, managerLimits);
    expect(draft.managers[0]).toEqual(expect.objectContaining({ dailyOrders: '10', globalDailyOrders: '20' }));
    expect(draftToSaveCommand(draft, { expectedVersion: 3, reason: ' tune ' })).toEqual({
      expectedVersion: 3,
      reason: 'tune',
      policy: {
        policyKey: 'dammam-abc123', cityCode: 'dammam', districtKey: '', validFrom: '2026-11-01', validTo: '2026-12-31',
        enabled: true, strategy: 'priority', excelMode: 'prefer', unmatchedAction: 'area_pool',
      },
      managers: [{ managerId: 10, enabled: true, dailyOrders: 10, dailyDevices: 40, priority: 1 }],
      managerLimits: [{ managerId: 10, dailyOrders: 20, dailyDevices: 80 }],
    });
  });

  it('generates a safe unique key for a new policy', () => {
    expect(createPolicyKey('dammam', () => 0.5)).toMatch(/^dammam-[a-z0-9]{6}$/);
    expect(createPolicyKey('Al Khobar:1', () => 0)).toBe('al-khobar-1-000000');
  });

  it('treats empty limits as missing, never as zero or unlimited, and accepts zero', () => {
    const draft = { ...createEmptyPolicyDraft({ cityCode: 'dammam', validFrom: '2026-11-01', validTo: '2026-11-01' }), managers: [createManagerLink(10, [])] };
    const errors = validatePolicyDraft(draft, { reason: 'x', managers });
    expect(errors['manager.10.dailyOrders']).toBe('limit');
    expect(errors['manager.10.globalDailyDevices']).toBe('limit');
    const zero = { ...draft, managers: [{ ...draft.managers[0], dailyOrders: '0', dailyDevices: '0', globalDailyOrders: '0', globalDailyDevices: '0' }] };
    expect(validatePolicyDraft(zero, { reason: 'x', managers })).toEqual({});
  });

  it('flags an enabled manager who does not cover the city, and an enabled policy without managers', () => {
    const base = createEmptyPolicyDraft({ cityCode: 'dammam', validFrom: '2026-11-01', validTo: '2026-11-01' });
    const link = { ...createManagerLink(12, []), dailyOrders: '1', dailyDevices: '1', globalDailyOrders: '1', globalDailyDevices: '1' };
    expect(validatePolicyDraft({ ...base, managers: [link] }, { reason: 'x', managers })['manager.12.coverage']).toBe('notCovering');
    expect(validatePolicyDraft({ ...base, enabled: true, managers: [{ ...link, enabled: false }] }, { reason: 'x', managers }).managers).toBe('enabledRequired');
    expect(validatePolicyDraft({ ...base, validTo: '2026-10-01' }, { reason: '', managers }))
      .toEqual(expect.objectContaining({ validTo: 'beforeStart', reason: 'required', managers: 'required' }));
  });

  it('shows used and remaining capacity, including an existing overrun after a lowered limit', () => {
    const link = { dailyOrders: '3', dailyDevices: '10', globalDailyOrders: '5', globalDailyDevices: '20' };
    const load = { usedOrders: 6, usedDevices: 12, areas: [{ cityCode: 'dammam', districtKey: '', usedOrders: 4, usedDevices: 9 }, { cityCode: 'khobar', districtKey: '', usedOrders: 2, usedDevices: 3 }] };
    const capacity = describeManagerCapacity(link, load, { cityCode: 'dammam', districtKey: '' });
    expect(capacity.area).toEqual({ usedOrders: 4, usedDevices: 9, remainingOrders: -1, remainingDevices: 1 });
    expect(capacity.global).toEqual({ usedOrders: 6, usedDevices: 12, remainingOrders: -1, remainingDevices: 8 });
    expect(describeManagerCapacity({ ...link, dailyOrders: '' }, null, { cityCode: 'dammam' }).area.remainingOrders).toBeNull();
  });
});

describe('assignment section tabs', () => {
  it('reads the tab from the URL and falls back to orders', () => {
    expect(readAssignmentSectionTab('?tab=policies')).toBe('policies');
    expect(readAssignmentSectionTab('?tab=unknown')).toBe('orders');
    expect(readAssignmentSectionTab('')).toBe('orders');
  });
});
