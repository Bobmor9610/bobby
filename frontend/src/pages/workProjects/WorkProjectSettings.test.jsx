import React from 'react';
import WorkProjectSettings, { EMPTY_MANDATORY_WARNING } from './WorkProjectSettings';
import { workProjectsApi } from '../../services/workProjectsApi';
import { click, renderAt, type } from './testUtils';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../services/workProjectsApi', () => ({
  ...jest.requireActual('../../services/workProjectsApi'),
  workProjectsApi: { updateSettings: jest.fn() },
}));

const PROJECT = { id: 7, status: 'active', version: 4,
  readinessMandatory: ['access_confirmed', 'install_date_agreed', 'ac_delivered', 'qty_available', 'no_blocking_issue'] };
const TYPES = [
  { code: 'split', labelAr: 'سبليت', defaultDailyCapacity: 6 },
  { code: 'window', labelAr: 'شباك', defaultDailyCapacity: 7 },
];
const CONFLICT = { response: { data: { code: 'WORK_REQUEST_CONFLICT' } } };

const onProjectChanged = jest.fn();
const open = async (project = PROJECT) => {
  const view = await renderAt('/', (
    <WorkProjectSettings equipmentTypes={TYPES} onProjectChanged={onProjectChanged} project={project} />
  ));
  const { container } = view;
  const field = (name) => container.querySelector(`[name="${name}"]`);
  const save = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'حفظ');
  return { ...view, field, save };
};

beforeEach(() => {
  onProjectChanged.mockReset().mockResolvedValue();
  workProjectsApi.updateSettings.mockReset().mockResolvedValue({});
});
afterEach(() => { document.body.innerHTML = ''; });

it('shows the eight conditions with the derived ones marked and the default capacities', async () => {
  const view = await open();
  const boxes = Array.from(view.container.querySelectorAll('input[type="checkbox"]'));
  expect(boxes.map((box) => [box.closest('label').textContent, box.checked])).toEqual([
    ['الدخول مؤكد', true], ['الموعد متفق عليه', true], ['التوريد كامل (يُحسب تلقائياً)', true],
    ['الكمية المطلوبة متوفرة', true], ['مكان التركيب واضح', false], ['إذن فك القديم', false],
    ['المواد متوفرة', false], ['لا يوجد عائق (يُحسب تلقائياً)', true],
  ]);
  expect(view.container.textContent).toContain('الشروط الإلزامية للجاهزية');
  expect(view.field('capacity-split').value).toBe('6');
  expect(view.field('capacity-window').value).toBe('7');
  expect(view.save().disabled).toBe(true);
  await view.unmount();
});

it('sends only the changed capacity with the project version', async () => {
  const view = await open();
  await type(view.field('capacity-window'), '٩');
  await click(view.save());
  expect(workProjectsApi.updateSettings).toHaveBeenCalledWith(7, { expectedVersion: 4, capacities: { window: 9 } },
    { clientRequestId: expect.any(String) });
  expect(onProjectChanged).toHaveBeenCalledTimes(1);
  expect(view.container.querySelector('[role="status"]').textContent).toBe('تم الحفظ.');
  await view.unmount();
});

it('sends only the mandatory set, in the condition order, and nothing when it is put back', async () => {
  const view = await open();
  await click(view.field('access_confirmed'));
  await click(view.field('access_confirmed'));
  expect(view.save().disabled).toBe(true);
  await click(view.field('materials_available'));
  await click(view.field('ac_delivered'));
  await click(view.save());
  expect(workProjectsApi.updateSettings.mock.calls[0][1]).toEqual({ expectedVersion: 4,
    readinessMandatory: ['access_confirmed', 'install_date_agreed', 'qty_available', 'materials_available', 'no_blocking_issue'] });
  await view.unmount();
});

const MANDATORY = PROJECT.readinessMandatory;
const button = (view, text) => Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === text);
const warning = (view) => view.container.querySelector('[role="alertdialog"]');

it('asks before saving a project with no mandatory condition, and saves only on yes', async () => {
  const view = await open();
  for (const key of MANDATORY) await click(view.field(key));
  await click(view.save());
  expect(workProjectsApi.updateSettings).not.toHaveBeenCalled();
  expect(warning(view).textContent).toContain(EMPTY_MANDATORY_WARNING);
  await click(button(view, 'رجوع'));
  expect(warning(view)).toBeNull();
  expect(workProjectsApi.updateSettings).not.toHaveBeenCalled();
  await click(view.save());
  await click(button(view, 'نعم، احفظ'));
  expect(workProjectsApi.updateSettings.mock.calls[0][1]).toEqual({ expectedVersion: 4, readinessMandatory: [] });
  expect(warning(view)).toBeNull();
  await view.unmount();
});

it('does not warn while one mandatory condition is left, nor when only a capacity changes on an empty set', async () => {
  const view = await open();
  for (const key of MANDATORY.slice(1)) await click(view.field(key));
  await click(view.save());
  expect(warning(view)).toBeNull();
  expect(workProjectsApi.updateSettings.mock.calls[0][1]).toEqual({ expectedVersion: 4, readinessMandatory: ['access_confirmed'] });
  await view.unmount();
  const empty = await open({ ...PROJECT, readinessMandatory: [] });
  await type(empty.field('capacity-split'), '8');
  await click(empty.save());
  expect(warning(empty)).toBeNull();
  expect(workProjectsApi.updateSettings.mock.calls[1][1]).toEqual({ expectedVersion: 4, capacities: { split: 8 } });
  await empty.unmount();
});

it('refuses an empty or out of range capacity', async () => {
  const view = await open();
  await type(view.field('capacity-split'), '');
  await click(view.save());
  expect(view.container.querySelector('[role="alert"]').textContent).toBe('السعة رقم صحيح من 1 إلى 100.');
  await type(view.field('capacity-split'), '0');
  await click(view.save());
  expect(workProjectsApi.updateSettings).not.toHaveBeenCalled();
  await view.unmount();
});

it('says in Arabic that someone else changed the project, reloads it and drops the edits', async () => {
  workProjectsApi.updateSettings.mockRejectedValue(CONFLICT);
  const view = await open();
  await type(view.field('capacity-split'), '9');
  await click(view.save());
  expect(view.container.querySelector('[role="alert"]').textContent).toContain('عدّل شخص آخر');
  expect(onProjectChanged).toHaveBeenCalledTimes(1);
  expect(view.field('capacity-split').value).toBe('6');
  expect(view.save().disabled).toBe(true);
  await view.unmount();
});

it('is read only on a project that is not active', async () => {
  const view = await open({ ...PROJECT, status: 'cancelled' });
  expect(view.save()).toBeUndefined();
  expect(Array.from(view.container.querySelectorAll('input')).every((input) => input.disabled)).toBe(true);
  await view.unmount();
});
