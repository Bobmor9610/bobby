import React from 'react';
import WorkDeliveriesPage from './WorkDeliveriesPage';
import { workProjectsApi } from '../../services/workProjectsApi';
import { click, renderAt } from './testUtils';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../services/workProjectsApi', () => ({
  ...jest.requireActual('../../services/workProjectsApi'),
  workProjectsApi: { listDeliveries: jest.fn(), updateDelivery: jest.fn() },
}));

const PROJECT = { id: 7, status: 'active' };
const ROW = { id: 5, siteId: 51, siteCode: '53328', siteName: 'ثانوية القطيف', code: 'split', labelAr: 'سبليت', qty: 12,
  status: 'scheduled', version: 2 };
const COUNTS = { scheduled: 3, in_transit: 0, delivered: 2, partial: 0, problem: 1, cancelled: 0 };

const open = async (project = PROJECT) => {
  const view = await renderAt('/', <WorkDeliveriesPage equipmentTypes={[]} project={project} />);
  const button = (text) => Array.from(view.container.querySelectorAll('button')).find((b) => b.textContent === text);
  return { ...view, button, chips: () => Array.from(view.container.querySelectorAll('.work-chips button')) };
};

beforeEach(() => {
  workProjectsApi.listDeliveries.mockReset().mockResolvedValue({ deliveries: [ROW], counts: COUNTS });
  workProjectsApi.updateDelivery.mockReset().mockResolvedValue({ warnings: [] });
});
afterEach(() => { document.body.innerHTML = ''; });

it('shows a chip per status with its count and requests the chosen status', async () => {
  const view = await open();
  expect(workProjectsApi.listDeliveries).toHaveBeenCalledWith(7, '');
  expect(view.chips().map((chip) => chip.textContent))
    .toEqual(['الكل (6)', 'مجدول (3)', 'في الطريق (0)', 'تم التوريد (2)', 'توريد جزئي (0)', 'مشكلة (1)', 'ملغى (0)']);
  workProjectsApi.listDeliveries.mockResolvedValue({ deliveries: [], counts: COUNTS });
  await click(view.button('مشكلة (1)'));
  expect(workProjectsApi.listDeliveries).toHaveBeenLastCalledWith(7, 'problem');
  expect(view.button('مشكلة (1)').getAttribute('aria-pressed')).toBe('true');
  expect(view.container.textContent).toContain('لا يوجد توريد بهذه الحالة.');
  await view.unmount();
});

it('reloads with the same status after a change, with no add button', async () => {
  const view = await open();
  await click(view.button('مجدول (3)'));
  expect(view.button('إضافة توريد')).toBeUndefined();
  await click(view.button('في الطريق'));
  expect(workProjectsApi.updateDelivery).toHaveBeenCalledWith(5, { expectedVersion: 2, changes: { status: 'in_transit' } },
    expect.anything());
  expect(workProjectsApi.listDeliveries).toHaveBeenCalledTimes(3);
  expect(workProjectsApi.listDeliveries).toHaveBeenLastCalledWith(7, 'scheduled');
  await view.unmount();
});

it('ignores a late answer of an earlier filter', async () => {
  let late;
  workProjectsApi.listDeliveries.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
  workProjectsApi.listDeliveries.mockResolvedValue({ deliveries: [], counts: COUNTS });
  const view = await open();
  await click(view.button('مشكلة'));
  late({ deliveries: [ROW], counts: COUNTS });
  await click(view.chips()[5]);
  expect(view.container.querySelector('tbody')).toBeNull();
  await view.unmount();
});

it('is read only on a project that is not active and shows a load error in Arabic', async () => {
  const view = await open({ id: 7, status: 'completed' });
  expect(view.container.querySelector('tbody button')).toBeNull();
  await view.unmount();
  workProjectsApi.listDeliveries.mockRejectedValue({ response: { data: { code: 'WORK_UNAVAILABLE' } } });
  const failed = await open();
  expect(failed.container.querySelector('[role="alert"]').textContent).toContain('الخدمة غير متاحة');
  expect(failed.container.querySelector('[role="status"]')).toBeNull();
  await failed.unmount();
});
