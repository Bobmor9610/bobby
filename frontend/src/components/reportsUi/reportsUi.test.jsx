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

test('sparkline leaves a gap across an unavailable day', () => {
  const points = [
    { operationalDate: '2026-11-26', source: 'snapshot', score: 70 },
    { operationalDate: '2026-11-27', source: 'unavailable', score: null },
    { operationalDate: '2026-11-28', source: 'recalculated', score: 75 },
    { operationalDate: '2026-11-29', source: 'snapshot', score: 80 },
  ];
  const { host } = render(<Sparkline points={points} lang="en" />);
  expect(host.querySelectorAll('circle')).toHaveLength(3);
  const lines = host.querySelectorAll('polyline');
  expect(lines).toHaveLength(1);
  expect(lines[0].getAttribute('points').trim().split(' ')).toHaveLength(2);
});

test('sparkline with no scored points shows visible text and no svg', () => {
  const en = render(<Sparkline points={[{ operationalDate: '2026-11-29', source: 'unavailable', score: null }]} lang="en" />);
  expect(en.host.querySelector('svg')).toBeNull();
  expect(en.host.querySelector('.r-sparkline-empty').textContent).toBe('Insufficient history');
  const ar = render(<Sparkline points={[]} lang="ar" />);
  expect(ar.host.querySelector('.r-sparkline-empty').textContent).toBe('لا يوجد تاريخ كافٍ');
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
  expect(host.querySelector('button').textContent).toBe('إعادة المحاولة');
  const en = render(<ErrorState message="Failed" onRetry={onRetry} lang="en" />);
  expect(en.host.querySelector('button').textContent).toBe('Retry');
  const custom = render(<ErrorState message="Failed" onRetry={onRetry} lang="en" retryLabel="Again" />);
  expect(custom.host.querySelector('button').textContent).toBe('Again');
});

test('data table stacks rows with labels for phones', () => {
  const { host } = render(<DataTable caption="Orders" columns={[{ key: 'id', label: 'Order' }, { key: 'n', label: 'Devices', numeric: true }]} rows={[{ id: 'A1', n: 2 }]} />);
  expect(host.querySelector('td[data-label="Order"]').textContent).toBe('A1');
  expect(host.querySelector('caption').textContent).toBe('Orders');
});

test('sparkline never joins points across a policy version change and marks the boundary', () => {
  const points = [
    { operationalDate: '2026-11-26', source: 'snapshot', policyVersion: 1, score: 60 },
    { operationalDate: '2026-11-27', source: 'snapshot', policyVersion: 1, score: 65 },
    { operationalDate: '2026-11-28', source: 'recalculated', policyVersion: 2, score: 70 },
    { operationalDate: '2026-11-29', source: 'recalculated', policyVersion: 2, score: 75 },
  ];
  const en = render(<Sparkline points={points} lang="en" />);
  const runs = en.host.querySelectorAll('polyline');
  expect(runs).toHaveLength(2);
  runs.forEach((run) => expect(run.getAttribute('points').trim().split(' ')).toHaveLength(2));
  const boundaries = en.host.querySelectorAll('line[data-boundary="policy"]');
  expect(boundaries).toHaveLength(1);
  expect(boundaries[0].getAttribute('stroke-dasharray')).toBeTruthy();
  expect(boundaries[0].querySelector('title').textContent).toBe('policy changed');
  const ar = render(<Sparkline points={points} lang="ar" />);
  expect(ar.host.querySelector('line[data-boundary="policy"] title').textContent).toBe('تغيّرت سياسة التقييم');
});

test('sparkline draws no boundary when every point has the same policy version', () => {
  const points = [
    { operationalDate: '2026-11-28', source: 'snapshot', policyVersion: 2, score: 70 },
    { operationalDate: '2026-11-29', source: 'snapshot', policyVersion: 2, score: 75 },
  ];
  const { host } = render(<Sparkline points={points} lang="en" />);
  expect(host.querySelectorAll('polyline')).toHaveLength(1);
  expect(host.querySelector('line[data-boundary="policy"]')).toBeNull();
});

describe('sortable data table', () => {
  const columns = [
    { key: 'name', label: 'Name', sortable: true },
    { key: 'n', label: 'Count', numeric: true, sortable: true },
    { key: 'd', label: 'Date', sortable: true, sortValue: (row) => new Date(row.d) },
    { key: 'plain', label: 'Plain' },
  ];
  const rows = [
    { id: 1, name: 'b', n: 10, d: '2026-11-03', plain: 'p1' },
    { id: 2, name: 'a', n: 9, d: '2026-11-01', plain: 'p2' },
    { id: 3, name: 'c', n: 9, d: '2026-11-02', plain: 'p3' },
    { id: 4, name: 'd', n: null, d: '2026-11-04', plain: 'p4' },
  ];
  const names = (host) => Array.from(host.querySelectorAll('tbody tr td:first-child')).map((td) => td.textContent);
  const header = (host, label) => Array.from(host.querySelectorAll('th')).find((th) => th.textContent.includes(label));
  const press = (el, key) => act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });

  test('keeps the default order until a header is used; only sortable columns get a button', () => {
    const { host } = render(<DataTable caption="t" columns={columns} rows={rows} lang="en" />);
    expect(names(host)).toEqual(['b', 'a', 'c', 'd']);
    expect(header(host, 'Plain').querySelector('button')).toBeNull();
    expect(header(host, 'Plain').hasAttribute('aria-sort')).toBe(false);
    expect(header(host, 'Name').querySelector('button[type="button"]')).not.toBeNull();
    expect(header(host, 'Name').getAttribute('aria-sort')).toBe('none');
  });

  test('click toggles ascending and descending with aria-sort and a visible arrow', () => {
    const { host } = render(<DataTable caption="t" columns={columns} rows={rows} lang="en" />);
    act(() => header(host, 'Name').querySelector('button').click());
    expect(names(host)).toEqual(['a', 'b', 'c', 'd']);
    expect(header(host, 'Name').getAttribute('aria-sort')).toBe('ascending');
    expect(header(host, 'Name').textContent).toContain('▲');
    act(() => header(host, 'Name').querySelector('button').click());
    expect(names(host)).toEqual(['d', 'c', 'b', 'a']);
    expect(header(host, 'Name').getAttribute('aria-sort')).toBe('descending');
    expect(header(host, 'Name').textContent).toContain('▼');
  });

  test('Enter and Space on the header button sort', () => {
    const { host } = render(<DataTable caption="t" columns={columns} rows={rows} lang="en" />);
    const button = header(host, 'Name').querySelector('button');
    press(button, 'Enter');
    expect(names(host)).toEqual(['a', 'b', 'c', 'd']);
    press(button, ' ');
    expect(names(host)).toEqual(['d', 'c', 'b', 'a']);
  });

  test('numbers sort numerically, blanks last, ties keep the original order, switching column resets other aria-sort', () => {
    const { host } = render(<DataTable caption="t" columns={columns} rows={rows} lang="en" />);
    act(() => header(host, 'Count').querySelector('button').click());
    expect(names(host)).toEqual(['a', 'c', 'b', 'd']); // 9, 9 (stable: a before c), 10, blank last
    act(() => header(host, 'Count').querySelector('button').click());
    expect(names(host)).toEqual(['b', 'a', 'c', 'd']); // 10, 9, 9 (stable), blank still last
    act(() => header(host, 'Date').querySelector('button').click());
    expect(header(host, 'Count').getAttribute('aria-sort')).toBe('none');
    expect(names(host)).toEqual(['a', 'c', 'b', 'd']);
  });

  test('text sorts with localeCompare in the page language', () => {
    const words = [{ id: 1, w: 'ب' }, { id: 2, w: 'أ' }, { id: 3, w: 'ت' }];
    const cols = [{ key: 'w', label: 'W', sortable: true }];
    const { host } = render(<DataTable caption="t" columns={cols} rows={words} lang="ar" />);
    act(() => host.querySelector('th button').click());
    expect(names(host)).toEqual(['أ', 'ب', 'ت']);
    const strings = [{ id: 1, w: 'item 10' }, { id: 2, w: 'Item 2' }, { id: 3, w: 'apple' }];
    const en = render(<DataTable caption="t" columns={cols} rows={strings} lang="en" />);
    act(() => en.host.querySelector('th button').click());
    expect(names(en.host)).toEqual(['apple', 'item 10', 'Item 2']);
  });
});
