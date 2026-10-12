import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import PerformanceTrend from './PerformanceTrend';

test('exposes direction as text and accessible name', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<PerformanceTrend lang="ar" trend={{ direction: 'improving', delta: 6, points: [] }} />));
  expect(host.textContent).toContain('تحسن');
  expect(host.firstChild.getAttribute('aria-label')).toContain('+6');
  act(() => root.unmount());
});
