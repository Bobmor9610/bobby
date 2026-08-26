import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectChangeRequestsPanel from './ProjectChangeRequestsPanel';

jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { projects: {
  listChangeRequests: jest.fn(), saveChangeRequest: jest.fn(), proposeChangeRequest: jest.fn(), decideChangeRequest: jest.fn(), applyChangeRequest: jest.fn(), getConfiguration: jest.fn(), compareVersions: jest.fn(),
} } }));

global.IS_REACT_ACT_ENVIRONMENT = true;

const request = { id: 9, request_type: 'quantity', base_configuration_version_id: 2, proposed_configuration_version_id: 3, reason: 'Add schools', expected_impact: 'Two units', before_json: { units: 8 }, after_json: { units: 10 }, status: 'draft', version: 2 };

async function renderPanel(role = 'operations_manager', lang = 'en') {
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<ProjectChangeRequestsPanel projectId={5} role={role} lang={lang} />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  return { container, root };
}

describe('ProjectChangeRequestsPanel', () => {
  beforeEach(() => { jest.clearAllMocks(); coreRepository.projects.listChangeRequests.mockResolvedValue({ changeRequests: [request], pagination: { page: 1, totalPages: 1 } }); coreRepository.projects.getConfiguration.mockResolvedValue({ configuration: { id: 3, version: 4 } }); coreRepository.projects.compareVersions.mockResolvedValue({ before: { version: { id: 2, versionNumber: 1 }, areas: [], targets: [{ projectAreaId: 1, equipmentTypeId: 7, targetUnits: 8, targetSchools: 1 }], siteTargets: [] }, after: { version: { id: 3, versionNumber: 2 }, areas: [], targets: [{ projectAreaId: 1, equipmentTypeId: 7, targetUnits: 10, targetSchools: 1 }], siteTargets: [] } }); window.confirm = jest.fn(() => true); });

  it('shows operations draft/proposal controls but hides decisions and apply', async () => {
    const { container, root } = await renderPanel();
    expect(container.textContent).toContain('Before'); expect(container.textContent).toContain('After');
    expect(findButton(container, 'Propose request')).not.toBeNull();
    expect(findButton(container, 'Approve')).toBeNull(); expect(findButton(container, 'Apply approved change')).toBeNull();
    await act(async () => root.unmount());
  });

  it('requires admin confirmation for rejection and application', async () => {
    coreRepository.projects.listChangeRequests.mockResolvedValue({ changeRequests: [{ ...request, status: 'approved' }], pagination: { page: 1, totalPages: 1 } });
    coreRepository.projects.applyChangeRequest.mockResolvedValue({ status: 'applied' });
    const { container, root } = await renderPanel('admin');
    await act(async () => findButton(container, 'Apply approved change').click());
    expect(window.confirm).toHaveBeenCalled();
    expect(coreRepository.projects.applyChangeRequest).toHaveBeenCalledWith(5, 9, expect.objectContaining({ expectedVersion: 2 }), expect.any(String));
    await act(async () => root.unmount());
  });

  it('uses Arabic and RTL without exposing destructive delete', async () => {
    const { container, root } = await renderPanel('admin', 'ar');
    expect(container.firstElementChild.getAttribute('dir')).toBe('rtl');
    expect(container.textContent).toContain('طلبات التغيير');
    expect(container.textContent).not.toContain('حذف');
    await act(async () => root.unmount());
  });

  it('uses the grouped request type accepted by the database contract', async () => {
    const { container, root } = await renderPanel();
    const values = [...container.querySelectorAll('select option')].map((option) => option.value);
    expect(values).toContain('grouped');
    expect(values).not.toContain('combined');
    await act(async () => root.unmount());
  });

  it('derives bounded before and after facts from the selected versions when saving', async () => {
    coreRepository.projects.saveChangeRequest.mockResolvedValue({ ...request, changeRequestId: 9, requestType: 'quantity', baseConfigurationVersionId: 2, proposedConfigurationVersionId: 3, expectedImpact: 'Two units', before: {}, after: {} });
    const { container, root } = await renderPanel();
    await act(async () => findButton(container, 'Edit draft').click());
    await act(async () => findButton(container, 'Save request draft').click());
    expect(coreRepository.projects.compareVersions).toHaveBeenCalledWith(5, { baseVersionId: 2, targetVersionId: 3 }, {});
    expect(coreRepository.projects.saveChangeRequest).toHaveBeenCalledWith(5, expect.objectContaining({
      before: expect.objectContaining({ configurationVersionId: 2, targetUnits: 8 }),
      after: expect.objectContaining({ configurationVersionId: 3, targetUnits: 10, changes: expect.objectContaining({ targetChanges: expect.any(Array) }) }),
    }));
    await act(async () => root.unmount());
  });

  it('reloads the authoritative request list after a 409 while preserving the editor', async () => {
    const conflict = new Error('conflict'); conflict.response = { status: 409 };
    coreRepository.projects.proposeChangeRequest.mockRejectedValue(conflict);
    const { container, root } = await renderPanel();
    await act(async () => findButton(container, 'Propose request').click());
    expect(coreRepository.projects.listChangeRequests).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('Your draft inputs remain available');
    await act(async () => root.unmount());
  });
});

function findButton(container, label) { return [...container.querySelectorAll('button')].find((item) => item.textContent.trim() === label) || null; }
