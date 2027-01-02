import React from 'react';
import { Route, Routes } from 'react-router-dom';
import WorkProjectShell, { projectDay, riyadhDate } from './WorkProjectShell';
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
  workProjectsApi: { read: jest.fn(), listSites: jest.fn(), readSite: jest.fn(), listDeliveries: jest.fn(),
    listTeams: jest.fn(), updateSettings: jest.fn(), readPlan: jest.fn() },
}));

const DATA = {
  project: { id: 7, name: 'مشروع مدارس القطيف', status: 'active', startDate: '2027-01-04', targetDate: '2027-01-24', customerAccountId: null },
  areas: [],
  equipmentTypes: [],
  totals: { sites: 122, openSites: 120, plannedUnits: 820, installedUnits: 312 },
};
const open = (entry) => renderAt(entry, (
  <Routes><Route path="/admin/work-projects/:projectId/*" element={<WorkProjectShell />} /></Routes>
));

beforeEach(() => {
  jest.useFakeTimers('modern');
  jest.setSystemTime(new Date('2027-01-12T09:00:00Z'));
  workProjectsApi.read.mockReset().mockResolvedValue(DATA);
  workProjectsApi.listSites.mockReset().mockResolvedValue({ sites: [] });
  workProjectsApi.readPlan.mockReset().mockResolvedValue({
    today: '2027-01-12', days: ['2027-01-12'], teams: [], unplanned: [], counts: { draft: 0, approved: 0 },
  });
});
afterEach(() => { jest.useRealTimers(); document.body.innerHTML = ''; });

it('shows the header, the totals and the mockup sidebar with the shipped entries live', async () => {
  const { container, unmount } = await open('/admin/work-projects/7');
  expect(workProjectsApi.read).toHaveBeenCalledWith('7');
  expect(container.querySelector('h1').textContent).toBe('مشروع مدارس القطيف');
  expect(container.querySelector('.work-head').textContent)
    .toContain('العميل: غير محدد · البداية 2027-01-04 · الهدف 2027-01-24 (21 يوم) · اليوم 9 من 21');
  expect(Array.from(container.querySelectorAll('.work-kpi')).map((kpi) => kpi.textContent))
    .toEqual(['122المواقع', '820الوحدات المخططة', '312الوحدات المركبة']);
  const side = container.querySelector('.work-side');
  expect(Array.from(side.querySelectorAll('a')).map((a) => [a.textContent, a.getAttribute('href')]))
    .toEqual([['الرئيسية', '/admin/work-projects/7'], ['المواقع122', '/admin/work-projects/7/sites'],
      ['لوحة التخطيط', '/admin/work-projects/7/plan'], ['التوريد', '/admin/work-projects/7/deliveries'], ['الفرق', '/admin/work-projects/7/teams'],
      ['الإعدادات', '/admin/work-projects/7/settings']]);
  expect(side.querySelector('a.active').textContent).toBe('الرئيسية');
  expect(Array.from(side.querySelectorAll('.work-side-soon')).map((entry) => entry.firstChild.textContent))
    .toEqual(['اليوم', 'المشاكل والملاحظات', 'الفحص والشهادات', 'التقارير']);
  expect(side.querySelectorAll('.work-side-soon small')).toHaveLength(4);
  await unmount();
});

it('routes to the site pages without reading the project again', async () => {
  const { container, unmount } = await open('/admin/work-projects/7');
  await click(container.querySelector('a[href="/admin/work-projects/7/sites"]'));
  expect(container.querySelector('.work-side a.active').textContent).toBe('المواقع122');
  expect(container.querySelector('main h2').textContent).toBe('المواقع');
  expect(workProjectsApi.listSites).toHaveBeenCalledWith(7);
  expect(container.querySelector('.work-kpi')).toBeNull();
  expect(workProjectsApi.read).toHaveBeenCalledTimes(1);
  await unmount();
});

it('opens the planning board from its nav link', async () => {
  const { container, unmount } = await open('/admin/work-projects/7');
  await click(container.querySelector('a[href="/admin/work-projects/7/plan"]'));
  expect(container.querySelector('.work-side a.active').textContent).toBe('لوحة التخطيط');
  expect(container.querySelector('main h2').textContent).toBe('لوحة التخطيط');
  expect(workProjectsApi.readPlan).toHaveBeenCalledWith(7, null, 7);
  await unmount();
});

it('opens the deliveries tab on its route with a link from a delivery to its site', async () => {
  workProjectsApi.listDeliveries.mockReset().mockResolvedValue({
    deliveries: [{ id: 5, siteId: 3, siteCode: '90001', siteName: 'مدرسة الجش', code: 'split', labelAr: 'سبليت', qty: 2,
      status: 'scheduled', version: 1 }],
    counts: { scheduled: 1 },
  });
  const { container, unmount } = await open('/admin/work-projects/7/deliveries');
  expect(container.querySelector('.work-side a.active').textContent).toBe('التوريد');
  expect(container.querySelector('tbody a').getAttribute('href')).toBe('/admin/work-projects/7/sites/3');
  await unmount();
});

it('opens the teams tab on its route', async () => {
  workProjectsApi.listTeams.mockReset().mockResolvedValue({ teams: [] });
  const { container, unmount } = await open('/admin/work-projects/7/teams');
  expect(container.querySelector('.work-side a.active').textContent).toBe('الفرق');
  expect(container.querySelector('main h2').textContent).toBe('الفرق');
  expect(workProjectsApi.listTeams).toHaveBeenCalledWith(7);
  await unmount();
});

it('reads the project again after the settings are saved, and keeps it when that read fails', async () => {
  const project = { ...DATA.project, version: 1, readinessMandatory: [] };
  const equipmentTypes = [{ code: 'split', labelAr: 'سبليت', defaultDailyCapacity: 6 }];
  workProjectsApi.read.mockResolvedValueOnce({ ...DATA, project, equipmentTypes })
    .mockResolvedValueOnce({ ...DATA, project: { ...project, version: 2 }, equipmentTypes: [{ ...equipmentTypes[0], defaultDailyCapacity: 8 }] })
    .mockRejectedValueOnce({ response: { data: { code: 'WORK_UNAVAILABLE' } } });
  workProjectsApi.updateSettings.mockReset().mockResolvedValue({});
  const { container, unmount } = await open('/admin/work-projects/7/settings');
  const capacity = () => container.querySelector('[name="capacity-split"]');
  const save = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'حفظ');
  expect(container.querySelector('.work-side a.active').textContent).toBe('الإعدادات');
  await type(capacity(), '8');
  await click(save());
  expect(workProjectsApi.read).toHaveBeenCalledTimes(2);
  expect(capacity().value).toBe('8');
  expect(save().disabled).toBe(true);
  await type(capacity(), '9');
  await click(save());
  expect(workProjectsApi.updateSettings.mock.calls[1][1].expectedVersion).toBe(2);
  expect(container.querySelector('h1').textContent).toBe(DATA.project.name);
  expect(container.querySelector('main [role="alert"]').textContent).toContain('الخدمة غير متاحة');
  await unmount();
});

it('opens the site page on its route with a link back to the sites list', async () => {
  workProjectsApi.readSite.mockReset().mockResolvedValue({
    site: { id: 3, areaId: 1, siteType: 'school', siteCode: '90001', name: 'مدرسة الجش', latitude: null, longitude: null,
      locationPrecision: 'unknown', lifecycle: 'open', status: 'new', version: 1 },
    contacts: [], lines: [], events: [],
  });
  const { container, unmount } = await open('/admin/work-projects/7/sites/3');
  expect(workProjectsApi.readSite).toHaveBeenCalledWith('3');
  expect(container.querySelector('main h2').textContent).toContain('مدرسة الجش');
  expect(container.querySelector('.work-site-head a').getAttribute('href')).toBe('/admin/work-projects/7/sites');
  await unmount();
});

it('shows the Arabic message for an unknown project', async () => {
  workProjectsApi.read.mockRejectedValue({ response: { data: { code: 'WORK_NOT_FOUND' } } });
  const { container, unmount } = await open('/admin/work-projects/99/sites/3');
  expect(container.querySelector('[role="alert"]').textContent).toBe('العنصر المطلوب غير موجود.');
  await unmount();
});

it('takes today from Riyadh and keeps the day number inside the project', () => {
  expect(riyadhDate(new Date('2027-01-11T21:30:00Z'))).toBe('2027-01-12');
  expect(projectDay('2027-01-04', '2027-01-24', '2027-01-04')).toEqual({ day: 1, total: 21 });
  expect(projectDay('2027-01-04', '2027-01-24', '2027-01-23')).toEqual({ day: 20, total: 21 });
  expect(projectDay('2027-01-04', '2027-01-24', '2027-01-24')).toEqual({ day: 21, total: 21 });
  expect(projectDay('2027-01-04', '2027-01-24', '2027-01-01')).toEqual({ day: 0, total: 21 });
  expect(projectDay('2027-01-04', '2027-01-24', '2027-02-09')).toEqual({ day: 21, total: 21 });
  expect(projectDay('2027-01-04', '2027-01-04', '2027-01-04')).toEqual({ day: 1, total: 1 });
  expect(projectDay(null, '2027-01-24', '2027-01-04')).toBeNull();
});
