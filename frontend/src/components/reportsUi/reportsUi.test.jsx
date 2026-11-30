import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { StatusBadge, Sparkline, ScoreBar, ManagerCard, ErrorState, DataTable } from './index';

function render(element) {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(element));
  return { host, root };
}

test('status badge carries text, not only color', () => {
  const { host } = render(<StatusBadge label="intervention_required" lang="en" />);
  expect(host.textContent).toContain('Intervention required');
  expect(host.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
});

test('sparkline draws solid, hollow and missing points and a text label', () => {
  const points = [
    { operationalDate: '2026-11-27', source: 'snapshot', score: 70 },
    { operationalDate: '2026-11-28', source: 'recalculated', score: 75 },
    { operationalDate: '2026-11-29', source: 'unavailable', score: null },
  ];
  const { host } = render(<Sparkline points={points} lang="en" />);
  expect(host.querySelectorAll('circle[data-source="snapshot"]')).toHaveLength(1);
  expect(host.querySelectorAll('circle[data-source="recalculated"]')).toHaveLength(1);
  expect(host.querySelector('svg').getAttribute('aria-label')).toMatch(/70.*75/);
});

test('score bar exposes the weighted components as text', () => {
  const components = [{ key: 'daily_commitment_execution', score: 80, appliedWeight: 50, status: 'scored' }, { key: 'closure_quality', score: 60, appliedWeight: 50, status: 'scored' }];
  const { host } = render(<ScoreBar score={70} components={components} lang="en" />);
  expect(host.querySelector('[role="img"]').getAttribute('aria-label')).toContain('70');
  expect(host.textContent).toContain('Commitments');
});

test('manager card is a keyboard-selectable button', () => {
  const onSelect = jest.fn();
  const manager = { managerKey: '10', managerName: 'Ali', score: 72.5, label: 'watch', confidence: 'medium', components: [], direction: { direction: 'stable' } };
  const { host } = render(<ManagerCard manager={manager} selected={false} onSelect={onSelect} lang="en" historyPoints={[]} />);
  const button = host.querySelector('button');
  act(() => { button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); button.click(); });
  expect(onSelect).toHaveBeenCalledWith('10');
  expect(button.getAttribute('aria-pressed')).toBe('false');
});

test('error state shows the request id and retries', () => {
  const onRetry = jest.fn();
  const { host } = render(<ErrorState message="Failed" requestId="req-1" onRetry={onRetry} />);
  expect(host.textContent).toContain('req-1');
  act(() => host.querySelector('button').click());
  expect(onRetry).toHaveBeenCalled();
});

test('data table stacks rows with labels for phones', () => {
  const { host } = render(<DataTable caption="Orders" columns={[{ key: 'id', label: 'Order' }, { key: 'n', label: 'Devices', numeric: true }]} rows={[{ id: 'A1', n: 2 }]} />);
  expect(host.querySelector('td[data-label="Order"]').textContent).toBe('A1');
  expect(host.querySelector('caption').textContent).toBe('Orders');
});
