import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectCommandCenter from './ProjectCommandCenter';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: { projects: { getCommandCenter: jest.fn() } },
}));

const commandCenter = {
  source: {
    revision: 3,
    schoolCount: 1426,
    windowUnits: 4800,
    splitUnits: 2099,
    isNewerThanApprovedPlan: true,
  },
  profile: { availableTeamCount: 4, requiredCompletionDate: '2026-09-30' },
  approvedPlan: {
    versionNumber: 1,
    sourceRevision: 2,
    expectedCompletionDate: '2026-10-05',
    opportunityCompletionDate: '2026-09-27',
    requiredCompletionDate: '2026-09-30',
    riskLevel: 'red',
  },
  latestProposal: null,
  decisions: [
    { code: 'source_variance', severity: 'warning', context: { sourceRevision: 3, approvedSourceRevision: 2 } },
    { code: 'deadline_miss', severity: 'critical', context: {} },
  ],
  areaRows: [{
    projectAreaId: 11,
    areaName: 'Riyadh',
    schoolCount: 180,
    windowUnits: 520,
    splitUnits: 240,
    parallelWave: 1,
    recommendedTeamCount: 2,
    approvedTeamCount: 2,
    proposedStartDate: '2026-09-02',
    proposedCompletionDate: '2026-09-18',
    approvedStartDate: '2026-09-03',
    approvedCompletionDate: '2026-09-20',
    bufferedTeamDays: 12,
    slackWorkingDays: 4,
    riskLevel: 'amber',
  }],
  waves: [{ wave: 1, teamCount: 2, areas: [{ projectAreaId: 11, areaName: 'Riyadh' }] }],
};

global.IS_REACT_ACT_ENVIRONMENT = true;

async function renderCommandCenter(props = {}) {
  coreRepository.projects.getCommandCenter.mockResolvedValue(commandCenter);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ProjectCommandCenter projectId={7} lang="en" {...props} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

describe('ProjectCommandCenter', () => {
  afterEach(() => jest.clearAllMocks());

  it('leads with the approved deadline risk and pending decisions', async () => {
    const { container, root } = await renderCommandCenter();

    expect(container.querySelector('h2').textContent).toBe('Project command center');
    expect(container.textContent).toContain('Approved plan is late');
    expect(container.textContent).toContain('5 Oct 2026');
    expect(container.textContent).toContain('30 Sept 2026');
    expect(container.textContent).toContain('2 decisions require attention');

    await act(async () => root.unmount());
    container.remove();
  });

  it('warns when the school source is newer than the approved plan', async () => {
    const { container, root } = await renderCommandCenter();

    expect(container.textContent).toContain('School registry revision 3 is newer than approved plan revision 2');
    expect(container.textContent).toContain('Generate and approve a new plan before relying on its dates.');
    expect([...container.querySelectorAll('button')].some((button) => button.textContent.includes('Generate updated plan'))).toBe(true);

    await act(async () => root.unmount());
    container.remove();
  });

  it('shows real area and wave allocations without inventing execution percentages', async () => {
    const { container, root } = await renderCommandCenter();

    expect(container.textContent).toContain('Wave 1');
    expect(container.textContent).toContain('Riyadh');
    expect(container.textContent).toContain('180');
    expect(container.textContent).toContain('Window units');
    expect(container.textContent).toContain('Split units');
    expect(container.textContent).toContain('Team-days');
    expect(container.textContent).toContain('Slack');
    expect(container.textContent).not.toMatch(/\d+% complete/i);

    await act(async () => root.unmount());
    container.remove();
  });

  it('renders the same operational warning in Arabic RTL', async () => {
    const { container, root } = await renderCommandCenter({ lang: 'ar' });

    expect(container.firstElementChild.getAttribute('dir')).toBe('rtl');
    expect(container.textContent).toContain('نسخة سجل المدارس ٣ أحدث من نسخة الخطة المعتمدة ٢');
    expect(container.textContent).toContain('الخطة المعتمدة متأخرة');

    await act(async () => root.unmount());
    container.remove();
  });
});
