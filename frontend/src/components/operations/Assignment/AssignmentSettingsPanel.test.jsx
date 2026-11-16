import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import toast from 'react-hot-toast';
import coreRepository from '../../../repositories/coreRepository';
import AssignmentSettingsPanel from './AssignmentSettingsPanel';

jest.mock('react-hot-toast', () => ({ success: jest.fn(), error: jest.fn() }));
jest.mock('../../../repositories/coreRepository', () => ({
  __esModule: true,
  default: { operations: { getAssignmentSettings: jest.fn(), updateAssignmentSettings: jest.fn() } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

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

const saveButton = (host) => Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Save assignment settings'));
const click = (node) => act(async () => { node.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });

describe('assignment settings panel concurrency', () => {
  beforeEach(() => {
    coreRepository.operations.updateAssignmentSettings.mockReset();
    toast.error.mockReset();
    coreRepository.operations.getAssignmentSettings.mockResolvedValue({
      assignmentSettings: { enabled: false, strictness: 'balanced', updatedAt: '2026-11-16T09:20:40.024397+00:00' },
      assignmentEngine: { policyModeEnabled: false },
    });
  });

  it('sends the loaded updatedAt as the save precondition', async () => {
    coreRepository.operations.updateAssignmentSettings.mockResolvedValue({
      assignmentSettings: { enabled: false, strictness: 'balanced', updatedAt: '2026-11-16T09:21:00.000Z' },
    });
    const { host, root } = await render(<AssignmentSettingsPanel lang="en" />);
    await click(saveButton(host));
    expect(coreRepository.operations.updateAssignmentSettings).toHaveBeenCalledTimes(1);
    expect(coreRepository.operations.updateAssignmentSettings.mock.calls[0][0].expectedUpdatedAt).toBe('2026-11-16T09:20:40.024397+00:00');
    await act(async () => root.unmount());
  });

  it('shows the current values and a conflict message instead of overwriting on 409', async () => {
    const conflict = Object.assign(new Error('conflict'), { response: { status: 409, data: {
      code: 'STALE_ASSIGNMENT_SETTINGS',
      assignmentSettings: { enabled: true, strictness: 'balanced', updatedAt: '2026-11-16T09:22:00.000Z' },
    } } });
    coreRepository.operations.updateAssignmentSettings.mockRejectedValueOnce(conflict).mockResolvedValueOnce({
      assignmentSettings: { enabled: true, strictness: 'balanced', updatedAt: '2026-11-16T09:23:00.000Z' },
    });
    const { host, root } = await render(<AssignmentSettingsPanel lang="en" />);
    await click(saveButton(host));
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Another user changed these settings first'));
    expect(host.querySelector('.admin-settings-assignment-state').className).toContain('enabled');
    await click(saveButton(host));
    const retry = coreRepository.operations.updateAssignmentSettings.mock.calls[1][0];
    expect(retry.expectedUpdatedAt).toBe('2026-11-16T09:22:00.000Z');
    expect(retry.enabled).toBe(true);
    await act(async () => root.unmount());
  });
});
