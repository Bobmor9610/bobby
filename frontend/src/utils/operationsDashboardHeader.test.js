import fs from 'fs';
import path from 'path';
import { isOperationsDashboardHomePath } from './operationsDashboard';

test('only the dashboard home routes compact the app header', () => {
  expect(isOperationsDashboardHomePath('/operations-manager')).toBe(true);
  expect(isOperationsDashboardHomePath('/operations-manager/')).toBe(true);
  expect(isOperationsDashboardHomePath('/admin/operations')).toBe(true);
  for (const other of ['/operations-manager/orders', '/operations-manager/analytics', '/admin', '/admin/operations/teams', '/customer-service', '/technician']) {
    expect(isOperationsDashboardHomePath(other)).toBe(false);
  }
});

test('the compact phone header rules apply on the dashboard home only: one row, bell icon with badge, alert as a dot', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'index.css'), 'utf8');
  const start = css.indexOf('/* Operations dashboard home on phones');
  expect(start).toBeGreaterThan(-1);
  const block = css.slice(start);
  const selectors = block.match(/^[^\s/{}][^{}]*\{/gm) || [];
  expect(selectors.length).toBeGreaterThan(5);
  for (const selector of selectors) expect(selector).toMatch(/^body\.ui-mobile\.ops-dashboard-home /);
  expect(block).toMatch(/\.ops-dashboard-home \.nav \{\s*flex-wrap: nowrap;/);
  expect(block).toMatch(/\.notification-button > span:not\(\.notification-count\) \{\s*position: absolute; width: 1px;/);
  expect(block).toMatch(/\.notification-wrap > \.notification-today-alert \{[^}]*width: 12px;[^}]*font-size: 0;/);
  expect(block).toMatch(/\.workspace-mobile-launcher \{[^}]*inset-inline-start: 60px;/);
});
