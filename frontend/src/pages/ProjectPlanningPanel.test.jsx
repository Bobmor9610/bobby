import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectPlanningPanel from './ProjectPlanningPanel';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    projects: {
      getPlanningProfile: jest.fn(),
      updatePlanningProfile: jest.fn(),
      proposePlan: jest.fn(),
      listPlans: jest.fn(),
      approvePlan: jest.fn(),
    },
  },
}));

const profile = {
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
  productivityChangeReason: '',
  version: 1,
  isPersisted: true,
};

const proposedPlan = {
  id: 31,
  versionNumber: 2,
  status: 'proposed',
  sourceRevision: 3,
  profileVersion: 1,
  expectedCompletionDate: '2026-09-24',
  opportunityCompletionDate: '2026-09-20',
  requiredCompletionDate: '2026-09-30',
  riskLevel: 'green',
  reasonCodes: [],
  areaItems: [{
    projectAreaId: 11,
    recommendedTeamCount: 2,
    approvedTeamCount: 2,
    parallelWave: 1,
    proposedStartDate: '2026-09-02',
    proposedCompletionDate: '2026-09-12',
    slackWorkingDays: 10,
    riskLevel: 'green',
  }],
};

global.IS_REACT_ACT_ENVIRONMENT = true;

async function renderPanel(props = {}, { plans = [], planningProfile = profile } = {}) {
  coreRepository.projects.getPlanningProfile.mockResolvedValue({ profile: planningProfile });
  coreRepository.projects.listPlans.mockResolvedValue({ plans });
  coreRepository.projects.updatePlanningProfile.mockResolvedValue({ profile: { ...profile, version: 2 } });
  coreRepository.projects.proposePlan.mockResolvedValue({ planVersionId: 31, plan: { summary: proposedPlan, areaItems: proposedPlan.areaItems } });
  coreRepository.projects.approvePlan.mockResolvedValue({ planVersionId: 31, status: 'approved' });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ProjectPlanningPanel projectId={7} lang="en" {...props} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

function field(container, label) {
  return container.querySelector(`[aria-label="${label}"]`);
}

function changeField(element, value) {
  const prototype = element instanceof HTMLSelectElement
    ? HTMLSelectElement.prototype
    : element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('ProjectPlanningPanel', () => {
  afterEach(() => jest.clearAllMocks());

  it('shows conservative committed rates and labels opportunity separately', async () => {
    const { container, root } = await renderPanel();

    expect(container.textContent).toContain('7 window units / team / day');
    expect(container.textContent).toContain('4 split units / team / day');
    expect(container.textContent).toContain('Opportunity: 8 window, 5 split');

    await act(async () => root.unmount());
    container.remove();
  });

  it('requires a reason before saving increased productivity', async () => {
    const { container, root } = await renderPanel();
    const save = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Save assumptions'));

    await act(async () => {
      changeField(field(container, 'Window productivity'), '8');
    });
    expect(save.disabled).toBe(true);

    await act(async () => {
      changeField(field(container, 'Reason for productivity change'), 'Measured pilot performance');
    });
    expect(save.disabled).toBe(false);

    await act(async () => root.unmount());
    container.remove();
  });

  it('keeps an unsaved draft visible when the profile version conflicts', async () => {
    const conflict = new Error('changed');
    conflict.response = { status: 409, data: { code: 'PROJECT_PROFILE_VERSION_CONFLICT' } };
    const { container, root } = await renderPanel();
    coreRepository.projects.updatePlanningProfile.mockRejectedValueOnce(conflict);

    await act(async () => {
      changeField(field(container, 'Available teams'), '6');
      container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain('changed elsewhere');
    expect(field(container, 'Available teams').value).toBe('6');
    expect(coreRepository.projects.getPlanningProfile).toHaveBeenCalledTimes(2);

    await act(async () => root.unmount());
    container.remove();
  });

  it('requires an approval reason after an area override', async () => {
    const { container, root } = await renderPanel({}, { plans: [proposedPlan] });
    const approve = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Approve plan'));

    await act(async () => {
      changeField(field(container, 'Approved teams - 11'), '3');
    });
    expect(approve.disabled).toBe(true);

    await act(async () => {
      changeField(field(container, 'Approval reason'), 'Team allocation changed after field review');
    });
    expect(approve.disabled).toBe(false);

    await act(async () => root.unmount());
    container.remove();
  });

  it('blocks approval when the proposal uses an older planning profile', async () => {
    const changedProfile = { ...profile, version: 2 };
    const { container, root } = await renderPanel({}, { plans: [proposedPlan], planningProfile: changedProfile });
    const approve = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Approve plan'));

    expect(container.textContent).toContain('planning assumptions changed');
    expect(approve.disabled).toBe(true);

    await act(async () => root.unmount());
    container.remove();
  });

  it('blocks approval when an override completion date precedes its start date', async () => {
    const { container, root } = await renderPanel({}, { plans: [proposedPlan] });
    const approve = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('Approve plan'));

    await act(async () => {
      changeField(field(container, 'Approved start - 11'), '2026-09-20');
      changeField(field(container, 'Approved completion - 11'), '2026-09-10');
    });

    expect(container.textContent).toContain('completion must be on or after its start');
    expect(approve.disabled).toBe(true);

    await act(async () => root.unmount());
    container.remove();
  });

  it('does not offer an older abandoned proposal after a newer plan is approved', async () => {
    const approved = { ...proposedPlan, id: 42, versionNumber: 3, status: 'approved' };
    const abandoned = { ...proposedPlan, id: 31, versionNumber: 2, status: 'proposed' };
    const { container, root } = await renderPanel({}, { plans: [approved, abandoned] });

    expect([...container.querySelectorAll('button')].some((button) => button.textContent.includes('Approve plan'))).toBe(false);
    expect(container.textContent).toContain('No proposal has been generated yet.');

    await act(async () => root.unmount());
    container.remove();
  });

  it('renders the same rate distinction in Arabic RTL', async () => {
    const { container, root } = await renderPanel({ lang: 'ar' });

    expect(container.firstElementChild.getAttribute('dir')).toBe('rtl');
    expect(container.textContent).toContain('7 مكيف شباك / فريق / يوم');
    expect(container.textContent).toContain('فرصة التحسين: 8 شباك، 5 إسبليت');

    await act(async () => root.unmount());
    container.remove();
  });
});
