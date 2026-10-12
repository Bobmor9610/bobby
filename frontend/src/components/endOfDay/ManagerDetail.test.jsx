import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ManagerDetail from './ManagerDetail';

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
