import React from 'react';
import WorkSiteImport from './WorkSiteImport';
import { workProjectsApi } from '../../services/workProjectsApi';
import { click, pickFile, renderAt } from './testUtils';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../services/workProjectsApi', () => ({
  ...jest.requireActual('../../services/workProjectsApi'),
  workProjectsApi: { previewImport: jest.fn(), addSites: jest.fn() },
}));

const AREAS = [{ id: 3, name: 'شمال القطيف' }];
const TYPES = [{ id: 1, code: 'split', labelAr: 'سبليت' }, { id: 2, code: 'window', labelAr: 'شباك' }];
const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/;
const site = (name, split = 4) => ({
  areaId: 3, siteType: 'school', siteCode: null, name, address: null, latitude: null, longitude: null,
  locationPrecision: 'unknown', workWindow: null, notes: null, contacts: [], lines: [{ equipmentTypeCode: 'split', plannedQty: split }],
});
const row = (rowNumber, values = {}) => ({ rowNumber, site: site(`مدرسة ${rowNumber}`), errors: [], warnings: [], duplicateOf: null, ...values });
const preview = (rows) => ({
  rows,
  totals: { rows: rows.length, valid: rows.filter((r) => !r.errors.length).length, withErrors: rows.filter((r) => r.errors.length).length, duplicates: 0, units: { split: 0, window: 0 } },
  format: 'excel',
});

const open = async () => {
  const onDone = jest.fn();
  const view = await renderAt('/', (
    <WorkSiteImport areas={AREAS} equipmentTypes={TYPES} onCancel={() => {}} onDone={onDone} projectId={7} />
  ));
  const button = (start) => Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent.startsWith(start));
  const box = (rowNumber) => view.container.querySelector(`input[type="checkbox"][data-row="${rowNumber}"]`);
  const upload = () => pickFile(view.container.querySelector('input[type="file"]'), new File(['x'], 'sites.xlsx'));
  return { ...view, onDone, button, box, upload, commit: () => click(button('إضافة المواقع المحددة')) };
};

beforeEach(() => {
  workProjectsApi.previewImport.mockReset();
  workProjectsApi.addSites.mockReset();
});
afterEach(() => { document.body.innerHTML = ''; });

it('marks error rows untickable, shows warnings and duplicates, and sends only ticked rows', async () => {
  workProjectsApi.previewImport.mockResolvedValue(preview([
    row(2),
    row(3, { site: null, errors: ['المنطقة غير موجودة في المشروع'] }),
    row(4, { warnings: ['يبعد 40 متراً عن موقع قائم (رمز 90001)'], duplicateOf: { kind: 'distance', siteId: 9, rowNumber: null } }),
    row(5),
  ]));
  workProjectsApi.addSites.mockResolvedValue({ created: [], count: 2 });
  const view = await open();
  await view.upload();
  expect(workProjectsApi.previewImport).toHaveBeenCalledWith(7, expect.any(File));

  expect(view.box(3).disabled).toBe(true);
  expect(view.box(3).checked).toBe(false);
  expect(view.container.querySelector('tr[data-row="3"] .work-issue-error').textContent).toBe('المنطقة غير موجودة في المشروع');
  expect(view.container.querySelector('tr[data-row="4"] .work-issue-warning').textContent).toBe('يبعد 40 متراً عن موقع قائم (رمز 90001)');
  expect(view.container.querySelector('tr[data-row="4"]').textContent).toContain('قريب من موقع قائم');
  // A possible duplicate waits for a decision; clean rows start ticked.
  expect([2, 4, 5].map((n) => view.box(n).checked)).toEqual([true, false, true]);

  await click(view.box(3));
  expect(view.box(3).checked).toBe(false);
  await click(view.box(5));
  await click(view.box(4));
  await view.commit();
  expect(workProjectsApi.addSites).toHaveBeenCalledTimes(1);
  expect(workProjectsApi.addSites).toHaveBeenCalledWith(7, [site('مدرسة 2'), site('مدرسة 4')], 'excel',
    { clientRequestId: expect.stringMatching(REQUEST_ID) });
  expect(view.container.querySelector('.work-import-summary').textContent).toContain('أضيف 2');
  await click(view.button('تم'));
  expect(view.onDone).toHaveBeenCalled();
  await view.unmount();
});

const manyRows = () => preview(Array.from({ length: 1200 }, (_, index) => row(index + 2)));

it('sends 1200 ticked rows in three calls of up to 500 with one id each', async () => {
  workProjectsApi.previewImport.mockResolvedValue(manyRows());
  workProjectsApi.addSites.mockImplementation(async (_project, sites) => ({ created: [], count: sites.length }));
  const view = await open();
  await view.upload();
  await view.commit();
  const calls = workProjectsApi.addSites.mock.calls;
  expect(calls.map(([, sites]) => sites.length)).toEqual([500, 500, 200]);
  expect(calls[0][1][0].name).toBe('مدرسة 2');
  expect(calls[2][1][199].name).toBe('مدرسة 1201');
  expect(new Set(calls.map(([, , , options]) => options.clientRequestId)).size).toBe(3);
  expect(view.container.querySelector('.work-import-summary').textContent).toContain('أضيف 1200 موقعاً');
  await view.unmount();
});

it('stops at a failed chunk and retries only the rest with the same id for that chunk', async () => {
  workProjectsApi.previewImport.mockResolvedValue(manyRows());
  workProjectsApi.addSites
    .mockResolvedValueOnce({ created: [], count: 500 })
    .mockRejectedValueOnce({ response: { data: { code: 'WORK_UNAVAILABLE' } } })
    .mockImplementation(async (_project, sites) => ({ created: [], count: sites.length }));
  const view = await open();
  await view.upload();
  await view.commit();
  expect(workProjectsApi.addSites).toHaveBeenCalledTimes(2);
  const summary = () => view.container.querySelector('.work-import-summary').textContent;
  expect(summary()).toContain('الدفعة 1 (500 صف): أضيف 500');
  expect(summary()).toContain('الدفعة 2 (500 صف): تعذر الإرسال: الخدمة غير متاحة حاليًا. حاول بعد قليل.');
  expect(summary()).toContain('الدفعة 3 (200 صف): لم تُرسل');
  expect(view.box(2).disabled).toBe(true);

  await click(view.button('إعادة إرسال الدفعات المتبقية'));
  const calls = workProjectsApi.addSites.mock.calls;
  expect(calls).toHaveLength(4);
  expect(calls[2][1][0].name).toBe('مدرسة 502');
  expect(calls[2][3].clientRequestId).toBe(calls[1][3].clientRequestId);
  expect(calls[3][1]).toHaveLength(200);
  expect(calls[3][3].clientRequestId).not.toBe(calls[0][3].clientRequestId);
  expect(summary()).toContain('أضيف 1200 موقعاً');
  await view.unmount();
});

it('names the columns the import ignored above the table, and nothing when it read them all', async () => {
  workProjectsApi.previewImport.mockResolvedValueOnce({
    ...preview([row(2)]), columns: { used: ['اسم المدرسة', 'المنطقة'], ignored: ['كود المدينة', 'عمود آخر'] },
  });
  const view = await open();
  await view.upload();
  const note = view.container.querySelector('.work-import-ignored');
  expect(note.textContent).toBe('أعمدة لم تُقرأ ولن تُحفظ بياناتها: كود المدينة، عمود آخر');
  // eslint-disable-next-line no-bitwise
  expect(note.compareDocumentPosition(view.container.querySelector('table')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  workProjectsApi.previewImport.mockResolvedValueOnce({ ...preview([row(2)]), columns: { used: ['اسم المدرسة'], ignored: [] } });
  await view.upload();
  expect(view.container.querySelector('.work-import-ignored')).toBeNull();
  await view.unmount();
});

it('sends the rows that bring a site code before the rows that take a system code', async () => {
  const coded = (rowNumber, siteCode) => row(rowNumber, { site: { ...site(`مدرسة ${rowNumber}`), siteCode } });
  workProjectsApi.previewImport.mockResolvedValue(preview([row(2), coded(3, '90001'), row(4), coded(5, 'B-7')]));
  workProjectsApi.addSites.mockResolvedValue({ created: [], count: 4 });
  const view = await open();
  await view.upload();
  await view.commit();
  expect(workProjectsApi.addSites.mock.calls[0][1].map((sent) => sent.name)).toEqual(['مدرسة 3', 'مدرسة 5', 'مدرسة 2', 'مدرسة 4']);
  await view.unmount();
});
