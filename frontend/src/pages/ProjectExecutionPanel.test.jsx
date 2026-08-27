import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectExecutionPanel from './ProjectExecutionPanel';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    projects: {
      getExecution: jest.fn(),
      upsertExecutionTeam: jest.fn(),
      assignExecutionSites: jest.fn(),
      transitionExecutionSite: jest.fn(),
    },
  },
}));

const dashboard = {
  project: { id: 7, name: 'School AC 2026' },
  summary: { total: 2, unassigned: 1, assigned: 1, delivered: 0, installed: 0, inspected: 0, closed: 0, completionPercentage: 0 },
  areas: [{ id: 11, name: 'Riyadh' }],
  teams: [{ id: 3, team_code: 'R-01', name: 'Riyadh Team', version: 1, members: [] }],
  eligibleTechnicians: [{ id: 18, name: 'Field Technician', email: 'tech@example.test' }],
  sites: [
    { id: 9, school_name: 'School 101', school_code: 'SCH-101', project_area_id: 11, area: { name: 'Riyadh' }, execution: null },
    { id: 10, school_name: 'School 102', school_code: 'SCH-102', project_area_id: 11, area: { name: 'Riyadh' }, execution: { id: 21, stage: 'assigned', version: 1, team_id: 3 } },
  ],
  events: [],
  total: 2,
};

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('ProjectExecutionPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    coreRepository.projects.getExecution.mockResolvedValue(dashboard);
    coreRepository.projects.upsertExecutionTeam.mockResolvedValue({ id: 4 });
    coreRepository.projects.assignExecutionSites.mockResolvedValue({ updated: 1 });
    coreRepository.projects.transitionExecutionSite.mockResolvedValue({ stage: 'delivered' });
  });

  it('shows persisted execution counts, teams, and school actions', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<ProjectExecutionPanel lang="en" projectId={7} />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain('School execution control');
    expect(container.textContent).toContain('School 101');
    expect(container.textContent).toContain('Riyadh Team');
    expect(container.textContent).toContain('Field Technician');
    expect(container.textContent).toContain('0%');
    expect(container.textContent).not.toContain('not configured');
    expect(coreRepository.projects.getExecution).toHaveBeenCalledWith(7, expect.objectContaining({ limit: 100 }));

    await act(async () => root.unmount());
    container.remove();
  });
});
