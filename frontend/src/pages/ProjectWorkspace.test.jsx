import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import coreRepository from '../repositories/coreRepository';
import ProjectWorkspace from './ProjectWorkspace';

let mockProjectId = '7';
let mockLocationHash = '';
let mockLocationSearch = '';
let mockRole = 'admin';
let mockLang = 'en';

jest.mock('react-router-dom', () => ({
  Link: ({ children, to, ...props }) => <a href={to} {...props}>{children}</a>,
  useNavigate: () => jest.fn(),
  useLocation: () => ({ hash: mockLocationHash, search: mockLocationSearch }),
  useParams: () => ({ projectId: mockProjectId }),
}));

jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { role: mockRole } }),
}));

jest.mock('../context/LangContext', () => ({
  useLang: () => ({ lang: mockLang }),
}));

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    projects: {
      list: jest.fn(),
      create: jest.fn(),
      getWorkspace: jest.fn(),
      getProjectGeography: jest.fn(),
      getProjectGeographyReferenceData: jest.fn(),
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
      listUploaderAccess: jest.fn(),
      setUploaderAccess: jest.fn(),
      listProjectAudit: jest.fn(),
      getConfiguration: jest.fn(),
      listVersions: jest.fn(),
      listChangeRequests: jest.fn(),
      getGeographyReferenceData: jest.fn(),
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
    mockLang = 'en';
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
    coreRepository.projects.listUploaderAccess.mockResolvedValue({ access: [], uploaders: [] });
    coreRepository.projects.listProjectAudit.mockResolvedValue({ auditEntries: [], page: 1, pageSize: 50, total: 0, totalPages: 0 });
    coreRepository.projects.getConfiguration.mockResolvedValue({
      project: { id: 7, source_revision: 2, catalogVersion: 1 }, configuration: null,
      equipmentTypes: [], areas: [], targets: [], siteTargets: [],
    });
    coreRepository.projects.listVersions.mockResolvedValue({ versions: [], pagination: { page: 1, totalPages: 0 } });
    coreRepository.projects.listChangeRequests.mockResolvedValue({ changeRequests: [], pagination: { page: 1, totalPages: 0 } });
  });

  it('keeps planned school allocations separate from registered school records', async () => {
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    coreRepository.projects.getProjectGeography.mockResolvedValue({
      project: { id: 7, scopeType: 'regional', countryCode: 'SA', scopeRegionCode: 'eastern', geographyVersion: 1 },
      areas: [{ projectAreaId: 1, code: 'EAST', name: 'Eastern', status: 'active', regionCode: 'eastern', cities: [] }, { projectAreaId: 2, code: 'WEST', name: 'Canceled West', status: 'canceled', regionCode: 'western', cities: [] }],
      registrySummary: { uniqueSchoolCount: 0, windowDeviceCount: 0, splitDeviceCount: 0 }, cityBreakdown: [], educationOfficeFacets: [],
    });
    coreRepository.projects.getProjectGeographyReferenceData.mockResolvedValue({ regions: [{ code: 'eastern', nameAr: 'الشرقية', nameEn: 'Eastern Region', cities: [] }, { code: 'western', nameAr: 'الغربية', nameEn: 'Western Region', cities: [] }] });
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
    expect(container.textContent).not.toContain('Canceled West');

    await act(async () => root.unmount());
    container.remove();
  });

  it('opens the school project setup from the dedicated new-project path', async () => {
    mockProjectId = 'new';
    coreRepository.projects.list.mockResolvedValue([]);
    coreRepository.projects.getGeographyReferenceData.mockResolvedValue({ regions: [
      { code: 'riyadh', nameAr: 'منطقة الرياض', nameEn: 'Riyadh Region', sortOrder: 10 },
      { code: 'eastern', nameAr: 'المنطقة الشرقية', nameEn: 'Eastern Region', sortOrder: 40 },
    ] });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<ProjectWorkspace />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain('Set up project plan');
    expect(container.textContent).toContain('Riyadh Region');
    expect(container.textContent).toContain('Eastern Region');
    expect(coreRepository.projects.getGeographyReferenceData).toHaveBeenCalledTimes(1);
    coreRepository.projects.create.mockResolvedValue({ projectId: 7 });
    await act(async () => {
      container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(coreRepository.projects.create).toHaveBeenCalledWith(expect.objectContaining({
      scopeType: 'national',
      countryCode: 'SA',
      scopeRegionCode: null,
      areas: expect.arrayContaining([
        expect.objectContaining({ regionCode: 'riyadh' }),
        expect.objectContaining({ regionCode: 'eastern' }),
      ]),
    }));
    expect(coreRepository.projects.getWorkspace).not.toHaveBeenCalledWith('new');

    await act(async () => root.unmount());
    container.remove();
  });

  it('fails closed when canonical project geography reference data cannot be loaded', async () => {
    mockProjectId = 'new';
    coreRepository.projects.list.mockResolvedValue([]);
    coreRepository.projects.getGeographyReferenceData.mockRejectedValue(new Error('reference unavailable'));
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<ProjectWorkspace />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.textContent).toContain('Could not load canonical project regions.');
    expect(container.querySelector('form')).toBeNull();
    await act(async () => root.unmount());
    container.remove();
  });

  it('shows the school registry in its own project tab', async () => {
    mockLocationSearch = '?section=registry';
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
    expect(container.querySelector('.project-inspection')).toBeNull();
    expect(container.textContent).toContain('0%');
    expect(container.textContent).not.toContain('100% closed');
    expect(coreRepository.projects.getExecution).toHaveBeenCalledWith(7, expect.objectContaining({ limit: 100 }));

    await act(async () => root.unmount());
    container.remove();
  });

  it('keeps inspection in its own permission-bound tab', async () => {
    mockLocationSearch = '?section=inspection';
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectWorkspace />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain('Inspection and closure queue');
    expect(container.querySelector('.project-execution')).toBeNull();
    await act(async () => root.unmount()); container.remove();
  });

  it('shows the persisted planning profile and version controls in the planning tab', async () => {
    mockLocationSearch = '?section=configuration';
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

  it('renders the final admin tabs with stable current-page semantics', async () => {
    mockLocationSearch = '?section=inspection';
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectWorkspace />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const navigation = container.querySelector('nav[aria-label="Project workspace sections"]');
    expect([...navigation.querySelectorAll('a')].map((link) => new URL(link.href).searchParams.get('section'))).toEqual([
      'overview', 'configuration', 'registry', 'execution', 'inspection', 'changes', 'reports', 'customers-audit',
    ]);
    expect(navigation.querySelector('[aria-current="page"]').textContent).toContain('Inspection');
    expect(container.querySelector('.project-status').textContent).toBe('Planned');
    await act(async () => root.unmount()); container.remove();
  });

  it('keeps customer linkage and audit reserved for admin', async () => {
    mockLocationSearch = '?section=customers-audit';
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectWorkspace />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain('Project customer access');
    expect(container.textContent).toContain('Project uploader access');
    expect(container.textContent).toContain('Project audit trail');

    mockRole = 'operations_manager';
    await act(async () => { root.render(<ProjectWorkspace />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).not.toContain('Customers and audit');
    expect(container.textContent).not.toContain('Project customer access');
    await act(async () => root.unmount()); container.remove();
  });

  it('renders the school import as preview-only when server capabilities deny commit and registry browsing', async () => {
    mockRole = 'excel_uploader';
    mockLocationSearch = '?section=registry';
    coreRepository.projects.getWorkspace.mockResolvedValue({
      ...workspaceData,
      capabilities: { canPreviewSiteImport: true, canCommitSiteImport: false, canBrowseRegistry: false },
    });
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectWorkspace />); await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(container.textContent).toContain('Import school registry');
    expect(container.textContent).not.toContain('Commit import');
    expect(container.textContent).not.toContain('Configuration and versions');
    expect(coreRepository.projects.listSites).not.toHaveBeenCalled();
    expect(coreRepository.projects.listSiteImports).not.toHaveBeenCalled();
    await act(async () => root.unmount()); container.remove();
  });

  it('defines keyboard-visible 44px targets and contained mobile report cards', () => {
    const projectCss = fs.readFileSync(path.join(__dirname, 'ProjectWorkspace.css'), 'utf8');
    const globalCss = fs.readFileSync(path.join(__dirname, '..', 'index.css'), 'utf8');
    expect(projectCss).toMatch(/project-workspace-tabs a[\s\S]*min-height:\s*44px/);
    expect(projectCss).toMatch(/project-workspace[\s\S]*overflow-x:\s*clip/);
    expect(projectCss).toMatch(/@media \(max-width:\s*760px\)[\s\S]*project-report-table tr[\s\S]*content-visibility:\s*auto/);
    expect(globalCss).toMatch(/workspace-sidebar-link:focus-visible/);
  });

  it('uses Arabic RTL and English LTR without changing role permissions', async () => {
    mockLang = 'ar';
    coreRepository.projects.getWorkspace.mockResolvedValue(workspaceData);
    const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
    await act(async () => { root.render(<ProjectWorkspace />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.querySelector('main.project-workspace').getAttribute('dir')).toBe('rtl');
    expect(container.querySelector('nav').textContent).toContain('نظرة عامة');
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
