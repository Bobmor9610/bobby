import React from 'react';
import { useLocation } from 'react-router-dom';
import WorkProjectCreate from './WorkProjectCreate';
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
  workProjectsApi: { create: jest.fn() },
}));

function Where() { return <output>{useLocation().pathname}</output>; }

const open = async () => {
  const view = await renderAt('/operations-manager/work-projects/new', <><WorkProjectCreate /><Where /></>);
  const field = (name) => view.container.querySelector(`[name="${name}"]`);
  return {
    ...view,
    field,
    submit: () => click(view.container.querySelector('button[type="submit"]')),
    alert: () => view.container.querySelector('[role="alert"]')?.textContent,
    path: () => view.container.querySelector('output').textContent,
  };
};

beforeEach(() => { workProjectsApi.create.mockReset(); });
afterEach(() => { document.body.innerHTML = ''; });

it('submits trimmed areas without a customer and opens the new project', async () => {
  workProjectsApi.create.mockResolvedValue({ project: { id: 41 } });
  const view = await open();
  await type(view.field('name'), '  مشروع القطيف  ');
  await type(view.field('startDate'), '2027-01-04');
  await type(view.field('targetDate'), '2027-01-24');
  await type(view.field('areas'), '  شمال القطيف \n\n جزيرة تاروت  \n');
  await view.submit();
  expect(workProjectsApi.create).toHaveBeenCalledWith(
    { name: 'مشروع القطيف', startDate: '2027-01-04', targetDate: '2027-01-24', areas: ['شمال القطيف', 'جزيرة تاروت'] },
    { clientRequestId: expect.stringMatching(/^[A-Za-z0-9_-]{8,100}$/) },
  );
  expect(view.path()).toBe('/operations-manager/work-projects/41');
  await view.unmount();
});

it.each([
  ['a target date before the start', { name: 'م', startDate: '2027-01-24', targetDate: '2027-01-04', areas: 'أ' }, 'تاريخ الهدف قبل تاريخ البداية.'],
  ['a blank name', { name: '  ', areas: 'أ' }, 'اسم المشروع مطلوب.'],
  ['no area', { name: 'م', areas: ' \n ' }, 'أدخل منطقة واحدة على الأقل.'],
  ['a repeated area', { name: 'م', areas: 'أ\n أ ' }, 'اسم منطقة مكرر.'],
])('refuses %s', async (_title, values, message) => {
  const view = await open();
  for (const [name, value] of Object.entries(values)) await type(view.field(name), value);
  await view.submit();
  expect(view.alert()).toBe(message);
  expect(workProjectsApi.create).not.toHaveBeenCalled();
  await view.unmount();
});

it('repeats the request id when the same form is retried and changes it after an edit', async () => {
  workProjectsApi.create.mockRejectedValue({ response: { data: { code: 'WORK_UNAVAILABLE' } } });
  const view = await open();
  await type(view.field('name'), 'م');
  await type(view.field('areas'), 'أ');
  await view.submit();
  expect(view.alert()).toBe('الخدمة غير متاحة حاليًا. حاول بعد قليل.');
  await view.submit();
  await type(view.field('name'), 'مم');
  await view.submit();
  const ids = workProjectsApi.create.mock.calls.map(([, options]) => options.clientRequestId);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
  expect(workProjectsApi.create.mock.calls[0][0]).toEqual({ name: 'م', startDate: null, targetDate: null, areas: ['أ'] });
  await view.unmount();
});
