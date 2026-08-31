import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectWorkspace from './ProjectWorkspace';

let mockProjectId = '7';
let mockLocationHash = '';
let mockLocationSearch = '';
let mockRole = 'admin';

jest.mock('react-router-dom', () => ({
  Link: ({ children, to }) => <a href={to}>{children}</a>,
  useNavigate: () => jest.fn(),
  useLocation: () => ({ hash: mockLocationHash, search: mockLocationSearch }),
  useParams: () => ({ projectId: mockProjectId }),
}));

jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { role: mockRole } }),
}));

jest.mock('../context/LangContext', () => ({
  useLang: () => ({ lang: 'en' }),
}));

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    projects: {
      list: jest.fn(),
      create: jest.fn(),
      getWorkspace: jest.fn(),
      previewSiteImport: jest.fn(),
      commitSiteImport: jest.fn(),
      listSites: jest.fn(),
      listSiteImports: jest.fn(),
      getPlanningProfile: jest.fn(),
      updatePlanningProfile: jest.fn(),
      proposePlan: jest.fn(),
      listPlans: jest.fn(),
      approvePlan: jest.fn(),
      getCommandCenter: jest.fn(),
      getExecution: jest.fn(),
      getProgress: jest.fn(),
      exportProgress: jest.fn(),
      upsertExecutionTeam: jest.fn(),
      assignExecutionSites: jest.fn(),
      executeAction: jest.fn(),
      listCustomerAccess: jest.fn(),
      setCustomerAccess: jest.fn(),
      getConfiguration: jest.fn(),
      listVersions: jest.fn(),
      listChangeRequests: jest.fn(),
    },
  },
}));

const workspaceData = {
  project: {
    id: 7,
    projectCode: 'SCHOOL-AC-2026',
    name: 'School AC Installation 2026',
    status: 'planned',
    sourceRevision: 2,
    transportMethodology: '',
  },
  summary: {
    areaCount: 9,
    targetUnitCount: 6899,
    siteAllocationCount: 1426,
    registeredSiteCount: 0,
    allocatedTeamCount: 0,
    parallelGroupCount: 0,
  },
  areas: [],
};

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('ProjectWorkspace', () => {
  beforeEach(() => {
    mockProjectId = '7';
    mockLocationHash = '';
    mockLocationSearch = '';
    mockRole = 'admin';
    jest.clearAllMocks();
    HTMLElement.prototype.scrollIntoView = jest.fn();
    coreRepository.projects.getPlanningProfile.mockResolvedValue({
      profile: {
        projectId: 7,
        windowUnitsPerTeamDay: 7,
        splitUnitsPerTeamDay: 4,
        workingIsoWeekdays: [7, 1, 2, 3, 4],
        nonWorkingDates: [],
        mobilizationWorkingDays: 1,
        riskBufferPercent: 15,
        availableTeamCount: 3,
        planStartDate: '2026-09-01',
        requiredCompletionDate: '2026-09-30',
        version: 1,
        isPersisted: true,
      },
    });
    coreRepository.projects.listPlans.mockResolvedValue({ plans: [] });
    coreRepository.projects.getCommandCenter.mockResolvedValue({
      source: { revision: 2, schoolCount: 0, windowUnits: 0, splitUnits: 0, isNewerThanApprovedPlan: false },
      profile: { availableTeamCount: 3, requiredCompletionDate: '2026-09-30' },
      approvedPlan: null,
      latestProposal: null,
      decisions: [{ code: 'plan_approval_required', severity: 'blocked', context: {} }],
      areaRows: [],
      waves: [],
    });
    coreRepository.projects.getExecution.mockResolvedValue({
      project: workspaceData.project,
      summary: { total: 0, unassigned: 0, assigned: 0, delivered: 0, installed: 0, inspected: 0, closed: 0, completionPercentage: 0 },
      areas: [], teams: [], sites: [], events: [], total: 0,
    });
    coreRepository.projects.getProgress.mockResolvedValue({
      project: { id: 7, code: 'SCHOOL-AC-2026', name: 'School AC Installation 2026' },
      schools: { baseline: 3, closed: 1 }, equipment: { baseline: 8, accepted: 3 },
      breakdowns: { areas: [], teams: [], equipmentTypes: [] }, milestones: [], blockers: [], rows: [], page: { total: 0 },
    });
    coreRepository.projects.listCustomerAccess.mockResolvedValue({ access: [], customers: [] });
    coreRepository.projects.getConfiguration.mockResolvedValue({
      project: { id: 7, source_revision: 2, catalogVersion: 1 }, configuration: null,
      equipmentTypes: [], areas: [], targets: [], siteTargets: [],
    });
    coreRepository.projects.listVersions.mockResolvedValue({ versions: [], pagination: { page: 1, totalPages: 0 } });
    coreRepository.projects.listChangeRequests.mockResolvedValue({ changeRequests: [], pagination: { page: 1, totalPages: 0 } });
  });

  it('keeps planned school allocations separate from registered school records', async () => {
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    coreRepository.projects.listSites.mockResolvedValue({ sites: [], page: 1, pageSize: 25, total: 0, totalPages: 0 });
    coreRepository.projects.listSiteImports.mockResolvedValue({ imports: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<ProjectWorkspace />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain('School AC Installation 2026');
    expect(container.textContent).toContain('6,899');
    expect(container.textContent).toContain('1,426');
    expect(container.textContent).toContain('Schools planned in distribution tables');
    expect(container.textContent).toContain('Registered schools');
    expect(container.textContent).toContain('Project command center');
    expect(container.textContent).toContain('Execution and closure');
    expect(coreRepository.projects.getCommandCenter).toHaveBeenCalledWith(7);
    expect(container.querySelector('#project-overview')).not.toBeNull();
    expect(container.querySelector('#project-area-plan')).not.toBeNull();
    expect(container.textContent).not.toContain('Source presence');

    await act(async () => root.unmount());
    container.remove();
  });

  it('opens the school project setup from the dedicated new-project path', async () => {
    mockProjectId = 'new';
    coreRepository.projects.list.mockResolvedValue([]);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<ProjectWorkspace />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain('Set up project plan');
    expect(coreRepository.projects.getWorkspace).not.toHaveBeenCalledWith('new');

    await act(async () => root.unmount());
    container.remove();
  });

  it('shows the school registry in its own project tab', async () => {
    mockLocationSearch = '?section=schools';
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    coreRepository.projects.listSites.mockResolvedValue({ sites: [], page: 1, pageSize: 25, total: 0, totalPages: 0 });
    coreRepository.projects.listSiteImports.mockResolvedValue({ imports: [], page: 1, pageSize: 10, total: 0, totalPages: 0 });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<ProjectWorkspace />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain('Project school registry');
    expect(container.textContent).toContain('Source presence');

    await act(async () => root.unmount());
    container.remove();
  });

  it('shows the persisted execution lifecycle without inventing closure progress', async () => {
    mockLocationSearch = '?section=execution';
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<ProjectWorkspace />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain('School assignment queue');
    expect(container.textContent).toContain('Inspection and closure queue');
    expect(container.textContent).toContain('0%');
    expect(container.textContent).not.toContain('100% closed');
    expect(coreRepository.projects.getExecution).toHaveBeenCalledWith(7, expect.objectContaining({ limit: 100 }));

    await act(async () => root.unmount());
    container.remove();
  });

  it('shows the persisted planning profile and version controls in the planning tab', async () => {
    mockLocationSearch = '?section=planning';
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<ProjectWorkspace />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain('Planning assumptions and versions');
    expect(container.textContent).toContain('7 window units / team / day');
    expect(container.textContent).toContain('Generate proposal');
    expect(coreRepository.projects.getPlanningProfile).toHaveBeenCalledWith(7);

    await act(async () => root.unmount());
    container.remove();
  });

  it('opens the authoritative filtered reports in their own tab', async () => {
    mockLocationSearch = '?section=reports';
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectWorkspace />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain('Project reports');
    expect(container.textContent).toContain('Export CSV');
    expect(coreRepository.projects.getProgress).toHaveBeenCalledWith(7, expect.objectContaining({ pageSize: 50 }), expect.any(Object));
    await act(async () => root.unmount()); container.remove();
  });

  it('exposes configuration and change sections to admin and operations manager', async () => {
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectWorkspace />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain('Configuration and versions');
    expect(container.textContent).toContain('Change requests');
    await act(async () => root.unmount()); container.remove();
  });

  it('does not expose project configuration sections to unrelated roles', async () => {
    mockRole = 'technician';
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectWorkspace />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).not.toContain('Configuration and versions');
    expect(container.textContent).not.toContain('Change requests');
    await act(async () => root.unmount()); container.remove();
  });
});
