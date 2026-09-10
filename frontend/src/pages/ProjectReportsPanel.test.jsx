import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectReportsPanel from './ProjectReportsPanel';

jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { projects: { getProgress: jest.fn(), exportProgress: jest.fn() } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const report = {
  project: { id: 7, code: 'SCH', name: 'Schools' }, schools: { baseline: 1, closed: 0 }, equipment: { baseline: 2, accepted: 0 },
  breakdowns: {
    areas: [{ id: 2, code: 'RYD', name: 'Riyadh', schools: {}, equipment: {} }],
    teams: [{ id: 4, code: 'T-1', name: 'Team 1', schools: {}, equipment: {} }],
    equipmentTypes: [{ id: 9, code: 'window', nameEn: 'Window', nameAr: 'شباك' }],
  },
  rows: [{ projectCode: 'SCH', area: 'Riyadh', schoolCode: 'S-1', cityCode: 'riyadh', cityNameAr: 'الرياض', cityNameEn: 'Riyadh', educationOffice: 'North Riyadh', equipmentCode: 'window', equipmentName: 'Window', baselineUnits: 2, deliveredUnits: 1, installedUnits: 1, acceptedUnits: 0, stage: 'installed', blocker: '', lastUpdate: '2026-08-25' }],
  page: { limit: 50, offset: 0, total: 1 }, blockers: [], milestones: [],
};

it('applies filters explicitly and exports the exact submitted filter set', async () => {
  coreRepository.projects.getProgress.mockResolvedValue(report);
  coreRepository.projects.exportProgress.mockResolvedValue(new Blob(['csv'], { type: 'text/csv' }));
  URL.createObjectURL = jest.fn(() => 'blob:report'); URL.revokeObjectURL = jest.fn();
  HTMLAnchorElement.prototype.click = jest.fn();
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<ProjectReportsPanel lang="en" projectId={7} />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  const selects = container.querySelectorAll('select');
  await act(async () => { selects[0].value = '2'; selects[0].dispatchEvent(new Event('change', { bubbles: true })); });
  const apply = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Apply filters'));
  await act(async () => { apply.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(coreRepository.projects.getProgress).toHaveBeenLastCalledWith(7, expect.objectContaining({ areaId: 2, pageSize: 50, offset: 0 }), expect.any(Object));
  const exportButton = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Export CSV'));
  await act(async () => { exportButton.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(coreRepository.projects.exportProgress).toHaveBeenCalledWith(7, { areaId: 2, pageSize: 50, offset: 0 });
  expect(container.textContent).toContain('S-1');
  expect(container.textContent).toContain('Riyadh');
  expect(container.textContent).toContain('North Riyadh');
  await act(async () => root.unmount()); container.remove();
});
