import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import ManagerDetail from './ManagerDetail';
import MonitoringOverview from './MonitoringOverview';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../repositories/coreRepository', () => ({ __esModule: true, default: { orders: { update: jest.fn() } } }));

global.IS_REACT_ACT_ENVIRONMENT = true;
const returnTo = '/operations-manager/operations-date?date=2026-11-29&manager=10';
const Order = () => <pre data-testid="state">{JSON.stringify(useLocation().state)}</pre>;
const open = async (ui, id = 'ORD-1') => {
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(
    <MemoryRouter><Routes><Route path="/" element={ui} /><Route path="/operations-manager/orders/:id" element={<Order />} /></Routes></MemoryRouter>
  ));
  await act(async () => { host.querySelector(`a[href="/operations-manager/orders/${id}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })); });
  const state = JSON.parse(host.querySelector('[data-testid="state"]').textContent);
  act(() => root.unmount());
  return state;
};
const item = { id: 'ORD-1', managerKey: '10', managerName: 'Alpha', cohort: 'prior_backlog', outcome: 'awaiting_reason', reasonCategory: 'awaiting_reason', risks: [] };

test('end-of-day order link passes the report as return target', async () => {
  const manager = { managerKey: '10', managerName: 'Alpha', score: 60, direction: { direction: 'stable' }, components: [], technicians: [] };
  const state = await open(<ManagerDetail manager={manager} carryForward={{ total: 1, items: [item] }} action={{}} lang="en" returnTo={returnTo} />);
  expect(state).toEqual({ from: 'daily-report', returnTo: `${returnTo}#awaiting-reason-section` });
});

test('monitoring order link passes the monitoring report as return target', async () => {
  const report = { workload: {}, managerPerformance: [{ managerKey: '10', managerName: 'Alpha', carryForward: [item] }] };
  const state = await open(<MonitoringOverview report={report} lang="en" returnTo={returnTo} />);
  expect(state).toEqual({ from: 'daily-monitoring', returnTo: `${returnTo}#awaiting-reason-section` });
});

test('monitoring awaiting-reason rows get the add-reason action', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const report = { workload: {}, managerPerformance: [{ managerKey: '10', managerName: 'Alpha', carryForward: [item] }] };
  await act(async () => root.render(<MemoryRouter><MonitoringOverview report={report} lang="en" /></MemoryRouter>));
  expect(host.querySelector('#awaiting-reason-section')).not.toBeNull();
  expect(Array.from(host.querySelectorAll('button')).some((button) => button.textContent === 'Add reason')).toBe(true);
  act(() => root.unmount());
});

test('an order opened from the emergencies table returns to the emergencies section', async () => {
  const emergency = { ...item, id: 'ORD-2', outcome: 'open', reasonCategory: 'customer', cohort: 'same_day_emergency' };
  const report = { workload: {}, managerPerformance: [{ managerKey: '10', managerName: 'Alpha', carryForward: [emergency] }] };
  const state = await open(<MonitoringOverview report={report} lang="en" returnTo={returnTo} />, 'ORD-2');
  expect(state).toEqual({ from: 'daily-monitoring', returnTo: `${returnTo}#emergencies-section` });
});
