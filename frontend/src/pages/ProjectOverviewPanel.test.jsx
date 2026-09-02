import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectOverviewPanel from './ProjectOverviewPanel';

jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { projects: { getProgress: jest.fn() } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

it('shows independent school closure and accepted equipment metrics from persisted facts', async () => {
  coreRepository.projects.getProgress.mockResolvedValue({
    project: { id: 7, code: 'SCH', name: 'Schools' },
    schools: { baseline: 3, closed: 1 }, equipment: { baseline: 8, delivered: 6, installed: 5, accepted: 3 },
    breakdowns: { areas: [{ id: 2, code: 'RYD', name: 'Riyadh', schools: { baseline: 3, closed: 1 }, equipment: { baseline: 8, accepted: 3 } }], teams: [], equipmentTypes: [] },
    milestones: [], blockers: [{ siteId: 1, schoolCode: 'S-1', blocker: 'correction_required' }], rows: [], page: { total: 0 },
  });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<ProjectOverviewPanel lang="en" projectId={7} />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.textContent).toContain('School closure');
  expect(container.textContent).toContain('33.3%');
  expect(container.textContent).toContain('Accepted equipment');
  expect(container.textContent).toContain('37.5%');
  expect(container.textContent).toContain('Riyadh');
  expect(container.textContent).toContain('S-1');
  await act(async () => root.unmount()); container.remove();
});
