import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import PerformanceTrend from './PerformanceTrend';

test('exposes direction as text and accessible name', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<PerformanceTrend lang="ar" trend={{ direction: 'improving', delta: 6 }} />));
  expect(host.textContent).toContain('تحسن');
  expect(host.firstChild.getAttribute('aria-label')).toContain('+6');
  act(() => root.unmount());
});

test('renders history points by source with the direction text', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const points = [
    { operationalDate: '2026-11-27', source: 'snapshot', score: 70 },
    { operationalDate: '2026-11-28', source: 'recalculated', score: 64 },
    { operationalDate: '2026-11-29', source: 'unavailable', score: null },
  ];
  act(() => root.render(<PerformanceTrend lang="en" trend={{ direction: 'declining', delta: -6 }} points={points} />));
  expect(host.querySelectorAll('circle[data-source="snapshot"]')).toHaveLength(1);
  expect(host.querySelectorAll('circle[data-source="recalculated"]')).toHaveLength(1);
  expect(host.querySelectorAll('circle[data-source="unavailable"]')).toHaveLength(0);
  expect(host.textContent).toContain('Declining');
  act(() => root.unmount());
});
