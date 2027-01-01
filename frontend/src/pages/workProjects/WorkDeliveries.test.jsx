import React from 'react';
import WorkDeliveries from './WorkDeliveries';
import { workProjectsApi } from '../../services/workProjectsApi';
import { choose, click, press, renderAt, type } from './testUtils';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../services/workProjectsApi', () => ({
  ...jest.requireActual('../../services/workProjectsApi'),
  workProjectsApi: { addDelivery: jest.fn(), updateDelivery: jest.fn() },
}));

const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const TYPES = [{ id: 1, code: 'split', labelAr: 'سبليت' }, { id: 2, code: 'window', labelAr: 'شباك' }];
const row = (overrides = {}) => ({
  id: 5, siteId: 51, code: 'split', labelAr: 'سبليت', qty: 12, receivedQty: null, plannedDate: '2027-01-10',
  deliveredAt: null, status: 'scheduled', vehicle: 'أ ب ج 123', driver: 'سالم', referenceNumber: 'DN-7',
  receivingPerson: null, note: null, statusReason: null, version: 2, ...overrides,
});

const open = async (props = {}) => {
  const onChanged = jest.fn();
  const view = await renderAt('/', (
    <WorkDeliveries deliveries={[row()]} equipmentTypes={TYPES} onChanged={onChanged} siteId={51} {...props} />
  ));
  const buttons = (root) => Array.from(root.querySelectorAll('button'));
  return {
    ...view,
    onChanged,
    rows: () => Array.from(view.container.querySelectorAll('tbody tr')),
    button: (text, root = view.container) => buttons(root).find((b) => b.textContent === text),
    moves: () => Array.from(view.container.querySelectorAll('.work-row-menu button')).map((b) => b.textContent),
    field: (name) => view.container.querySelector(`[name="${name}"]`),
    dialog: () => view.container.querySelector('[role="dialog"]'),
    notice: () => view.container.querySelector('.work-notice')?.textContent || '',
    alert: () => view.container.querySelector('[role="alert"]')?.textContent || '',
  };
};

beforeEach(() => {
  Object.values(workProjectsApi).forEach((fn) => fn.mockReset());
  workProjectsApi.addDelivery.mockResolvedValue({ delivery: row(), warnings: [] });
  workProjectsApi.updateDelivery.mockResolvedValue({ delivery: row(), warnings: [] });
});
afterEach(() => { document.body.innerHTML = ''; });

it('lists a delivery and offers every other status from scheduled', async () => {
  const view = await open();
  const text = view.rows()[0].textContent;
  ['سبليت', '12', '2027-01-10', 'مجدول', 'أ ب ج 123', 'سالم', 'DN-7'].forEach((part) => expect(text).toContain(part));
  expect(view.moves()).toEqual(['في الطريق', 'تم التوريد', 'توريد جزئي', 'مشكلة', 'ملغى']);
  await view.unmount();
});

it.each([
  ['delivered', ['ملغى']],
  ['partial', ['ملغى']],
  ['cancelled', []],
  ['problem', ['مجدول', 'في الطريق', 'تم التوريد', 'توريد جزئي', 'ملغى']],
])('offers only the allowed moves from %s', async (status, moves) => {
  const view = await open({ deliveries: [row({ status, receivedQty: status === 'partial' ? 4 : null })] });
  expect(view.moves()).toEqual(moves);
  expect(view.container.textContent.includes('لإكمال الكمية أضف توريداً جديداً')).toBe(status === 'partial');
  await view.unmount();
});

it('marks delivered with the whole quantity and the time now, asking nothing', async () => {
  const view = await open();
  await click(view.button('تم التوريد'));
  expect(view.dialog()).toBeNull();
  expect(workProjectsApi.updateDelivery).toHaveBeenCalledWith(5, {
    expectedVersion: 2, changes: { status: 'delivered', receivedQty: 12, deliveredAt: expect.stringMatching(INSTANT) },
  }, { clientRequestId: expect.stringMatching(REQUEST_ID) });
  expect(view.onChanged).toHaveBeenCalled();
  await view.unmount();
});

it('asks the received quantity for a partial delivery and keeps it below the quantity', async () => {
  const view = await open();
  await click(view.button('توريد جزئي'));
  await type(view.field('receivedQty'), '12');
  await click(view.button('تأكيد', view.dialog()));
  expect(view.dialog().textContent).toContain('الكمية المستلمة من 1 إلى 11.');
  expect(workProjectsApi.updateDelivery).not.toHaveBeenCalled();
  await type(view.field('receivedQty'), '٤');
  await click(view.button('تأكيد', view.dialog()));
  expect(workProjectsApi.updateDelivery.mock.calls[0][1]).toEqual({
    expectedVersion: 2, changes: { status: 'partial', receivedQty: 4, deliveredAt: expect.stringMatching(INSTANT) },
  });
  expect(view.dialog()).toBeNull();
  await view.unmount();
});

it.each([['مشكلة', 'problem'], ['ملغى', 'cancelled']])('asks a reason for %s', async (label, status) => {
  const view = await open();
  await click(view.button(label));
  await click(view.button('تأكيد', view.dialog()));
  expect(view.dialog().textContent).toContain('السبب مطلوب.');
  await type(view.dialog().querySelector('textarea'), 'تعطلت المركبة');
  await click(view.button('تأكيد', view.dialog()));
  expect(workProjectsApi.updateDelivery.mock.calls[0][1]).toEqual({
    expectedVersion: 2, changes: { status, reason: 'تعطلت المركبة' },
  });
  await view.unmount();
});

it('adds a delivery from Arabic-Indic input, leaves blank fields out and notes over_need', async () => {
  workProjectsApi.addDelivery.mockResolvedValue({ delivery: row(), warnings: ['over_need'] });
  const view = await open({ deliveries: [] });
  await click(view.button('إضافة توريد'));
  await click(view.button('حفظ'));
  expect(view.container.textContent).toContain('الكمية رقم صحيح من 1 إلى 10000.');
  expect(workProjectsApi.addDelivery).not.toHaveBeenCalled();

  await choose(view.field('equipmentTypeCode'), 'window');
  await type(view.field('qty'), '١٥');
  await type(view.field('driver'), ' سالم ');
  await click(view.button('حفظ'));
  expect(workProjectsApi.addDelivery).toHaveBeenCalledWith(51, { equipmentTypeCode: 'window', qty: 15, driver: 'سالم' },
    { clientRequestId: expect.stringMatching(REQUEST_ID) });
  expect(view.notice()).toBe('الكمية أكبر من المتبقي للتوريد');
  expect(view.alert()).toBe('');
  expect(view.field('qty')).toBeNull();
  expect(view.onChanged).toHaveBeenCalled();
  await view.unmount();
});

it('shows the Arabic conflict message and reloads', async () => {
  workProjectsApi.updateDelivery.mockRejectedValue({ response: { status: 409, data: { code: 'WORK_REQUEST_CONFLICT' } } });
  const view = await open();
  await click(view.button('في الطريق'));
  expect(view.alert()).toContain('عدّل شخص آخر');
  expect(view.onChanged).toHaveBeenCalled();
  await view.unmount();
});

it('repeats the same body and id when a failed delivery is retried', async () => {
  workProjectsApi.updateDelivery.mockRejectedValueOnce({ response: { status: 503, data: { code: 'WORK_UNAVAILABLE' } } });
  const view = await open();
  await click(view.button('تم التوريد'));
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  await click(view.button('تم التوريد'));
  const [first, second] = workProjectsApi.updateDelivery.mock.calls;
  expect(second[1]).toEqual(first[1]);
  expect(second[2].clientRequestId).toBe(first[2].clientRequestId);
  await view.unmount();
});

it('has no add form without a site and no writes when read only', async () => {
  const tab = await open({ siteId: undefined });
  expect(tab.button('إضافة توريد')).toBeUndefined();
  await tab.unmount();
  const readOnly = await open({ readOnly: true });
  expect(readOnly.container.querySelectorAll('button')).toHaveLength(0);
  await readOnly.unmount();
});

it.each(['توريد جزئي', 'مشكلة'])('focuses the first field of the %s dialog, names the delivery and closes on Escape', async (label) => {
  const view = await open();
  await click(view.button(label));
  expect(view.dialog().getAttribute('aria-label')).toBe(`${label}: سبليت 12`);
  const first = view.dialog().querySelector('input, textarea');
  expect(document.activeElement).toBe(first);
  await click(view.button('تأكيد', view.dialog()));
  expect(view.dialog().querySelector('[role="alert"]')).not.toBeNull();
  await press(first, 'Escape');
  expect(view.dialog()).toBeNull();
  expect(workProjectsApi.updateDelivery).not.toHaveBeenCalled();
  await view.unmount();
});

it('closes the row menu after an action', async () => {
  const view = await open();
  const menu = view.container.querySelector('.work-row-menu');
  menu.open = true;
  await click(view.button('مشكلة'));
  expect(menu.open).toBe(false);
  await view.unmount();
});

it('names the row actions after the delivery', async () => {
  const view = await open({ deliveries: [row(), row({ id: 6, plannedDate: '2027-01-12' })] });
  expect(Array.from(view.container.querySelectorAll('summary')).map((s) => s.getAttribute('aria-label')))
    .toEqual(['تغيير الحالة: سبليت 12، 2027-01-10', 'تغيير الحالة: سبليت 12، 2027-01-12']);
  expect(view.container.querySelector('.work-row-menu button').getAttribute('aria-label'))
    .toBe('في الطريق: سبليت 12، 2027-01-10');
  await view.unmount();
});

it('shows a site column linking to the site only without siteId', async () => {
  const deliveries = [row({ siteCode: '53328', siteName: 'ثانوية القطيف' })];
  const tab = await open({ siteId: undefined, deliveries });
  expect(tab.container.querySelector('thead th').textContent).toBe('الموقع');
  expect(tab.container.querySelector('tbody a').textContent).toBe('ثانوية القطيف');
  expect(tab.container.querySelector('tbody a').getAttribute('href')).toBe('/sites/51');
  expect(tab.container.querySelector('summary').getAttribute('aria-label')).toContain('53328');
  await tab.unmount();
  const page = await open({ deliveries });
  expect(page.container.querySelector('thead th').textContent).toBe('النوع');
  expect(page.container.querySelector('tbody a')).toBeNull();
  await page.unmount();
});
