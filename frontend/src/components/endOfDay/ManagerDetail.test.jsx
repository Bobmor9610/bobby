import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ManagerDetail from './ManagerDetail';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});

test('keeps optional action warning visible without disabling closure controls', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const manager = { managerKey: '10', managerName: 'Manager Alpha', direction: { direction: 'stable', points: [] }, components: [{ key: 'backlog_recovery', score: 50, numerator: 1, denominator: 2, appliedWeight: 30 }], technicians: [{ technicianId: 2, technicianName: 'Ali', completed: 1, total: 2 }] };
  act(() => root.render(<ManagerDetail manager={manager} carryForward={{ total: 1, items: [{ id: 'ORD-1', managerKey: '10', cohort: 'prior_backlog', outcome: 'open', risks: [] }] }} action={{}} lang="en" />));
  expect(host.textContent).toContain('Optional explanation and action');
  expect(host.textContent).toContain('closure remains available');
  expect(host.textContent).toContain('Technicians as execution evidence');
  expect(host.querySelector('fieldset').disabled).toBe(false);
  act(() => root.unmount());
});

test('lists awaiting-reason orders with a link to the order', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const manager = { managerKey: '10', managerName: 'Manager Alpha', score: 60, direction: { direction: 'stable' }, components: [], technicians: [] };
  const items = [
    { id: 'ORD-1', managerKey: '10', cohort: 'prior_backlog', outcome: 'open', reasonCategory: 'awaiting_reason' },
    { id: 'ORD-2', managerKey: '10', cohort: 'prior_backlog', outcome: 'open', reasonCategory: 'customer' },
  ];
  act(() => root.render(<MemoryRouter><ManagerDetail manager={manager} carryForward={{ total: 2, items }} action={{}} lang="en" /></MemoryRouter>));
  const link = host.querySelector('a[href="/operations-manager/orders/ORD-1"]');
  expect(link).not.toBeNull();
  expect(host.querySelectorAll('a')).toHaveLength(1);
  act(() => root.unmount());
});
