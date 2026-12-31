import React from 'react';
import WorkProjectsList from './WorkProjectsList';
import { workProjectsApi } from '../../services/workProjectsApi';
import { renderAt } from './testUtils';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../services/workProjectsApi', () => ({
  ...jest.requireActual('../../services/workProjectsApi'),
  workProjectsApi: { list: jest.fn() },
}));

afterEach(() => { document.body.innerHTML = ''; });

it('lists projects with planned and installed units and links to each and to the create form', async () => {
  workProjectsApi.list.mockResolvedValue({ projects: [
    { id: 7, name: 'مشروع مدارس القطيف', status: 'active', startDate: '2027-01-04', targetDate: '2027-01-24', siteCount: 122, plannedUnits: 820, installedUnits: 312 },
  ] });
  const { container, unmount } = await renderAt('/admin/work-projects', <WorkProjectsList />);
  const cells = Array.from(container.querySelectorAll('tbody td')).map((cell) => cell.textContent);
  expect(cells).toEqual(['مشروع مدارس القطيف', 'نشط', '2027-01-04', '2027-01-24', '122', '820', '312']);
  expect(container.querySelector('tbody a').getAttribute('href')).toBe('/admin/work-projects/7');
  expect(container.querySelector('a.btn-primary').getAttribute('href')).toBe('/admin/work-projects/new');
  await unmount();
});

it('says there are no projects yet', async () => {
  workProjectsApi.list.mockResolvedValue({ projects: [] });
  const { container, unmount } = await renderAt('/admin/work-projects', <WorkProjectsList />);
  expect(container.textContent).toContain('لا توجد مشاريع بعد');
  await unmount();
});

it('shows the Arabic message when the list fails', async () => {
  workProjectsApi.list.mockRejectedValue({ response: { data: { code: 'WORK_DISABLED' } } });
  const { container, unmount } = await renderAt('/admin/work-projects', <WorkProjectsList />);
  expect(container.querySelector('[role="alert"]').textContent).toBe('قسم المشاريع غير مفعّل في هذه البيئة.');
  await unmount();
});
