import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectExecutionPanel from './ProjectExecutionPanel';

jest.mock('react-router-dom', () => ({
  Link: ({ children, to }) => <a href={to}>{children}</a>,
}));

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    projects: {
      getExecution: jest.fn(),
      upsertExecutionTeam: jest.fn(),
      assignExecutionSites: jest.fn(),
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
    { id: 9, name: 'School 101', site_code: 'SCH-101', project_area_id: 11, area: { name: 'Riyadh' }, city: { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' }, educationOffice: 'North Riyadh', execution: null, equipment: [{ equipment_type_id: 71, baseline_unit_count: 3 }] },
    { id: 10, school_name: 'School 102', school_code: 'SCH-102', project_area_id: 11, area: { name: 'Riyadh' }, execution: { id: 21, stage: 'assigned', version: 1, team_id: 3 } },
  ],
  events: [],
  total: 2,
  installedToday: 3,
};

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('ProjectExecutionPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    coreRepository.projects.getExecution.mockResolvedValue(dashboard);
    coreRepository.projects.upsertExecutionTeam.mockResolvedValue({ id: 4 });
    coreRepository.projects.assignExecutionSites.mockResolvedValue({ updated: 1 });
  });

  it('shows persisted execution counts, teams, and school actions', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<ProjectExecutionPanel lang="en" projectId={7} />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain('School assignment queue');
    expect(container.textContent).toContain('Installed today');
    expect(container.textContent).toContain('3');
    expect(container.textContent).toContain('School 101');
    expect(container.textContent).toContain('Riyadh');
    expect(container.textContent).toContain('North Riyadh');
    expect(container.textContent).toContain('Riyadh Team');
    expect(container.textContent).toContain('Field Technician');
    expect(container.textContent).toContain('0%');
    expect(container.textContent).toContain('Open school');
    expect(container.querySelector('a[href="/admin/projects/7/schools/9"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Move to');
    expect(container.textContent).not.toContain('not configured');
    expect(coreRepository.projects.getExecution).toHaveBeenCalledWith(7, expect.objectContaining({ limit: 100 }));

    await act(async () => root.unmount());
    container.remove();
  });

  it('lets an admin select an already-assigned school and reassign it to a different team', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<ProjectExecutionPanel lang="en" projectId={7} />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const checkbox = container.querySelector('input[aria-label="Select School 102"]');
    expect(checkbox).not.toBeNull();
    await act(async () => { checkbox.click(); });
    const teamSelects = container.querySelectorAll('select[aria-label="Team"]');
    const assignmentTeamSelect = teamSelects[teamSelects.length - 1];
    await act(async () => {
      assignmentTeamSelect.value = '3';
      assignmentTeamSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      const date = container.querySelector('.project-execution-assignment input[type="date"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(date, '2026-09-25');
      date.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Assign selected')).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(coreRepository.projects.assignExecutionSites).toHaveBeenCalledWith(7, {
      teamId: 3,
      scheduledInstallationDate: '2026-09-25',
      assignments: [{ siteId: 10, expectedVersion: 1 }],
    });

    await act(async () => root.unmount());
    container.remove();
  });
});
