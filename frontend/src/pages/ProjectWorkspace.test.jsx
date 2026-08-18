import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectWorkspace from './ProjectWorkspace';

jest.mock('react-router-dom', () => ({
  Link: ({ children, to }) => <a href={to}>{children}</a>,
  useNavigate: () => jest.fn(),
  useParams: () => ({ projectId: '7' }),
}));

jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'admin' } }),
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
    expect(container.textContent).toContain('Source presence');

    await act(async () => root.unmount());
    container.remove();
  });
});
