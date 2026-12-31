import React from 'react';
import { Route, Routes } from 'react-router-dom';
import WorkSitesPage from './WorkSitesPage';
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
  workProjectsApi: { listSites: jest.fn(), readSite: jest.fn() },
}));

const PROJECT = { id: 7, name: 'مشروع مدارس القطيف', status: 'active' };
const AREAS = [{ id: 3, name: 'شمال القطيف' }, { id: 4, name: 'جزيرة تاروت' }];
const TYPES = [{ id: 1, code: 'split', labelAr: 'سبليت' }, { id: 2, code: 'window', labelAr: 'شباك' }];
const SITES = [
  { id: 51, siteCode: '53328', name: 'ثانوية القطيف الأولى', siteType: 'school', areaId: 3, lifecycle: 'open', status: 'in_progress',
    lines: [{ code: 'split', plannedQty: 12, cancelledQty: 0, installedQty: 4 }], version: 4 },
  { id: 52, siteCode: '90001', name: 'مبنى الإدارة', siteType: 'building', areaId: 4, lifecycle: 'open', status: 'new',
    lines: [{ code: 'window', plannedQty: 6, cancelledQty: 2, installedQty: 0 }], version: 1 },
];

const open = async (project = PROJECT) => {
  const view = await renderAt('/admin/work-projects/7/sites', (
    <Routes>
      <Route path="/admin/work-projects/:projectId/sites" element={<WorkSitesPage areas={AREAS} equipmentTypes={TYPES} project={project} />} />
    </Routes>
  ));
  const rows = () => Array.from(view.container.querySelectorAll('tbody tr'))
    .map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent));
  const button = (text) => Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === text);
  const field = (name) => view.container.querySelector(`[name="${name}"]`);
  return { ...view, rows, button, field };
};

beforeEach(() => {
  workProjectsApi.listSites.mockReset().mockResolvedValue({ sites: SITES });
  workProjectsApi.readSite.mockReset();
});
afterEach(() => { document.body.innerHTML = ''; });

it('lists the sites with installed of planned per type and links each to its page', async () => {
  const view = await open();
  expect(workProjectsApi.listSites).toHaveBeenCalledWith(7);
  expect(Array.from(view.container.querySelectorAll('thead th')).map((th) => th.textContent))
    .toEqual(['الرمز', 'الاسم', 'النوع', 'المنطقة', 'سبليت', 'شباك', 'الحالة', '']);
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
  await click(view.container.querySelector('tbody tr button'));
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
