import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import fs from 'fs';
import path from 'path';
import FinanceAdminGate from './FinanceAdminGate';
import useAwStatus from '../../hooks/useAwStatus';

jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../pages/ProgramControlWorkspace', () => ({ __esModule: true, default: () => <p data-testid="program-control" /> }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const ON = { loading: false, awHttp: true, awWrites: true, financeHttp: true };
let container; let root;
const render = () => act(async () => root.render(<FinanceAdminGate><p data-testid="child" /></FinanceAdminGate>));
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('renders nothing while the status loads', async () => {
  useAwStatus.mockReturnValue({ ...ON, loading: true });
  await render();
  expect(container.innerHTML).toBe('');
});

test.each([['awHttp'], ['awWrites'], ['financeHttp']])('falls back to ProgramControlWorkspace when %s is off', async (flag) => {
  useAwStatus.mockReturnValue({ ...ON, [flag]: false });
  await render();
  expect(container.querySelector('[data-testid="program-control"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="child"]')).toBeNull();
});

test('renders the children when all three flags are on', async () => {
  useAwStatus.mockReturnValue(ON);
  await render();
  expect(container.querySelector('[data-testid="child"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="program-control"]')).toBeNull();
});

test('every /admin/accounting route in App.js is wrapped by the gate', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../App.js'), 'utf8');
  const routes = source.split('\n').filter((line) => line.includes('path="/admin/accounting'));
  expect(routes.length).toBeGreaterThanOrEqual(8);
  routes.forEach((line) => expect(line).toContain('<FinanceAdminGate>'));
});

test('/admin/finance-settings is registered once and wrapped by the gate, so flags off fall back like today', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../App.js'), 'utf8');
  const routes = source.split('\n').filter((line) => line.includes('path="/admin/finance-settings'));
  expect(routes).toHaveLength(1);
  expect(routes[0]).toContain('<FinanceAdminGate><FinanceSettingsPage /></FinanceAdminGate>');
  expect(routes[0]).toContain("allowedRoles={['admin']}");
  expect(source).toMatch(/import FinanceSettingsPage from '\.\/pages\/FinanceSettingsPage'/);
});
