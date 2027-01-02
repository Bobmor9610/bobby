import React from 'react';
import WorkPlanItemDialog from './WorkPlanItemDialog';
import { workProjectsApi } from '../../services/workProjectsApi';
import useWorkCommand from './useWorkCommand';
import { choose, click, renderAt, type } from './testUtils';
import { APPROVED, DRAFT, PLAN } from './planFixtures';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../services/workProjectsApi', () => ({
  ...jest.requireActual('../../services/workProjectsApi'),
  workProjectsApi: { createPlanItem: jest.fn(), updatePlanItem: jest.fn(), movePlanItem: jest.fn(), withdrawPlanItem: jest.fn() },
}));

const OPTIONS = { clientRequestId: expect.stringMatching(/^[A-Za-z0-9_-]{8,100}$/) };
const SITE = {
  siteId: 60, siteName: 'مدرسة صفوى',
  lines: [{ code: 'split', labelAr: 'سبليت', unplanned: 6 }, { code: 'window', labelAr: 'شباك', unplanned: 2 }],
};
const onClose = jest.fn();
const onStale = jest.fn();

function Harness(props) {
  const command = useWorkCommand(() => {});
  return <WorkPlanItemDialog command={command} onClose={onClose} onStale={onStale} plan={PLAN} projectId={7} {...props} />;
}
const open = async (props) => {
  const view = await renderAt('/p', <Harness {...props} />);
  const button = (text) => Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === text);
  const field = (name) => view.container.querySelector(`[name="${name}"]`);
  const alerts = () => view.container.querySelector('[role="alert"]')?.textContent || '';
  return { ...view, button, field, alerts };
};

beforeEach(() => {
  onClose.mockReset();
  onStale.mockReset();
  Object.values(workProjectsApi).forEach((fn) => fn.mockReset().mockResolvedValue({}));
});
afterEach(() => { document.body.innerHTML = ''; });

it('creates one item per type with a quantity, typed in Arabic digits', async () => {
  const view = await open({ mode: 'create', site: SITE, teamId: 2, workDate: '2027-01-05' });
  expect(view.field('qty-split').value).toBe('4');
  expect(view.field('qty-window').value).toBe('2');
  await type(view.field('qty-split'), '٣');
  await click(view.button('حفظ'));
  expect(workProjectsApi.createPlanItem.mock.calls.map((call) => call[1])).toEqual([
    { siteId: 60, teamId: 2, equipmentTypeCode: 'split', workDate: '2027-01-05', qty: 3 },
    { siteId: 60, teamId: 2, equipmentTypeCode: 'window', workDate: '2027-01-05', qty: 2 },
  ]);
  expect(onClose).toHaveBeenCalled();
  await view.unmount();
});

it('does not send a created type again after the other one failed', async () => {
  workProjectsApi.createPlanItem.mockResolvedValueOnce({}).mockRejectedValueOnce(
    { response: { status: 409, data: { code: 'WORK_PLAN_QTY_EXCEEDED' } } });
  const view = await open({ mode: 'create', site: SITE, teamId: 2, workDate: '2027-01-05' });
  await click(view.button('حفظ'));
  expect(view.alerts()).toContain('الكمية أكبر من المتبقي');
  expect(onClose).not.toHaveBeenCalled();
  expect(view.field('qty-split').value).toBe('');
  await type(view.field('qty-window'), '1');
  await click(view.button('حفظ'));
  expect(workProjectsApi.createPlanItem).toHaveBeenCalledTimes(3);
  expect(workProjectsApi.createPlanItem.mock.calls[2][1].equipmentTypeCode).toBe('window');
  await view.unmount();
});

it.each([['', 'أدخل كمية لنوع واحد على الأقل.'], ['2.5', 'الكمية رقم صحيح من 1 إلى 10000.']])(
  'refuses the quantities "%s"', async (value, message) => {
    const view = await open({ mode: 'create', site: SITE, teamId: 2, workDate: '2027-01-05' });
    await type(view.field('qty-split'), value);
    await type(view.field('qty-window'), '');
    await click(view.button('حفظ'));
    expect(view.alerts()).toBe(message);
    expect(workProjectsApi.createPlanItem).not.toHaveBeenCalled();
    await view.unmount();
  },
);

it('sends only what changed in a draft', async () => {
  const view = await open({ mode: 'edit', item: DRAFT });
  expect(view.button('حفظ').disabled).toBe(true);
  await type(view.field('qty'), '٧');
  await choose(view.field('workDate'), '2027-01-08');
  await click(view.button('حفظ'));
  expect(workProjectsApi.updatePlanItem).toHaveBeenCalledWith(101,
    { expectedVersion: 1, changes: { workDate: '2027-01-08', qty: 7 } }, OPTIONS);
  await view.unmount();
});

it('asks before discarding a draft', async () => {
  const view = await open({ mode: 'edit', item: DRAFT });
  await click(view.button('حذف المسودة'));
  expect(view.container.textContent).toContain('حذف المسودة؟');
  expect(workProjectsApi.withdrawPlanItem).not.toHaveBeenCalled();
  await click(view.button('تأكيد'));
  expect(workProjectsApi.withdrawPlanItem).toHaveBeenCalledWith(101, { expectedVersion: 1 }, OPTIONS);
  expect(onClose).toHaveBeenCalled();
  await view.unmount();
});

it('needs a reason to withdraw an approved item', async () => {
  const view = await open({ mode: 'move', item: APPROVED });
  await click(view.button('سحب المهمة'));
  await click(view.button('تأكيد'));
  expect(view.alerts()).toBe('السبب مطلوب.');
  await type(view.field('reason'), 'سبب');
  await click(view.button('تأكيد'));
  expect(workProjectsApi.withdrawPlanItem).toHaveBeenCalledWith(102, { expectedVersion: 3, reason: 'سبب' }, OPTIONS);
  await view.unmount();
});

it('reports a conflict as stale, not as a close by the user', async () => {
  workProjectsApi.updatePlanItem.mockRejectedValue({ response: { status: 409, data: { code: 'WORK_REQUEST_CONFLICT' } } });
  const view = await open({ mode: 'edit', item: DRAFT });
  await type(view.field('qty'), '3');
  await click(view.button('حفظ'));
  expect(onStale).toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  await view.unmount();
});
