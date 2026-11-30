import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ManagerDetail from './ManagerDetail';

jest.mock('../../repositories/coreRepository', () => ({ __esModule: true, default: { orders: { update: jest.fn() } } }));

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

test('each awaiting-reason row has an add-reason action and the order link carries the return state', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const manager = { managerKey: '10', managerName: 'Manager Alpha', score: 60, direction: { direction: 'stable' }, components: [], technicians: [] };
  const items = [{ id: 'ORD-1', managerKey: '10', cohort: 'prior_backlog', outcome: 'awaiting_reason', reasonCategory: 'awaiting_reason' }];
  const returnTo = '/operations-manager/operations-date?date=2026-11-29&manager=10#awaiting-reason-section';
  act(() => root.render(<MemoryRouter><ManagerDetail manager={manager} carryForward={{ total: 1, items }} action={{}} lang="en" returnTo={returnTo} /></MemoryRouter>));
  expect(Array.from(host.querySelectorAll('button')).filter((button) => button.textContent === 'Add reason')).toHaveLength(1);
  expect(host.querySelector('#awaiting-reason-section')).not.toBeNull();
  act(() => root.unmount());
});

test('shows carry-forward points per order and late closures under closure quality (policy v3)', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const manager = {
    managerKey: '20', managerName: 'Manager V3', score: 66.9, direction: { direction: 'stable' }, technicians: [],
    components: [
      { key: 'carry_forward_discipline', status: 'scored', score: 62.5, numerator: 3, denominator: 8, appliedWeight: 20, evidence: [
        { id: 't3', requestNumber: 'REQ-3', reasonClass: 'operational_reason', priorBacklog: false, points: 0.5 },
        { id: 'b2', requestNumber: 'REQ-B2', reasonClass: 'awaiting_reason', priorBacklog: true, points: 1.5 },
        { id: 'b3', requestNumber: 'REQ-B3', reasonClass: 'customer_reason', priorBacklog: true, points: 0 },
      ] },
      { key: 'closure_quality', status: 'scored', score: 96.25, numerator: 7, denominator: 8, appliedWeight: 15, lateClosures: [{ id: 't2', requestNumber: 'REQ-2', completedAtRiyadh: '22:30' }] },
    ],
  };
  act(() => root.render(<MemoryRouter><ManagerDetail manager={manager} carryForward={{ total: 0, items: [] }} action={{}} lang="ar" /></MemoryRouter>));
  const captions = [...host.querySelectorAll('caption')].map((caption) => caption.textContent);
  expect(captions).toContain('انضباط الترحيل: نقاط كل طلب مرحّل');
  expect(captions).toContain('جودة الإغلاق: طلبات أُغلقت بعد 22:00');
  const carryRows = [...host.querySelectorAll('table')][0].querySelectorAll('tbody tr');
  expect([...carryRows].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent))).toEqual([
    ['REQ-3', 'سبب تشغيلي', '—', '0.5'],
    ['REQ-B2', 'بلا سبب', 'نعم (+0.5)', '1.5'],
    ['REQ-B3', 'سبب من العميل', 'نعم', '0'],
  ]);
  expect(host.textContent).toContain('22:30');
  expect(host.textContent).toContain('انضباط الترحيل');
  act(() => root.unmount());
});
