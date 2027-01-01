import React from 'react';
import WorkTeamsPage from './WorkTeamsPage';
import { workProjectsApi } from '../../services/workProjectsApi';
import { choose, click, renderAt, type } from './testUtils';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../services/workProjectsApi', () => ({
  ...jest.requireActual('../../services/workProjectsApi'),
  workProjectsApi: {
    listTeams: jest.fn(), teamCandidates: jest.fn(), addTeam: jest.fn(), updateTeam: jest.fn(), setTeamActive: jest.fn(),
  },
}));

const PROJECT = { id: 7, status: 'active' };
const TYPES = [
  { code: 'split', labelAr: 'سبليت', defaultDailyCapacity: 6 },
  { code: 'window', labelAr: 'شباك', defaultDailyCapacity: 7 },
];
const TEAM = {
  id: 4, managerTechnicianId: 11, managerName: 'أحمد', managerPhone: '0501234567', active: true, version: 3, deactivateReason: null,
  capacities: [
    { code: 'split', labelAr: 'سبليت', dailyCapacity: 5, isOverride: true },
    { code: 'window', labelAr: 'شباك', dailyCapacity: 7, isOverride: false },
  ],
  members: [{ id: 21, name: 'سالم' }, { id: 22, name: 'فهد' }],
  otherProjects: [{ id: 8, name: 'مشروع الدمام' }, { id: 9, name: 'مشروع الجبيل' }],
};
const OLD = { ...TEAM, id: 2, managerName: 'بدر', managerPhone: null, active: false, version: 5,
  deactivateReason: 'انتهى العقد', members: [], otherProjects: [] };
const CONFLICT = { response: { data: { code: 'WORK_REQUEST_CONFLICT' } } };

const open = async (project = PROJECT) => {
  const view = await renderAt('/', <WorkTeamsPage equipmentTypes={TYPES} project={project} />);
  const { container } = view;
  const cards = () => Array.from(container.querySelectorAll('.work-team'));
  const button = (text, root = container) => Array.from(root.querySelectorAll('button')).find((b) => b.textContent === text);
  const field = (name) => container.querySelector(`[name="${name}"]`);
  return { ...view, cards, button, field };
};

beforeEach(() => {
  workProjectsApi.listTeams.mockReset().mockResolvedValue({ teams: [OLD, TEAM] });
  workProjectsApi.teamCandidates.mockReset().mockResolvedValue({ managers: [
    { technicianId: 11, name: 'أحمد', zone: 'القطيف', memberCount: 2, inProject: true },
    { technicianId: 12, name: 'خالد', zone: null, memberCount: 0, inProject: false },
  ] });
  ['addTeam', 'updateTeam', 'setTeamActive'].forEach((name) => workProjectsApi[name].mockReset().mockResolvedValue({}));
});
afterEach(() => { document.body.innerHTML = ''; });

it('shows a card per team, inactive ones last, with capacities, members and other projects', async () => {
  const view = await open();
  expect(workProjectsApi.listTeams).toHaveBeenCalledWith(7);
  const [first, last] = view.cards();
  expect(first.querySelector('h3').textContent).toBe('فريق أحمد');
  expect(first.textContent).toContain('0501234567');
  expect(first.textContent).toContain('سالم');
  expect(first.textContent).toContain('5 (مخصص)');
  expect(first.textContent).toContain('7 (افتراضي)');
  expect(first.textContent).toContain('يعمل أيضاً في: مشروع الدمام، مشروع الجبيل');
  expect(first.textContent).not.toContain('غير نشط');
  expect(last.querySelector('h3').textContent).toContain('فريق بدر');
  expect(last.textContent).toContain('غير نشط');
  expect(last.textContent).toContain('انتهى العقد');
  expect(last.textContent).toContain('لا يوجد فنيون مسجلون لهذا المدير');
  expect(last.textContent).not.toContain('يعمل أيضاً');
  await view.unmount();
});

it('sends only the changed capacity; an emptied field returns to the default', async () => {
  const view = await open();
  await click(view.button('تعديل السعة', view.cards()[0]));
  expect(view.field('capacity-split').value).toBe('5');
  expect(view.field('capacity-window').value).toBe('');
  expect(view.field('capacity-window').placeholder).toBe('افتراضي: 7');
  expect(view.button('حفظ').disabled).toBe(true);
  await type(view.field('capacity-split'), '');
  await click(view.button('حفظ'));
  expect(workProjectsApi.updateTeam).toHaveBeenCalledWith(4, { expectedVersion: 3, capacities: { split: null } },
    { clientRequestId: expect.any(String) });
  expect(workProjectsApi.listTeams).toHaveBeenCalledTimes(2);
  expect(view.field('capacity-split')).toBeNull();
  await view.unmount();
});

it('accepts Arabic digits and refuses a capacity outside 1 to 100', async () => {
  const view = await open();
  await click(view.button('تعديل السعة', view.cards()[0]));
  await type(view.field('capacity-window'), '101');
  await click(view.button('حفظ'));
  expect(view.container.querySelector('[role="alert"]').textContent).toBe('السعة رقم صحيح من 1 إلى 100.');
  expect(workProjectsApi.updateTeam).not.toHaveBeenCalled();
  await type(view.field('capacity-window'), '١٢');
  await click(view.button('حفظ'));
  expect(workProjectsApi.updateTeam.mock.calls[0][1]).toEqual({ expectedVersion: 3, capacities: { window: 12 } });
  await view.unmount();
});

it('says in Arabic that someone else changed the team, reloads and closes the form', async () => {
  workProjectsApi.updateTeam.mockRejectedValue(CONFLICT);
  const view = await open();
  await click(view.button('تعديل السعة', view.cards()[0]));
  await type(view.field('capacity-split'), '9');
  await click(view.button('حفظ'));
  expect(view.container.querySelector('[role="alert"]').textContent).toContain('عدّل شخص آخر');
  expect(workProjectsApi.listTeams).toHaveBeenCalledTimes(2);
  expect(view.field('capacity-split')).toBeNull();
  await view.unmount();
});

it('deactivates with a reason only and reactivates without one', async () => {
  const view = await open();
  await click(view.button('تعطيل', view.cards()[0]));
  await click(view.button('تأكيد'));
  expect(view.container.querySelector('[role="dialog"]').textContent).toContain('السبب مطلوب.');
  expect(workProjectsApi.setTeamActive).not.toHaveBeenCalled();
  await type(view.field('reason'), ' غادر المدير ');
  await click(view.button('تأكيد'));
  expect(workProjectsApi.setTeamActive).toHaveBeenCalledWith(4, { expectedVersion: 3, active: false, reason: 'غادر المدير' },
    { clientRequestId: expect.any(String) });
  expect(view.container.querySelector('[role="dialog"]')).toBeNull();
  await click(view.button('إعادة التفعيل', view.cards()[1]));
  expect(workProjectsApi.setTeamActive).toHaveBeenLastCalledWith(2, { expectedVersion: 5, active: true },
    { clientRequestId: expect.any(String) });
  await view.unmount();
});

it('adds a team from the candidates, with those already in the project disabled', async () => {
  const view = await open();
  await click(view.button('إضافة فريق'));
  expect(workProjectsApi.teamCandidates).toHaveBeenCalledWith(7);
  const options = Array.from(view.field('managerTechnicianId').options);
  expect(options.map((option) => [option.value, option.disabled]))
    .toEqual([['', false], ['11', true], ['12', false]]);
  expect(options[1].textContent).toContain('مضاف');
  expect(options[2].textContent).not.toContain('مضاف');
  expect(view.button('إضافة').disabled).toBe(true);
  await choose(view.field('managerTechnicianId'), '12');
  await click(view.button('إضافة'));
  expect(workProjectsApi.addTeam).toHaveBeenCalledWith(7, { managerTechnicianId: 12 }, { clientRequestId: expect.any(String) });
  expect(workProjectsApi.listTeams).toHaveBeenCalledTimes(2);
  expect(view.field('managerTechnicianId')).toBeNull();
  await view.unmount();
});

it('offers no change on a project that is not active', async () => {
  const view = await open({ id: 7, status: 'completed' });
  expect(view.cards()).toHaveLength(2);
  expect(view.container.querySelectorAll('button')).toHaveLength(0);
  await view.unmount();
});

it('says so when there are no teams, and shows a load failure in Arabic', async () => {
  workProjectsApi.listTeams.mockResolvedValue({ teams: [] });
  const empty = await open();
  expect(empty.container.textContent).toContain('لا توجد فرق بعد.');
  await empty.unmount();
  workProjectsApi.listTeams.mockRejectedValue({ response: { data: { code: 'WORK_UNAVAILABLE' } } });
  const failed = await open();
  expect(failed.container.querySelector('[role="alert"]').textContent).toContain('الخدمة غير متاحة');
  await failed.unmount();
});
