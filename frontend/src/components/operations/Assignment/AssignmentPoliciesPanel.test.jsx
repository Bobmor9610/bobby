import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../../../repositories/coreRepository';
import AssignmentPoliciesPanel from './AssignmentPoliciesPanel';
import AssignmentSettingsPanel, { AssignmentRunLogPanel } from './AssignmentSettingsPanel';

jest.mock('react-hot-toast', () => ({ success: jest.fn(), error: jest.fn() }));
jest.mock('../../../repositories/coreRepository', () => ({
  __esModule: true,
  default: { operations: { getAssignmentPolicies: jest.fn(), saveAssignmentPolicy: jest.fn(), getAssignmentSettings: jest.fn(), updateAssignmentSettings: jest.fn(), getAssignmentRuns: jest.fn() } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

const policyData = {
  version: 3,
  policies: [{
    policy_key: 'dammam-abc123', city_code: 'dammam', district_key: '', valid_from: '2026-11-01', valid_to: '2026-12-31',
    enabled: true, strategy: 'balanced', excel_mode: 'disabled', unmatched_action: 'review',
    managers: [{ manager_id: 10, enabled: true, daily_orders: 10, daily_devices: 40, priority: 0 }],
  }],
  managerLimits: [{ manager_id: 10, daily_orders: 20, daily_devices: 80 }],
  managers: [{ id: 10, name: 'East lead', coverageCityCodes: ['dammam'] }],
  cities: [{ code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam' }],
  capacity: { date: '2026-11-01', loads: [{ managerId: 10, usedOrders: 4, usedDevices: 9, areas: [] }], incompleteCount: 0 },
  engine: { httpEnabled: false, writesEnabled: false },
};

async function render(element) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(element);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { host, root };
}

const click = (node) => act(async () => { node.dispatchEvent(new MouseEvent('click', { bubbles: true })); await Promise.resolve(); });
const buttonWith = (host, text) => Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes(text));

describe('assignment policies panel', () => {
  beforeEach(() => {
    coreRepository.operations.getAssignmentPolicies.mockResolvedValue(policyData);
    coreRepository.operations.saveAssignmentPolicy.mockReset();
  });

  it('lists policies with their managers and states that saving does not run assignment', async () => {
    const { host, root } = await render(<AssignmentPoliciesPanel initialDate="2026-11-01" lang="en" />);
    expect(coreRepository.operations.getAssignmentPolicies).toHaveBeenCalledWith('2026-11-01');
    expect(host.textContent).toContain('Dammam · All districts');
    expect(host.textContent).toContain('East lead — Enabled · 10 orders / 40 devices');
    expect(host.textContent).toContain('saving does not run assignment');
    expect(host.textContent).toContain('legacy engine is still the active path');
    await act(async () => root.unmount());
  });

  it('blocks saving without a reason and sends the strict command with the snapshot version', async () => {
    coreRepository.operations.saveAssignmentPolicy.mockResolvedValue({ version: 4 });
    const { host, root } = await render(<AssignmentPoliciesPanel initialDate="2026-11-01" lang="en" />);
    await click(buttonWith(host, 'Edit'));
    expect(host.textContent).toContain('Used 4 orders / 9 devices');
    await click(buttonWith(host, 'Save policy'));
    expect(coreRepository.operations.saveAssignmentPolicy).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Required.');

    const reason = host.querySelector('textarea');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(reason, 'Raise East limits');
      reason.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(buttonWith(host, 'Save policy'));
    expect(coreRepository.operations.saveAssignmentPolicy).toHaveBeenCalledWith(expect.objectContaining({
      expectedVersion: 3,
      reason: 'Raise East limits',
      policy: expect.objectContaining({ policyKey: 'dammam-abc123', cityCode: 'dammam' }),
      managerLimits: [{ managerId: 10, dailyOrders: 20, dailyDevices: 80 }],
    }));
    await act(async () => root.unmount());
  });

  it('shows a version conflict from the server next to the editor', async () => {
    coreRepository.operations.saveAssignmentPolicy.mockRejectedValue({ response: { status: 409, data: { code: 'ASSIGNMENT_POLICY_VERSION_CONFLICT' } } });
    const { host, root } = await render(<AssignmentPoliciesPanel initialDate="2026-11-01" lang="en" />);
    await click(buttonWith(host, 'Edit'));
    const reason = host.querySelector('textarea');
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(reason, 'x');
      reason.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(buttonWith(host, 'Save policy'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(host.textContent).toContain('Someone else changed the policies');
    await act(async () => root.unmount());
  });
});

describe('assignment settings panel', () => {
  it('marks legacy-engine options as inactive once policy mode is on', async () => {
    coreRepository.operations.getAssignmentSettings.mockResolvedValue({ assignmentSettings: {}, assignmentEngine: { policyModeEnabled: true } });
    const { host, root } = await render(<AssignmentSettingsPanel lang="en" />);
    expect(host.textContent).toContain('Legacy engine options');
    expect(host.textContent).toContain('these options do not affect decisions');
    expect(host.querySelector('.assignment-legacy-options.is-inactive')).not.toBeNull();
    await act(async () => root.unmount());
  });
});

describe('assignment run log panel', () => {
  it('shows durable policy runs in policy mode instead of the stale legacy summary', async () => {
    coreRepository.operations.getAssignmentSettings.mockResolvedValue({
      assignmentSettings: { lastAutomaticRunStatus: 'success' },
      assignmentEngine: { policyModeEnabled: true },
    });
    coreRepository.operations.getAssignmentRuns.mockResolvedValue({ runs: [{
      id: 'r1', trigger: 'interval', status: 'completed', dateFrom: '2026-11-01', dateTo: '2026-11-02',
      pageCount: 2, scannedCount: 512, assignedCount: 479, reviewCount: 22, conflictPages: 1, createdAt: null, lastError: '',
    }] });
    const { host, root } = await render(<AssignmentRunLogPanel lang="en" />);
    expect(host.textContent).toContain('Assigned: 479');
    expect(host.textContent).toContain('Conflicted pages: 1');
    expect(host.textContent).not.toContain('Last automatic run');
    await act(async () => root.unmount());
  });

  it('keeps the legacy last-run summary while the legacy engine is active', async () => {
    coreRepository.operations.getAssignmentSettings.mockResolvedValue({ assignmentSettings: { lastAutomaticRunStatus: 'failed' }, assignmentEngine: { policyModeEnabled: false } });
    coreRepository.operations.getAssignmentRuns.mockClear();
    const { host, root } = await render(<AssignmentRunLogPanel lang="en" />);
    expect(host.textContent).toContain('Last automatic run');
    expect(host.textContent).toContain('Failed');
    expect(coreRepository.operations.getAssignmentRuns).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });
});
