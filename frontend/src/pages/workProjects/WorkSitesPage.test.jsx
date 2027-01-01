import React, { act } from 'react';
import { Route, Routes } from 'react-router-dom';
import WorkSitesPage from './WorkSitesPage';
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
  workProjectsApi: { listSites: jest.fn(), readSite: jest.fn(), setReadiness: jest.fn() },
}));

const PROJECT = { id: 7, name: 'مشروع مدارس القطيف', status: 'active' };
const AREAS = [{ id: 3, name: 'شمال القطيف' }, { id: 4, name: 'جزيرة تاروت' }];
const TYPES = [{ id: 1, code: 'split', labelAr: 'سبليت' }, { id: 2, code: 'window', labelAr: 'شباك' }];
const READINESS = { ready: false, blocked: false, missing: [], unchecked: ['access_confirmed'], override: null };
const SITES = [
  { id: 51, siteCode: '53328', name: 'ثانوية القطيف الأولى', siteType: 'school', areaId: 3, lifecycle: 'open', status: 'in_progress',
    lines: [{ code: 'split', plannedQty: 12, cancelledQty: 0, installedQty: 4 }], version: 4,
    readiness: READINESS },
  { id: 52, siteCode: '90001', name: 'مبنى الإدارة', siteType: 'building', areaId: 4, lifecycle: 'open', status: 'new',
    lines: [{ code: 'window', plannedQty: 6, cancelledQty: 2, installedQty: 0 }], version: 1,
    readiness: { ...READINESS, blocked: true, missing: ['removal_permitted'] } },
];

const open = async (project = PROJECT) => {
  const view = await renderAt('/admin/work-projects/7/sites', (
    <Routes>
      <Route path="/admin/work-projects/:projectId/sites" element={<WorkSitesPage areas={AREAS} equipmentTypes={TYPES} project={project} />} />
    </Routes>
  ));
  const rows = () => Array.from(view.container.querySelectorAll('tbody tr'))
    .map((tr) => Array.from(tr.querySelectorAll('td:not(.work-select)')).map((td) => td.textContent));
  const button = (text) => Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === text);
  const field = (name) => view.container.querySelector(`[name="${name}"]`);
  return { ...view, rows, button, field };
};

beforeEach(() => {
  workProjectsApi.listSites.mockReset().mockResolvedValue({ sites: SITES });
  workProjectsApi.readSite.mockReset();
  workProjectsApi.setReadiness.mockReset().mockResolvedValue({ sites: [] });
});
afterEach(() => { document.body.innerHTML = ''; });

it('lists the sites with installed of planned per type and links each to its page', async () => {
  const view = await open();
  expect(workProjectsApi.listSites).toHaveBeenCalledWith(7);
  expect(Array.from(view.container.querySelectorAll('thead th')).map((th) => th.textContent))
    .toEqual(['', 'الرمز', 'الاسم', 'النوع', 'المنطقة', 'سبليت', 'شباك', 'الحالة', 'الجاهزية', '']);
  expect(view.rows().map((cells) => cells.slice(0, 7))).toEqual([
    ['53328', 'ثانوية القطيف الأولى', 'مدرسة', 'شمال القطيف', '4 / 12', '—', 'قيد التنفيذ'],
    ['90001', 'مبنى الإدارة', 'مبنى', 'جزيرة تاروت', '—', '0 / 4', 'جديد'],
  ]);
  expect(view.container.querySelector('tbody a').getAttribute('href')).toBe('/admin/work-projects/7/sites/51');
  await view.unmount();
});

it('filters by area, type, status and text', async () => {
  const view = await open();
  await choose(view.field('filterArea'), '4');
  expect(view.rows().map((cells) => cells[0])).toEqual(['90001']);
  await choose(view.field('filterArea'), '');
  await choose(view.field('filterType'), 'school');
  expect(view.rows().map((cells) => cells[0])).toEqual(['53328']);
  await choose(view.field('filterType'), '');
  await choose(view.field('filterStatus'), 'new');
  expect(view.rows().map((cells) => cells[0])).toEqual(['90001']);
  await choose(view.field('filterStatus'), '');
  await type(view.field('filterText'), 'ثانوية');
  expect(view.rows().map((cells) => cells[0])).toEqual(['53328']);
  await type(view.field('filterText'), '٩٠٠');
  expect(view.rows().map((cells) => cells[0])).toEqual(['90001']);
  await type(view.field('filterText'), 'لا شيء');
  expect(view.container.textContent).toContain('لا توجد مواقع مطابقة.');
  await view.unmount();
});

it('opens the add form, the import and the edit form of a site', async () => {
  workProjectsApi.readSite.mockResolvedValue({ site: { ...SITES[0], address: null, latitude: null, longitude: null,
    locationPrecision: 'unknown', workWindow: null, notes: null }, contacts: [], lines: SITES[0].lines, events: [] });
  const view = await open();
  await click(view.button('إضافة موقع'));
  expect(view.container.querySelector('form h2').textContent).toBe('إضافة موقع');
  expect(view.field('areaId')).not.toBeNull();
  // No customer is chosen on this screen.
  expect(view.container.querySelector('[name*="customer" i]')).toBeNull();
  await click(view.button('إلغاء'));
  await click(view.button('رفع ملف'));
  expect(view.container.querySelector('input[type="file"]')).not.toBeNull();
  await click(view.button('إلغاء'));
  await click(view.button('تعديل'));
  expect(workProjectsApi.readSite).toHaveBeenCalledWith(51);
  expect(view.container.querySelector('form h2').textContent).toBe('تعديل موقع');
  expect(view.field('name').value).toBe('ثانوية القطيف الأولى');
  await view.unmount();
});

it('offers no add or import on a project that is not active', async () => {
  const view = await open({ ...PROJECT, status: 'completed' });
  expect(view.button('إضافة موقع')).toBeUndefined();
  expect(view.button('رفع ملف')).toBeUndefined();
  expect(view.container.querySelector('tbody tr button')).toBeNull();
  await view.unmount();
});

const pills = (view) => view.rows().map((cells) => cells[7]);
const boxes = (view) => Array.from(view.container.querySelectorAll('tbody input[type="checkbox"]'));
const bulkButton = (view) => Array.from(view.container.querySelectorAll('button'))
  .find((b) => b.textContent.startsWith('تحديد الشروط للمحدد'));
const dialog = (view) => view.container.querySelector('[role="dialog"]');
const site = (id, extra) => ({ ...SITES[0], id, siteCode: String(id), name: `موقع ${id}`, ...extra });

it('shows the readiness of each open site with the reason or the missing labels in the title', async () => {
  workProjectsApi.listSites.mockResolvedValue({ sites: [
    site(1, { readiness: { ...READINESS, ready: true, unchecked: [] } }),
    site(2, { readiness: { ...READINESS, ready: true, unchecked: [], override: 'وعد المورد' } }),
    site(3, { readiness: { ...READINESS, blocked: true, missing: ['removal_permitted'] } }),
    site(4, { readiness: READINESS }),
    site(5, { lifecycle: 'cancelled', status: 'cancelled', readiness: READINESS }),
  ] });
  const view = await open();
  expect(pills(view)).toEqual(['جاهز', 'تجاوز', 'ينقصه 1', 'لم يُفحص', '—']);
  const pill = (index) => view.container.querySelectorAll('tbody tr')[index].querySelector('.work-readiness-cell');
  expect([pill(0), pill(1), pill(2), pill(3)].map((el) => el.className.split(' ').pop()))
    .toEqual(['is-ok', 'is-info', 'is-warn', 'is-muted']);
  expect(pill(1).getAttribute('title')).toBe('تجاوز: وعد المورد');
  expect(pill(1).getAttribute('aria-label')).toBe('تجاوز: وعد المورد');
  expect(pill(2).getAttribute('title')).toBe('إذن فك القديم');
  await view.unmount();
});

it('sends one call with only the touched conditions, then reloads and clears the selection', async () => {
  const view = await open();
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (0)');
  expect(bulkButton(view).disabled).toBe(true);
  await click(boxes(view)[0]);
  await click(boxes(view)[1]);
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (2)');
  await click(bulkButton(view));
  const selects = Array.from(dialog(view).querySelectorAll('select'));
  expect(selects.map((s) => s.name)).toEqual(['access_confirmed', 'install_date_agreed', 'qty_available',
    'location_understood', 'removal_permitted', 'materials_available']);
  expect(Array.from(selects[0].options).map((o) => o.textContent)).toEqual(['بدون تغيير', 'متحقق', 'ناقص', 'لا ينطبق']);
  expect(document.activeElement).toBe(selects[0]);

  await click(view.button('تأكيد'));
  expect(dialog(view).querySelector('[role="alert"]').textContent).toBe('اختر شرطاً واحداً على الأقل.');
  expect(workProjectsApi.setReadiness).not.toHaveBeenCalled();

  await choose(view.field('access_confirmed'), 'ok');
  await type(view.field('note'), ' تأكيد هاتفي ');
  await click(view.button('تأكيد'));
  expect(workProjectsApi.setReadiness).toHaveBeenCalledTimes(1);
  expect(workProjectsApi.setReadiness).toHaveBeenCalledWith(7, [51, 52], { access_confirmed: 'ok' }, 'تأكيد هاتفي',
    { clientRequestId: expect.any(String) });
  expect(workProjectsApi.listSites).toHaveBeenCalledTimes(2);
  expect(dialog(view)).toBeNull();
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (0)');
  expect(boxes(view).map((box) => box.checked)).toEqual([false, false]);
  await view.unmount();
});

it('keeps the dialog and the selection on a failure, and closes on Escape', async () => {
  workProjectsApi.setReadiness.mockRejectedValue({ response: { data: { code: 'WORK_SITE_NOT_OPEN' } } });
  const view = await open();
  await click(boxes(view)[0]);
  await click(bulkButton(view));
  await choose(view.field('qty_available'), 'missing');
  await click(view.button('تأكيد'));
  expect(dialog(view).querySelector('[role="alert"]').textContent).toContain('الموقع ملغى أو مغلق');
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (1)');
  await press(view.field('qty_available'), 'Escape');
  expect(dialog(view)).toBeNull();
  await view.unmount();
});

it('gives checkboxes to open sites of an active project only', async () => {
  workProjectsApi.listSites.mockResolvedValue({ sites: [
    site(1), site(2, { lifecycle: 'cancelled', status: 'cancelled' }), site(3, { lifecycle: 'closed', status: 'closed' }),
  ] });
  const view = await open();
  expect(Array.from(view.container.querySelectorAll('tbody tr')).map((tr) => !!tr.querySelector('input')))
    .toEqual([true, false, false]);
  await view.unmount();
  const done = await open({ ...PROJECT, status: 'completed' });
  expect(boxes(done)).toHaveLength(0);
  expect(bulkButton(done)).toBeUndefined();
  await done.unmount();
});

it('refuses more than 500 sites in one call', async () => {
  workProjectsApi.listSites.mockResolvedValue({ sites: Array.from({ length: 501 }, (_, i) => site(i + 1)) });
  const view = await open();
  // 500 real clicks render 501 rows 500 times (over 40 s). The handlers are called in one batch,
  // and real clicks cross the limit both ways.
  await act(async () => {
    boxes(view).slice(1).forEach((box) => box[Object.keys(box).find((key) => key.startsWith('__reactProps'))].onChange());
  });
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (500)');
  expect(bulkButton(view).disabled).toBe(false);
  await click(boxes(view)[0]);
  expect(bulkButton(view).disabled).toBe(true);
  expect(view.container.textContent).toContain('الحد 500 موقع في المرة');
  await click(boxes(view)[0]);
  expect(bulkButton(view).disabled).toBe(false);
  expect(view.container.textContent).not.toContain('الحد 500 موقع في المرة');
  await view.unmount();
}, 30000);

it('says how many ticked sites the filter hides, writes them too, and can clear the selection', async () => {
  const view = await open();
  const hint = 'منها 1 غير ظاهرة بالتصفية';
  expect(view.button('إلغاء التحديد')).toBeUndefined();
  await click(boxes(view)[0]);
  expect(view.container.textContent).not.toContain('غير ظاهرة بالتصفية');
  await choose(view.field('filterArea'), '4');
  await click(boxes(view)[0]);
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (2)');
  expect(view.container.querySelector('.work-bulk').textContent).toContain(hint);
  await click(bulkButton(view));
  expect(dialog(view).textContent).toContain(hint);
  await choose(view.field('access_confirmed'), 'ok');
  await click(view.button('تأكيد'));
  expect(workProjectsApi.setReadiness.mock.calls[0][1]).toEqual([51, 52]);

  await click(boxes(view)[0]);
  await choose(view.field('filterArea'), '3');
  expect(view.container.querySelector('.work-bulk').textContent).toContain(hint);
  await click(view.button('إلغاء التحديد'));
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (0)');
  expect(bulkButton(view).disabled).toBe(true);
  expect(view.container.textContent).not.toContain('غير ظاهرة بالتصفية');
  await choose(view.field('filterArea'), '');
  expect(boxes(view).map((box) => box.checked)).toEqual([false, false]);
  await view.unmount();
});

const selectAll = (view) => view.container.querySelector('thead input[aria-label="تحديد كل المواقع الظاهرة"]');

it('selects every open site shown with the header checkbox, and clears only those', async () => {
  workProjectsApi.listSites.mockResolvedValue({ sites: [
    site(1), site(2), site(3, { lifecycle: 'cancelled', status: 'cancelled' }),
    site(4, { lifecycle: 'closed', status: 'closed' }), site(5, { areaId: 4 }),
  ] });
  const view = await open();
  await choose(view.field('filterArea'), '3');
  expect(selectAll(view).checked).toBe(false);
  await click(selectAll(view));
  expect(selectAll(view).checked).toBe(true);
  // Neither the cancelled, the closed nor the filtered-out site.
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (2)');
  await choose(view.field('filterArea'), '');
  expect(boxes(view).map((box) => box.checked)).toEqual([true, true, false]);
  expect(selectAll(view).checked).toBe(false);

  await click(boxes(view)[2]);
  expect(selectAll(view).checked).toBe(true);
  // Off clears what is shown and keeps what the filter hides.
  await choose(view.field('filterArea'), '3');
  await click(selectAll(view));
  expect(boxes(view).map((box) => box.checked)).toEqual([false, false]);
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (1)');
  expect(view.container.querySelector('.work-bulk').textContent).toContain('منها 1 غير ظاهرة بالتصفية');

  await type(view.field('filterText'), 'لا شيء');
  expect(selectAll(view).checked).toBe(false);
  expect(selectAll(view).disabled).toBe(true);
  await view.unmount();
});

it('selects all shown sites past the limit, and the limit message disables the bulk button', async () => {
  workProjectsApi.listSites.mockResolvedValue({ sites: Array.from({ length: 501 }, (_, i) => site(i + 1)) });
  const view = await open();
  await click(selectAll(view));
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (501)');
  expect(bulkButton(view).disabled).toBe(true);
  expect(view.container.textContent).toContain('الحد 500 موقع في المرة');
  await click(selectAll(view));
  expect(bulkButton(view).textContent).toBe('تحديد الشروط للمحدد (0)');
  expect(view.container.textContent).not.toContain('الحد 500 موقع في المرة');
  await view.unmount();
}, 30000);

it('has no header checkbox on a project that is not active', async () => {
  const view = await open({ ...PROJECT, status: 'completed' });
  expect(selectAll(view)).toBeNull();
  await view.unmount();
});
