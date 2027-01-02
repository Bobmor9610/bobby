import React from 'react';
import { Route, Routes } from 'react-router-dom';
import WorkSitePage from './WorkSitePage';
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
  workProjectsApi: { readSite: jest.fn(), cancelSite: jest.fn(), restoreSite: jest.fn(), updateSite: jest.fn(), setLine: jest.fn(),
    setReadiness: jest.fn(), setReadinessOverride: jest.fn(), addDelivery: jest.fn(), updateDelivery: jest.fn() },
}));

const PROJECT = { id: 7, name: 'مشروع مدارس القطيف', status: 'active' };
const AREAS = [{ id: 3, name: 'مدينة القطيف' }];
const TYPES = [{ id: 1, code: 'split', labelAr: 'سبليت' }, { id: 2, code: 'window', labelAr: 'شباك' }];
const SITE = {
  id: 51, projectId: 7, areaId: 3, siteType: 'school', siteCode: '53328', name: 'ثانوية القطيف الأولى', address: 'حي البحر',
  latitude: 26.56, longitude: 50.01, locationPrecision: 'approximate', workWindow: null, notes: null,
  lifecycle: 'open', status: 'in_progress', source: 'manual', version: 4,
};
const DETAIL = {
  site: SITE,
  readiness: {
    conditions: [{ key: 'removal_permitted', state: 'not_checked', source: 'manual', mandatory: false }],
    ready: false, blocked: false, missing: [], unchecked: ['access_confirmed'], override: null,
  },
  deliveries: [],
  contacts: [
    { roleLabel: 'مدير المدرسة', name: 'أ. خالد', phoneE164: '+966501234567', phoneDisplay: '0501234567' },
    { roleLabel: 'الحارس', name: null, phoneE164: null, phoneDisplay: null },
  ],
  lines: [
    { code: 'split', plannedQty: 12, cancelledQty: 0, installedQty: 4, deliveredQty: 12 },
    { code: 'window', plannedQty: 6, cancelledQty: 0, installedQty: 0, deliveredQty: 0 },
  ],
  events: [
    { id: 2, action: 'qty_changed', before: { equipmentTypeCode: 'split', plannedQty: 10 }, after: { equipmentTypeCode: 'split', plannedQty: 12 },
      reason: 'طلب المدرسة', actorUserId: 9, actorName: 'سامي', createdAt: '2027-01-05T07:30:00Z' },
    { id: 1, action: 'site_added', before: null, after: {}, reason: null, actorUserId: 9, actorName: 'سامي', createdAt: '2027-01-04T06:00:00Z' },
  ],
};
const CLOSED = {
  ...DETAIL,
  site: { ...SITE, lifecycle: 'closed', status: 'closed', version: 5 },
  lines: [
    { code: 'split', plannedQty: 12, cancelledQty: 8, installedQty: 4 },
    { code: 'window', plannedQty: 6, cancelledQty: 6, installedQty: 0 },
  ],
};
const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/;

const open = async (project = PROJECT) => {
  const view = await renderAt('/p/51', (
    <Routes><Route path="/p/:siteId" element={<WorkSitePage areas={AREAS} equipmentTypes={TYPES} project={project} />} /></Routes>
  ));
  const buttons = (root = view.container) => Array.from(root.querySelectorAll('button'));
  return {
    ...view,
    button: (text, root) => buttons(root).find((b) => b.textContent === text),
    dialog: () => view.container.querySelector('[role="dialog"]'),
    status: () => view.container.querySelector('.work-notice')?.textContent || '',
  };
};

beforeEach(() => {
  Object.values(workProjectsApi).forEach((fn) => fn.mockReset());
});
afterEach(() => { document.body.innerHTML = ''; });

it('calls the code a ministry number only for a school', async () => {
  workProjectsApi.readSite.mockResolvedValue({ ...DETAIL, site: { ...SITE, siteType: 'building', siteCode: 'B-7' } });
  const view = await open();
  const head = view.container.querySelector('.work-site-head').textContent;
  expect(head).toContain('مبنى · رمز الموقع B-7 · مدينة القطيف');
  expect(head).not.toContain('الرقم الوزاري');
  await view.unmount();
});

it('shows the header, the equipment table, contacts with tel links, the map and the history', async () => {
  workProjectsApi.readSite.mockResolvedValue(DETAIL);
  const view = await open();
  expect(workProjectsApi.readSite).toHaveBeenCalledWith('51');
  const { container } = view;
  expect(container.querySelector('h2').textContent).toContain('ثانوية القطيف الأولى');
  expect(container.querySelector('.work-site-head').textContent).toContain('مدرسة · الرقم الوزاري 53328 · مدينة القطيف');
  expect(container.querySelector('.work-site-head .work-pill').textContent).toBe('قيد التنفيذ');

  const rows = Array.from(container.querySelectorAll('.work-site-lines tbody tr'))
    .map((row) => Array.from(row.cells).map((cell) => cell.textContent));
  expect(rows).toEqual([['سبليت', '12', '12', '4', '—'], ['شباك', '6', '0', '0', '—']]);

  const tel = container.querySelector('a[href^="tel:"]');
  expect(tel.getAttribute('href')).toBe('tel:+966501234567');
  expect(tel.textContent).toContain('0501234567');
  expect(container.querySelectorAll('a[href^="tel:"]')).toHaveLength(1);
  expect(container.querySelector('.work-contacts').textContent).toContain('لا يوجد رقم');

  const map = container.querySelector('a[href^="https://www.google.com/maps"]');
  expect(map.getAttribute('href')).toBe('https://www.google.com/maps?q=26.56,50.01');
  expect(container.querySelector('.work-site-map').textContent).toContain('الإحداثيات: تقريبية');

  const history = Array.from(container.querySelectorAll('.work-history li')).map((item) => item.textContent);
  expect(history[0]).toContain('تغيير الكمية');
  expect(history[0]).toContain('سبليت: 10 ← 12');
  expect(history[0]).toContain('طلب المدرسة');
  expect(history[0]).toContain('سامي');
  // 07:30Z is 10:30 in Riyadh.
  expect(history[0]).toContain('10:30');
  expect(history[1]).toContain('إضافة الموقع');

  expect(view.button('تعديل')).toBeTruthy();
  expect(view.button('إلغاء الموقع')).toBeTruthy();
  expect(view.button('استرجاع')).toBeUndefined();
  await view.unmount();
});

it('links to the map only when both coordinates exist', async () => {
  workProjectsApi.readSite.mockResolvedValue({ ...DETAIL, site: { ...SITE, longitude: null, locationPrecision: 'unknown' } });
  const view = await open();
  expect(view.container.querySelector('a[href^="https://www.google.com/maps"]')).toBeNull();
  expect(view.container.querySelector('.work-site-map').textContent).toContain('لا توجد إحداثيات');
  expect(view.container.querySelector('.work-site-map').textContent).toContain('الإحداثيات: غير معروفة');
  await view.unmount();
});

it('asks for a reason before cancelling and shows that the server closed the site on the installed quantity', async () => {
  workProjectsApi.readSite.mockResolvedValueOnce(DETAIL).mockResolvedValue(CLOSED);
  workProjectsApi.cancelSite.mockRejectedValueOnce({ response: { data: { code: 'WORK_UNAVAILABLE' } } })
    .mockResolvedValue({ site: CLOSED.site, outcome: 'closed' });
  const view = await open();
  await click(view.button('إلغاء الموقع'));
  const dialog = view.dialog();
  expect(dialog.textContent).toContain('إن لم يُركّب شيء يُلغى الموقع');
  expect(dialog.textContent).toContain('يُغلق الموقع على الكمية المركبة');
  await click(view.button('تأكيد', dialog));
  expect(view.dialog().textContent).toContain('السبب مطلوب.');
  expect(workProjectsApi.cancelSite).not.toHaveBeenCalled();

  await type(view.dialog().querySelector('textarea'), 'x'.repeat(501));
  await click(view.button('تأكيد', view.dialog()));
  expect(view.dialog().textContent).toContain('الحد الأقصى 500 حرف');
  expect(workProjectsApi.cancelSite).not.toHaveBeenCalled();

  await type(view.dialog().querySelector('textarea'), '  ألغت الإدارة التعاقد ');
  await click(view.button('تأكيد', view.dialog()));
  expect(view.dialog().textContent).toContain('الخدمة غير متاحة حاليًا');
  await click(view.button('تأكيد', view.dialog()));
  expect(workProjectsApi.cancelSite).toHaveBeenCalledTimes(2);
  const calls = workProjectsApi.cancelSite.mock.calls;
  expect(calls[0]).toEqual([51, 'ألغت الإدارة التعاقد', { clientRequestId: expect.stringMatching(REQUEST_ID) }]);
  // The retry of the same body repeats the same command.
  expect(calls[1][2].clientRequestId).toBe(calls[0][2].clientRequestId);

  expect(view.dialog()).toBeNull();
  expect(view.status()).toContain('أُغلق الموقع على الكمية المركبة: سبليت 4');
  expect(view.container.querySelector('.work-site-head .work-pill').textContent).toBe('مغلق');
  expect(view.button('استرجاع')).toBeUndefined();
  expect(view.button('إلغاء الموقع')).toBeUndefined();
  expect(view.button('تعديل')).toBeUndefined();
  await view.unmount();
});

it('reports a plain cancel and restores a cancelled site with a reason and a new request id', async () => {
  const cancelled = { ...DETAIL, site: { ...SITE, lifecycle: 'cancelled', status: 'cancelled', version: 5 } };
  workProjectsApi.readSite.mockResolvedValueOnce(DETAIL).mockResolvedValueOnce(cancelled).mockResolvedValue(DETAIL);
  workProjectsApi.cancelSite.mockResolvedValue({ site: cancelled.site, outcome: 'cancelled' });
  workProjectsApi.restoreSite.mockResolvedValue({ site: SITE });
  const view = await open();
  await click(view.button('إلغاء الموقع'));
  await type(view.dialog().querySelector('textarea'), 'تكرار');
  await click(view.button('تأكيد', view.dialog()));
  expect(view.status()).toBe('أُلغي الموقع.');

  await click(view.button('استرجاع'));
  await click(view.button('تأكيد', view.dialog()));
  expect(view.dialog().textContent).toContain('السبب مطلوب.');
  await type(view.dialog().querySelector('textarea'), 'تكرار');
  await click(view.button('تأكيد', view.dialog()));
  expect(workProjectsApi.restoreSite).toHaveBeenCalledWith(51, 'تكرار', { clientRequestId: expect.stringMatching(REQUEST_ID) });
  expect(workProjectsApi.restoreSite.mock.calls[0][2].clientRequestId)
    .not.toBe(workProjectsApi.cancelSite.mock.calls[0][2].clientRequestId);
  expect(view.status()).toBe('استُرجع الموقع.');
  expect(view.button('استرجاع')).toBeUndefined();
  expect(view.button('إلغاء الموقع')).toBeTruthy();
  await view.unmount();
});

it('opens the edit form and hides the commands when the project is not active', async () => {
  workProjectsApi.readSite.mockResolvedValue(DETAIL);
  const view = await open();
  await click(view.button('تعديل'));
  expect(view.container.querySelector('.work-site-form h2').textContent).toBe('تعديل موقع');
  expect(view.container.querySelector('[name="name"]').value).toBe('ثانوية القطيف الأولى');
  await click(view.button('إلغاء', view.container.querySelector('.work-site-form')));
  expect(view.container.querySelector('.work-site-form')).toBeNull();
  await view.unmount();

  const closedProject = await open({ ...PROJECT, status: 'completed' });
  expect(closedProject.button('تعديل')).toBeUndefined();
  expect(closedProject.button('إلغاء الموقع')).toBeUndefined();
  await closedProject.unmount();
});

it('shows the Arabic message when the site cannot be read', async () => {
  workProjectsApi.readSite.mockRejectedValue({ response: { data: { code: 'WORK_NOT_FOUND' } } });
  const view = await open();
  expect(view.container.querySelector('[role="alert"]').textContent).toBe('العنصر المطلوب غير موجود.');
  await view.unmount();
});

it('reads the site again after a readiness write and names the new history actions', async () => {
  workProjectsApi.readSite.mockResolvedValue({ ...DETAIL, events: [
    { id: 3, action: 'delivery_added', before: null, after: {}, reason: null, actorName: 'سامي', createdAt: '2027-01-06T06:00:00Z' },
  ] });
  workProjectsApi.setReadiness.mockResolvedValue({ sites: [] });
  const view = await open();
  expect(view.container.querySelector('.work-history').textContent).toContain('إضافة توريد');
  expect(view.container.querySelector('.work-deliveries')).toBeTruthy();
  await click(view.button('ناقص', view.container.querySelector('.work-readiness')));
  expect(workProjectsApi.setReadiness).toHaveBeenCalledWith(7, [51], { removal_permitted: 'missing' }, '', expect.anything());
  expect(workProjectsApi.readSite).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it('offers no readiness or delivery writes on a completed project', async () => {
  workProjectsApi.readSite.mockResolvedValue(DETAIL);
  const view = await open({ ...PROJECT, status: 'completed' });
  expect(view.button('ناقص')).toBeUndefined();
  expect(view.button('تجاوز بسبب')).toBeUndefined();
  expect(view.button('إضافة توريد')).toBeUndefined();
  await view.unmount();
});

const historyOf = async (events) => {
  workProjectsApi.readSite.mockResolvedValue({ ...DETAIL, events: events.map((event, index) => ({
    id: index + 1, reason: null, actorUserId: 9, actorName: 'سامي', createdAt: '2027-01-05T07:30:00Z', ...event,
  })) });
  const view = await open();
  const lines = Array.from(view.container.querySelectorAll('.work-history li')).map((item) => item.textContent);
  await view.unmount();
  return lines;
};

it('says which readiness conditions changed and from what to what', async () => {
  const [line] = await historyOf([{ action: 'readiness_set',
    before: { removal_permitted: 'not_checked', qty_available: 'ok' },
    after: { removal_permitted: 'missing', qty_available: 'n_a' } }]);
  expect(line).toContain('إذن فك القديم: لم يُفحص ← ناقص');
  expect(line).toContain('الكمية المطلوبة متوفرة: متحقق ← لا ينطبق');
});

it('shows the status move of a delivery and names its other changes', async () => {
  const [moved, edited] = await historyOf([
    { action: 'delivery_updated', before: { status: 'scheduled', receivedQty: null, deliveredAt: null },
      after: { status: 'delivered', receivedQty: 12, deliveredAt: '2027-01-05T07:00:00Z' } },
    { action: 'delivery_updated', before: { qty: 4, driver: null }, after: { qty: 6, driver: 'أبو علي' } },
  ]);
  expect(moved).toContain('الحالة: مجدول ← تم التوريد، الكمية المستلمة، وقت الاستلام');
  expect(edited).toContain('تعديل توريد · الكمية، السائق');
});

it('lists the plan items of the site with their parts', async () => {
  const item = (id, extra) => ({ id, teamId: 2, managerName: 'محسن 1', code: 'split', labelAr: 'سبليت', qty: 4,
    status: 'approved', workDate: '2027-01-11', part: null, warnings: [], ...extra });
  workProjectsApi.readSite.mockResolvedValue({ ...DETAIL, site: { ...SITE, status: 'planned' },
    planItems: [item(12, { workDate: '2027-01-12', status: 'draft', part: { no: 2, count: 3 } }),
      item(13, { teamId: 3, managerName: 'علي 1' }), item(11, {})] });
  const view = await open();
  const section = view.container.querySelector('.work-site-plan');
  expect(section.querySelector('h3').textContent).toBe('الخطة');
  const rows = Array.from(section.querySelectorAll('tbody tr')).map((row) => Array.from(row.cells).map((cell) => cell.textContent));
  expect(rows).toEqual([
    ['2027-01-11', 'محسن 1', '4', 'سبليت', 'معتمد', '—'],
    ['2027-01-11', 'علي 1', '4', 'سبليت', 'معتمد', '—'],
    ['2027-01-12', 'محسن 1', '4', 'سبليت', 'مسودة', '(2/3)'],
  ]);
  expect(view.container.querySelector('.work-site-head .work-pill').textContent).toBe('مخطط');
  await view.unmount();
});
