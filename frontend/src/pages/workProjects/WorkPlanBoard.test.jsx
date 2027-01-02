import React, { act } from 'react';
import WorkPlanBoard from './WorkPlanBoard';
import { workProjectsApi } from '../../services/workProjectsApi';
import { choose, click, renderAt, type } from './testUtils';
import { APPROVED, DRAFT, PLAN } from './planFixtures';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../services/workProjectsApi', () => ({
  ...jest.requireActual('../../services/workProjectsApi'),
  workProjectsApi: { readPlan: jest.fn(), createPlanItem: jest.fn(), updatePlanItem: jest.fn(), movePlanItem: jest.fn(),
    withdrawPlanItem: jest.fn(), suggestPlan: jest.fn(), approvePlan: jest.fn() },
}));

const PROJECT = { id: 7, name: 'مشروع', status: 'active', targetDate: '2027-01-24' };
const OPTIONS = { clientRequestId: expect.stringMatching(/^[A-Za-z0-9_-]{8,100}$/) };
const failure = (code) => ({ response: { status: 409, data: { code } } });

const open = async (project = PROJECT) => {
  const view = await renderAt('/p', <WorkPlanBoard project={project} />);
  const { container } = view;
  const button = (text, root = container) => Array.from(root.querySelectorAll('button')).find((b) => b.textContent === text);
  const cell = (teamId, date) => container.querySelector(`td[data-team="${teamId}"][data-date="${date}"]`);
  return {
    ...view,
    button,
    cell,
    dialog: () => container.querySelector('[role="dialog"]'),
    status: () => container.querySelector('.work-notice')?.textContent || '',
    alerts: () => Array.from(container.querySelectorAll('[role="alert"]')).map((a) => a.textContent).join('|'),
    siteCard: (name) => Array.from(container.querySelectorAll('.work-plan-site')).find((c) => c.textContent.includes(name)),
    card: (name) => Array.from(container.querySelectorAll('.work-plan-item')).find((c) => c.textContent.includes(name)),
  };
};

const fire = async (element, name, data) => {
  const event = new Event(name, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: { setData: (key, value) => { data[key] = value; }, getData: (key) => data[key] || '' },
  });
  await act(async () => { element.dispatchEvent(event); });
  return event;
};
const drag = async (from, to) => {
  const data = {};
  await fire(from, 'dragstart', data);
  await fire(to, 'dragover', data);
  await fire(to, 'drop', data);
};

beforeEach(() => {
  Object.values(workProjectsApi).forEach((fn) => fn.mockReset().mockResolvedValue({}));
  workProjectsApi.readPlan.mockResolvedValue(PLAN);
});
afterEach(() => { document.body.innerHTML = ''; });

it('renders the teams, the days, the items, the load and the warnings', async () => {
  const view = await open();
  const { container } = view;
  expect(workProjectsApi.readPlan).toHaveBeenCalledWith(7, null, 7);
  expect(container.textContent).toContain('الأخضر جاهز، الأصفر ينقصه شرط، الأحمر فيه عائق، الأزرق موقع مقسوم على أكثر من فريق.');
  expect(container.textContent).toContain('لا يغيّر النظام خطة معتمدة دون موافقتك');
  expect(Array.from(container.querySelectorAll('.work-plan-grid thead th')).map((th) => th.textContent))
    .toEqual(['الفريق', 'الاثنين 01-04', 'الثلاثاء 01-05', 'الأربعاء 01-06', 'الخميس 01-07', 'الجمعة 01-08']);
  expect(Array.from(container.querySelectorAll('.work-plan-grid tbody th')).map((th) => th.textContent))
    .toEqual(['محسن 1سبليت 4/يوم · شباك 7/يوم', 'علي 1سبليت 4/يوم · شباك 7/يوم']);
  expect(view.card('ثانوية القطيف').classList.contains('work-plan-item--draft')).toBe(true);
  const approved = view.card('متوسطة العوامية');
  expect(approved.classList.contains('work-plan-item--approved')).toBe(true);
  expect(approved.textContent).toContain('متوسطة العوامية (1/3)');
  expect(approved.textContent).toContain('5 سبليت');
  expect(approved.textContent).toContain('فوق طاقة الفريق');
  const load = view.cell(1, '2027-01-04').querySelector('.work-plan-load');
  expect(load.textContent).toBe('125%');
  expect(load.classList.contains('is-over')).toBe(true);
  expect(view.cell(2, '2027-01-04').querySelector('.work-plan-load')).toBeNull();
  await view.unmount();
});

it('lists the unplanned sites with their readiness colour', async () => {
  const view = await open();
  expect(view.container.textContent).toContain('مواقع لم تُخطط بعد (4)');
  const pills = Array.from(view.container.querySelectorAll('.work-plan-site .work-pill'))
    .map((pill) => [pill.textContent, pill.className.replace('work-pill ', '')]);
  expect(pills).toEqual([['جاهز', 'is-ok'], ['ينقصه شرط', 'is-warn'], ['فيه عائق', 'is-bad'], ['تجاوز', 'is-ok']]);
  expect(view.siteCard('مدرسة صفوى').textContent).toContain('6 سبليت');
  await view.unmount();
});

it('opens the dialog prefilled when a site is dropped on a cell, and creates the item', async () => {
  workProjectsApi.createPlanItem.mockResolvedValue({ item: {} });
  const view = await open();
  await drag(view.siteCard('مدرسة صفوى'), view.cell(2, '2027-01-05'));
  expect(view.dialog().querySelector('[name="teamId"]').value).toBe('2');
  expect(view.dialog().querySelector('[name="workDate"]').value).toBe('2027-01-05');
  expect(view.dialog().querySelector('[name="qty-split"]').value).toBe('4');
  await click(view.button('حفظ', view.dialog()));
  expect(workProjectsApi.createPlanItem).toHaveBeenCalledWith(7,
    { siteId: 60, teamId: 2, equipmentTypeCode: 'split', workDate: '2027-01-05', qty: 4 }, OPTIONS);
  expect(view.dialog()).toBeNull();
  expect(workProjectsApi.readPlan).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it('opens the same dialog from the site button', async () => {
  const view = await open();
  await click(view.button('تخطيط…', view.siteCard('مدرسة الجش')));
  expect(view.dialog().querySelector('[name="teamId"]').value).toBe('1');
  // The first team is over capacity that day: nothing is proposed.
  expect(view.dialog().querySelector('[name="qty-window"]').value).toBe('');
  await choose(view.dialog().querySelector('[name="teamId"]'), '2');
  expect(view.dialog().querySelector('[name="qty-window"]').value).toBe('3');
  await view.unmount();
});

it('updates a draft dropped on another cell', async () => {
  const view = await open();
  await drag(view.card('ثانوية القطيف'), view.cell(2, '2027-01-06'));
  expect(workProjectsApi.updatePlanItem).toHaveBeenCalledWith(DRAFT.id,
    { expectedVersion: 1, changes: { teamId: 2, workDate: '2027-01-06' } }, OPTIONS);
  expect(view.dialog()).toBeNull();
  await view.unmount();
});

it('does nothing for a draft dropped on its own cell', async () => {
  const view = await open();
  await drag(view.card('ثانوية القطيف'), view.cell(1, '2027-01-04'));
  expect(workProjectsApi.updatePlanItem).not.toHaveBeenCalled();
  await view.unmount();
});

it('asks for a reason when an approved item is dropped', async () => {
  const view = await open();
  await drag(view.card('متوسطة العوامية'), view.cell(2, '2027-01-06'));
  expect(view.dialog().querySelector('h3').textContent).toBe('نقل مهمة: متوسطة العوامية');
  await click(view.button('حفظ', view.dialog()));
  expect(view.alerts()).toContain('السبب مطلوب.');
  expect(workProjectsApi.movePlanItem).not.toHaveBeenCalled();
  await type(view.dialog().querySelector('[name="reason"]'), 'المدرسة طلبت');
  await click(view.button('حفظ', view.dialog()));
  expect(workProjectsApi.movePlanItem).toHaveBeenCalledWith(APPROVED.id,
    { expectedVersion: 3, changes: { teamId: 2, workDate: '2027-01-06' }, reason: 'المدرسة طلبت' }, OPTIONS);
  expect(view.dialog()).toBeNull();
  await view.unmount();
});

it.each([
  ['ثانوية القطيف', 'updatePlanItem', 'WORK_REQUEST_CONFLICT', 'عدّل شخص آخر هذه البيانات، وتم تحديثها'],
  ['متوسطة العوامية', 'movePlanItem', 'WORK_PLAN_STATUS_INVALID', 'لا يمكن تنفيذ هذا على المهمة بحالتها الحالية.'],
])('keeps the message of a 409 on screen after the dialog of %s closes', async (name, method, code, message) => {
  workProjectsApi[method].mockRejectedValue(failure(code));
  const view = await open();
  await click(view.button('تعديل…', view.card(name)));
  await type(view.dialog().querySelector('[name="qty"]'), '1');
  const reason = view.dialog().querySelector('[name="reason"]');
  if (reason) await type(reason, 'سبب');
  await click(view.button('حفظ', view.dialog()));
  expect(view.dialog()).toBeNull();
  expect(view.alerts()).toBe(message);
  expect(workProjectsApi.readPlan).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it('clears the message of a refused quantity when the user goes back', async () => {
  workProjectsApi.updatePlanItem.mockRejectedValue(failure('WORK_PLAN_QTY_EXCEEDED'));
  const view = await open();
  await click(view.button('تعديل…', view.card('ثانوية القطيف')));
  await type(view.dialog().querySelector('[name="qty"]'), '9');
  await click(view.button('حفظ', view.dialog()));
  await click(view.button('رجوع', view.dialog()));
  expect(view.alerts()).toBe('');
  await view.unmount();
});

it('names the site in the label of each plan and edit button', async () => {
  const view = await open();
  expect(view.button('تخطيط…', view.siteCard('مدرسة صفوى')).getAttribute('aria-label')).toBe('تخطيط… مدرسة صفوى');
  expect(view.button('تعديل…', view.card('ثانوية القطيف')).getAttribute('aria-label')).toBe('تعديل… ثانوية القطيف');
  await view.unmount();
});

it('disables approval without drafts', async () => {
  workProjectsApi.readPlan.mockResolvedValue({ ...PLAN, teams: [PLAN.teams[1]], counts: { draft: 0, approved: 0 } });
  const view = await open();
  expect(view.button('اعتماد الخطة (0 مسودة)').disabled).toBe(true);
  await view.unmount();
});

it('confirms the approval with the warnings, sends the listed drafts and shows who was told', async () => {
  const warned = { ...DRAFT, warnings: ['not_ready'] };
  const teams = [{ ...PLAN.teams[0], days: { ...PLAN.teams[0].days,
    '2027-01-04': { load: 1.25, otherProjectsLoad: 0, items: [warned, APPROVED] } } }, PLAN.teams[1]];
  workProjectsApi.readPlan.mockResolvedValue({ ...PLAN, teams });
  workProjectsApi.approvePlan.mockResolvedValue({ items: [{}], warnings: {}, notified: 1 });
  const view = await open();
  await click(view.button('اعتماد الخطة (1 مسودة)'));
  expect(view.dialog().textContent).toContain('اعتماد 1 مهمة وإشعار مدراء الفنيين؟');
  expect(view.dialog().textContent).toContain('ثانوية القطيف · 2027-01-04 · محسن 1: الموقع غير جاهز');
  expect(workProjectsApi.approvePlan).not.toHaveBeenCalled();
  await click(view.button('تأكيد', view.dialog()));
  expect(workProjectsApi.approvePlan).toHaveBeenCalledWith(7, { itemIds: [DRAFT.id] }, OPTIONS);
  expect(view.status()).toBe('اعتُمدت 1 مهمة، وأُشعر 1 مدير');
  expect(workProjectsApi.readPlan).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it('approves at most 500 drafts at a time, the earliest first, and says so', async () => {
  const many = Array.from({ length: 501 }, (_, index) => ({ ...DRAFT, id: 1000 + index }));
  const teams = [{ ...PLAN.teams[0], days: { ...PLAN.teams[0].days,
    '2027-01-04': { load: 1, otherProjectsLoad: 0, items: many } } }, PLAN.teams[1]];
  workProjectsApi.readPlan.mockResolvedValue({ ...PLAN, teams });
  const view = await open();
  await click(view.button('اعتماد الخطة (501 مسودة)'));
  expect(view.dialog().textContent).toContain('اعتماد 500 مهمة وإشعار مدراء الفنيين؟');
  expect(view.dialog().textContent).toContain('الحد 500 مهمة في المرة: تبقى 1 مسودة لاعتماد لاحق.');
  await click(view.button('تأكيد', view.dialog()));
  expect(workProjectsApi.approvePlan).toHaveBeenCalledWith(7, { itemIds: many.slice(0, 500).map((i) => i.id) }, OPTIONS);
  await view.unmount();
});

it.each([
  [[60, 61], 'لم يتسع الاقتراح لـ 2 موقع — خطّطها يدويًا'],
  [[], null],
  [undefined, null],
])('reports the sites %p the suggestion could not place', async (unplacedSiteIds, message) => {
  workProjectsApi.suggestPlan.mockResolvedValue({ items: [{}], withdrawnCount: 0, unplacedSiteIds });
  const view = await open();
  await click(view.button('اقترح خطة الأيام القادمة'));
  expect(view.status()).toBe(`أضيفت 1 مسودة${message || ''}`);
  await view.unmount();
});

it('does not let a past draft be dragged, and saves it only on today or later', async () => {
  const past = { ...DRAFT, workDate: '2027-01-04' };
  const teams = [{ ...PLAN.teams[0], days: { ...PLAN.teams[0].days,
    '2027-01-04': { load: 0.5, otherProjectsLoad: 0, items: [past] } } }, PLAN.teams[1]];
  // Every visible day is past: the dialog still offers today.
  workProjectsApi.readPlan.mockResolvedValue({ ...PLAN, today: '2027-01-11', teams });
  const view = await open();
  expect(view.card('ثانوية القطيف').getAttribute('draggable')).toBe('false');
  await drag(view.card('ثانوية القطيف'), view.cell(2, '2027-01-06'));
  expect(workProjectsApi.updatePlanItem).not.toHaveBeenCalled();
  await click(view.button('تعديل…', view.card('ثانوية القطيف')));
  expect(view.dialog().textContent).toContain('مضى يوم هذه المسودة: اختر اليوم أو يومًا لاحقًا، أو احذفها.');
  await type(view.dialog().querySelector('[name="qty"]'), '1');
  expect(view.button('حفظ', view.dialog()).disabled).toBe(true);
  expect(view.button('حذف المسودة', view.dialog()).disabled).toBe(false);
  await choose(view.dialog().querySelector('[name="workDate"]'), '2027-01-11');
  await click(view.button('حفظ', view.dialog()));
  expect(workProjectsApi.updatePlanItem).toHaveBeenCalledWith(DRAFT.id,
    { expectedVersion: 1, changes: { workDate: '2027-01-11', qty: 1 } }, OPTIONS);
  await view.unmount();
});

it('shows the message of a 409 and reloads', async () => {
  workProjectsApi.approvePlan.mockRejectedValue(failure('WORK_PLAN_QTY_EXCEEDED'));
  const view = await open();
  await click(view.button('اعتماد الخطة (1 مسودة)'));
  await click(view.button('تأكيد', view.dialog()));
  expect(view.alerts()).toContain('الكمية أكبر من المتبقي للتخطيط في هذا الموقع.');
  expect(workProjectsApi.readPlan).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it('suggests over the visible days and says when the plan cannot meet the target', async () => {
  workProjectsApi.suggestPlan.mockResolvedValue({ items: [{}, {}], withdrawnCount: 0, forecast: { onTrack: false } });
  const view = await open();
  await click(view.button('اقترح خطة الأيام القادمة'));
  expect(workProjectsApi.suggestPlan).toHaveBeenCalledWith(7, { fromDate: '2027-01-04', days: 5 }, OPTIONS);
  expect(view.status()).toContain('أضيفت 2 مسودة');
  expect(view.status()).toContain('الخطة الحالية لا تكفي لإنهاء المشروع قبل 2027-01-24');
  expect(workProjectsApi.readPlan).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it.each([[{ onTrack: null }], [undefined]])('gives no off-track message for the forecast %p', async (forecast) => {
  workProjectsApi.suggestPlan.mockResolvedValue({ items: [{}], withdrawnCount: 0, forecast });
  const view = await open();
  await click(view.button('اقترح خطة الأيام القادمة'));
  expect(view.status()).toBe('أضيفت 1 مسودة');
  await view.unmount();
});

it('pages by seven days and returns to today', async () => {
  const view = await open();
  await click(view.button('الأيام التالية'));
  expect(workProjectsApi.readPlan).toHaveBeenLastCalledWith(7, '2027-01-11', 7);
  await click(view.button('الأيام السابقة'));
  expect(workProjectsApi.readPlan).toHaveBeenLastCalledWith(7, '2026-12-28', 7);
  await click(view.button('اليوم'));
  expect(workProjectsApi.readPlan).toHaveBeenLastCalledWith(7, null, 7);
  await view.unmount();
});

it('is read only for a project that is not active', async () => {
  const view = await open({ ...PROJECT, status: 'completed' });
  expect(view.button('اقترح خطة الأيام القادمة')).toBeUndefined();
  expect(view.button('تخطيط…')).toBeUndefined();
  expect(view.button('تعديل…')).toBeUndefined();
  expect(view.card('ثانوية القطيف').getAttribute('draggable')).toBe('false');
  await view.unmount();
});

it('shows the Arabic message when the plan cannot be read', async () => {
  workProjectsApi.readPlan.mockRejectedValue({ response: { data: { code: 'WORK_UNAVAILABLE' } } });
  const view = await open();
  expect(view.alerts()).toContain('الخدمة غير متاحة حاليًا');
  await view.unmount();
});
