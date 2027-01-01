import React from 'react';
import WorkSiteForm from './WorkSiteForm';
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
  workProjectsApi: { addSites: jest.fn(), updateSite: jest.fn(), setLine: jest.fn(), readSite: jest.fn() },
}));

const AREAS = [{ id: 3, name: 'شمال القطيف' }, { id: 4, name: 'جزيرة تاروت' }];
const TYPES = [{ id: 1, code: 'split', labelAr: 'سبليت' }, { id: 2, code: 'window', labelAr: 'شباك' }];
const DETAIL = {
  site: {
    id: 51, areaId: 3, siteType: 'school', siteCode: '53328', name: 'ثانوية القطيف الأولى', address: null,
    latitude: 26.56, longitude: 50.01, locationPrecision: 'approximate', workWindow: null, notes: null, lifecycle: 'open', version: 4,
  },
  contacts: [
    { roleLabel: 'مدير المدرسة', name: 'أ. خالد', phoneE164: '+966500000000', phoneDisplay: '0500000000' },
    { roleLabel: 'الحارس', name: null, phoneE164: '+966550000000', phoneDisplay: null },
  ],
  lines: [{ code: 'split', plannedQty: 12, cancelledQty: 0, installedQty: 4 }],
};
const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/;
const failure = (code) => ({ response: { data: { code } } });

const open = async (detail = null) => {
  const onSaved = jest.fn();
  const view = await renderAt('/', (
    <WorkSiteForm areas={AREAS} detail={detail} equipmentTypes={TYPES} onCancel={() => {}} onSaved={onSaved} projectId={7} />
  ));
  const field = (name) => view.container.querySelector(`[name="${name}"]`);
  const button = (text) => Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === text);
  return {
    ...view,
    onSaved,
    field,
    button,
    submit: () => click(view.container.querySelector('button[type="submit"]')),
    alert: () => view.container.querySelector('[role="alert"]')?.textContent || '',
    dialog: () => view.container.querySelector('[role="dialog"]'),
  };
};

beforeEach(() => {
  workProjectsApi.addSites.mockReset();
  workProjectsApi.updateSite.mockReset();
  workProjectsApi.setLine.mockReset();
  workProjectsApi.readSite.mockReset();
});
afterEach(() => { document.body.innerHTML = ''; });

it('blocks saving a new site without a quantity', async () => {
  const view = await open();
  await choose(view.field('areaId'), '3');
  await type(view.field('name'), 'مدرسة صفوى');
  await type(view.field('qty-split'), '0');
  await view.submit();
  expect(view.alert()).toContain('أدخل كمية أكبر من صفر لنوع واحد على الأقل.');
  expect(workProjectsApi.addSites).not.toHaveBeenCalled();
  await view.unmount();
});

it('adds a site with a numeric area, the typed phone only, and one request id per body', async () => {
  workProjectsApi.addSites.mockRejectedValueOnce(failure('WORK_UNAVAILABLE'))
    .mockRejectedValueOnce(failure('WORK_UNAVAILABLE')).mockResolvedValue({ created: [{ id: 60 }], count: 1 });
  const view = await open();
  await choose(view.field('areaId'), '4');
  await type(view.field('name'), '  مدرسة صفوى ');
  await type(view.field('qty-split'), '٦');
  await click(view.button('إضافة جهة اتصال'));
  await type(view.field('contacts.0.roleLabel'), 'مدير المدرسة');
  await type(view.field('contacts.0.phone'), '0500000000');
  await view.submit();
  expect(view.alert()).toBe('الخدمة غير متاحة حاليًا. حاول بعد قليل.');
  expect(workProjectsApi.addSites).toHaveBeenCalledWith(7, [{
    areaId: 4, siteType: 'school', siteCode: null, name: 'مدرسة صفوى', address: null, latitude: null, longitude: null,
    locationPrecision: 'unknown', workWindow: null, notes: null,
    contacts: [{ roleLabel: 'مدير المدرسة', name: null, phoneDisplay: '0500000000' }],
    lines: [{ equipmentTypeCode: 'split', plannedQty: 6 }],
  }], 'manual', { clientRequestId: expect.stringMatching(REQUEST_ID) });
  // Keystrokes that end on the same body keep the id.
  await type(view.field('qty-window'), '1');
  await type(view.field('qty-window'), '');
  await view.submit();
  await type(view.field('name'), 'مدرسة صفوى الابتدائية');
  await view.submit();
  const ids = workProjectsApi.addSites.mock.calls.map(([, , , options]) => options.clientRequestId);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
  expect(view.onSaved).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it('asks for a reason before changing a quantity and saves the next edit with the new version', async () => {
  workProjectsApi.setLine.mockResolvedValue({ line: { code: 'split', plannedQty: 10 }, siteVersion: 5 });
  workProjectsApi.updateSite.mockResolvedValue({ site: { ...DETAIL.site, name: 'ثانوية القطيف', version: 6 } });
  const view = await open(DETAIL);
  expect(view.field('qty-split').value).toBe('12');
  await type(view.field('qty-split'), '10');
  await view.submit();
  expect(view.dialog()).not.toBeNull();
  expect(workProjectsApi.setLine).not.toHaveBeenCalled();
  await click(Array.from(view.dialog().querySelectorAll('button')).find((b) => b.textContent === 'تأكيد'));
  expect(view.dialog().textContent).toContain('سبب التغيير مطلوب');
  await type(view.dialog().querySelector('textarea'), 'طلب المدرسة');
  await click(Array.from(view.dialog().querySelectorAll('button')).find((b) => b.textContent === 'تأكيد'));
  expect(workProjectsApi.setLine).toHaveBeenCalledWith(51, 4, 'split', 10, 'طلب المدرسة', { clientRequestId: expect.stringMatching(REQUEST_ID) });
  expect(workProjectsApi.updateSite).not.toHaveBeenCalled();
  expect(view.onSaved).toHaveBeenCalledTimes(1);

  await type(view.field('name'), 'ثانوية القطيف');
  await view.submit();
  expect(view.dialog()).toBeNull();
  expect(workProjectsApi.setLine).toHaveBeenCalledTimes(1);
  expect(workProjectsApi.updateSite).toHaveBeenCalledWith(51, 5, { name: 'ثانوية القطيف' }, { clientRequestId: expect.stringMatching(REQUEST_ID) });
  await view.unmount();
});

it('shows the conflict message and keeps what the user typed', async () => {
  workProjectsApi.updateSite.mockRejectedValue(failure('WORK_REQUEST_CONFLICT'));
  const view = await open(DETAIL);
  await type(view.field('name'), 'ثانوية القطيف المعدلة');
  await type(view.field('workWindow'), 'بعد الدوام');
  await view.submit();
  expect(view.alert()).toBe('عدّل شخص آخر هذه البيانات، وتم تحديثها');
  expect(view.field('name').value).toBe('ثانوية القطيف المعدلة');
  expect(view.field('workWindow').value).toBe('بعد الدوام');
  expect(view.onSaved).not.toHaveBeenCalled();
  await view.unmount();
});

it('edits without a quantity and sends the typed phone only, or its clearing', async () => {
  workProjectsApi.updateSite.mockResolvedValueOnce({ site: { ...DETAIL.site, version: 5 } })
    .mockResolvedValueOnce({ site: { ...DETAIL.site, version: 6 } });
  const view = await open({ ...DETAIL, lines: [] });
  expect(view.field('contacts.1.phone').value).toBe('+966550000000');
  await type(view.field('contacts.0.phone'), '0551234567');
  await view.submit();
  expect(view.alert()).toBe('');
  expect(workProjectsApi.updateSite).toHaveBeenLastCalledWith(51, 4, {
    contacts: [
      { roleLabel: 'مدير المدرسة', name: 'أ. خالد', phoneDisplay: '0551234567' },
      { roleLabel: 'الحارس', name: null, phoneDisplay: null, phoneE164: '+966550000000' },
    ],
  }, { clientRequestId: expect.stringMatching(REQUEST_ID) });

  await type(view.field('contacts.1.phone'), '');
  await view.submit();
  expect(workProjectsApi.updateSite).toHaveBeenLastCalledWith(51, 5, {
    contacts: [
      { roleLabel: 'مدير المدرسة', name: 'أ. خالد', phoneDisplay: '0551234567' },
      { roleLabel: 'الحارس', name: null, phoneDisplay: '' },
    ],
  }, { clientRequestId: expect.stringMatching(REQUEST_ID) });
  await view.unmount();
});

const confirm = async (view, reason) => {
  if (reason !== undefined) await type(view.dialog().querySelector('textarea'), reason);
  await click(Array.from(view.dialog().querySelectorAll('button')).find((b) => b.textContent === 'تأكيد'));
};

it('checks the version with the field changes before any quantity is written', async () => {
  workProjectsApi.updateSite.mockRejectedValue(failure('WORK_REQUEST_CONFLICT'));
  const view = await open(DETAIL);
  await type(view.field('name'), 'ثانوية القطيف');
  await type(view.field('qty-split'), '10');
  await view.submit();
  await confirm(view, 'طلب المدرسة');
  expect(workProjectsApi.updateSite).toHaveBeenCalledWith(51, 4, { name: 'ثانوية القطيف' }, { clientRequestId: expect.stringMatching(REQUEST_ID) });
  expect(workProjectsApi.setLine).not.toHaveBeenCalled();
  expect(view.alert()).toBe('عدّل شخص آخر هذه البيانات، وتم تحديثها');
  expect(view.field('name').value).toBe('ثانوية القطيف');
  expect(view.field('qty-split').value).toBe('10');
  expect(view.onSaved).not.toHaveBeenCalled();
  await view.unmount();
});

it('retries only the quantity after the fields were saved, with the same request id', async () => {
  workProjectsApi.updateSite.mockResolvedValue({ site: { ...DETAIL.site, name: 'ثانوية القطيف', version: 5 } });
  workProjectsApi.setLine.mockRejectedValueOnce(failure('WORK_UNAVAILABLE'))
    .mockResolvedValue({ line: { code: 'split', plannedQty: 10 }, siteVersion: 6 });
  const view = await open(DETAIL);
  await type(view.field('name'), 'ثانوية القطيف');
  await type(view.field('qty-split'), '10');
  await view.submit();
  await confirm(view, 'طلب المدرسة');
  expect(view.alert()).toBe('الخدمة غير متاحة حاليًا. حاول بعد قليل.');
  expect(view.onSaved).not.toHaveBeenCalled();

  await view.submit();
  // The reason typed before is kept for the retry.
  expect(view.dialog().querySelector('textarea').value).toBe('طلب المدرسة');
  await confirm(view);
  expect(workProjectsApi.updateSite).toHaveBeenCalledTimes(1);
  const calls = workProjectsApi.setLine.mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[0].slice(0, 5)).toEqual([51, 5, 'split', 10, 'طلب المدرسة']);
  expect(calls[1].slice(0, 5)).toEqual([51, 5, 'split', 10, 'طلب المدرسة']);
  expect(calls[1][5].clientRequestId).toBe(calls[0][5].clientRequestId);
  expect(view.onSaved).toHaveBeenCalledTimes(1);
  await view.unmount();
});

it('chains the site version from the fields to each quantity', async () => {
  workProjectsApi.updateSite.mockResolvedValue({ site: { ...DETAIL.site, name: 'ثانوية القطيف', version: 5 } });
  workProjectsApi.setLine.mockResolvedValueOnce({ line: { code: 'split', plannedQty: 10 }, siteVersion: 6 })
    .mockResolvedValueOnce({ line: { code: 'window', plannedQty: 2 }, siteVersion: 7 });
  const view = await open(DETAIL);
  await type(view.field('name'), 'ثانوية القطيف');
  await type(view.field('qty-split'), '10');
  await type(view.field('qty-window'), '2');
  await view.submit();
  await confirm(view, 'طلب المدرسة');
  expect(workProjectsApi.updateSite).toHaveBeenCalledWith(51, 4, { name: 'ثانوية القطيف' }, { clientRequestId: expect.stringMatching(REQUEST_ID) });
  expect(workProjectsApi.setLine.mock.calls.map((call) => call.slice(0, 3))).toEqual([[51, 5, 'split'], [51, 6, 'window']]);
  expect(view.onSaved).toHaveBeenCalledTimes(1);

  await type(view.field('workWindow'), 'بعد الدوام');
  await view.submit();
  expect(workProjectsApi.updateSite).toHaveBeenLastCalledWith(51, 7, { workWindow: 'بعد الدوام' }, { clientRequestId: expect.stringMatching(REQUEST_ID) });
  await view.unmount();
});

it('shows the conflict message when a quantity meets a change it has not seen', async () => {
  workProjectsApi.setLine.mockRejectedValue(failure('WORK_REQUEST_CONFLICT'));
  const view = await open(DETAIL);
  await type(view.field('qty-split'), '10');
  await view.submit();
  await confirm(view, 'طلب المدرسة');
  expect(workProjectsApi.setLine).toHaveBeenCalledWith(51, 4, 'split', 10, 'طلب المدرسة', { clientRequestId: expect.stringMatching(REQUEST_ID) });
  expect(view.alert()).toBe('عدّل شخص آخر هذه البيانات، وتم تحديثها');
  expect(view.field('qty-split').value).toBe('10');
  expect(view.onSaved).not.toHaveBeenCalled();
  await view.unmount();
});

it('gives a quantity a new request id once the version it expects has moved', async () => {
  workProjectsApi.setLine.mockRejectedValueOnce(failure('WORK_UNAVAILABLE'))
    .mockResolvedValue({ line: { code: 'split', plannedQty: 10 }, siteVersion: 6 });
  workProjectsApi.updateSite.mockResolvedValue({ site: { ...DETAIL.site, name: 'ثانوية القطيف', version: 5 } });
  const view = await open(DETAIL);
  await type(view.field('qty-split'), '10');
  await view.submit();
  await confirm(view, 'طلب المدرسة');
  await type(view.field('name'), 'ثانوية القطيف');
  await view.submit();
  await confirm(view);
  const calls = workProjectsApi.setLine.mock.calls;
  expect(calls.map((call) => call.slice(0, 5))).toEqual([[51, 4, 'split', 10, 'طلب المدرسة'], [51, 5, 'split', 10, 'طلب المدرسة']]);
  expect(calls[1][5].clientRequestId).not.toBe(calls[0][5].clientRequestId);
  await view.unmount();
});
