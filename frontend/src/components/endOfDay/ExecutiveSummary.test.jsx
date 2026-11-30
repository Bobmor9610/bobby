import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import ExecutiveSummary from './ExecutiveSummary';

test('shows executive outcomes and manager intervention with non-color text', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const report = {
    workload: { total: 8, carryForward: 5, outcomes: { completed: 3, awaitingReason: 2 }, cohorts: { sameDayEmergencies: 1, priorBacklog: 2 } },
    executive: { interventionManagers: [{ managerTechnicianId: 10 }] },
    dataQuality: { unownedOrders: 1 }, policy: { version: 1 },
    managerPerformance: [{ managerKey: '10', managerName: 'Manager Alpha', score: 55, label: 'intervention_required', confidence: 'medium', direction: { direction: 'declining', delta: -7, points: [] } }],
  };
  act(() => root.render(<ExecutiveSummary report={report} lang="en" selectedManagerKey="10" />));
  expect(host.textContent).toContain('Executive summary');
  expect(host.textContent).toContain('Intervention required');
  expect(host.textContent).toContain('Declining');
  expect(host.textContent).toContain('Awaiting reason: 2');
  expect(host.querySelector('section').getAttribute('dir')).toBe('ltr');
  expect(host.querySelector('section').classList.contains('executive-summary')).toBe(true);
  expect(host.querySelectorAll('.r-kpi')).toHaveLength(4);
  expect(host.textContent).toContain('Managers needing intervention');
  expect(host.querySelectorAll('.r-kpi')[3].textContent).toContain('1');
  act(() => root.unmount());
});
