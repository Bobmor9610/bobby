import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import FinanceWorkspace from './FinanceWorkspace';
import useAwStatus from '../hooks/useAwStatus';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'ar' }) }));
let mockRole = 'accountant';
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: mockRole } }) }));
jest.mock('../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../components/awFinance/AwQueues', () => ({
  __esModule: true,
  default: ({ readOnly, basePath }) => <p data-testid="queues">{`${readOnly}|${basePath}`}</p>,
}));
global.IS_REACT_ACT_ENVIRONMENT = true;

const ON = { loading: false, awHttp: true, awWrites: true, financeHttp: true, financeWrites: true, isSystemOwner: false };
let container;
let root;
const render = () => act(async () => root.render(<MemoryRouter><FinanceWorkspace view="requests" /></MemoryRouter>));
beforeEach(() => {
  mockRole = 'accountant';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('accountant writes and admin reads under /admin/accounting', async () => {
  useAwStatus.mockReturnValue(ON);
  await render();
  expect(container.querySelector('[data-testid="queues"]').textContent).toBe('false|/accountant');
  expect(container.querySelector('[data-section="finance"]')).not.toBeNull();
  mockRole = 'admin';
  await render();
  expect(container.querySelector('[data-testid="queues"]').textContent).toBe('true|/admin/accounting');
});

test('says the screen is not enabled unless all three flags are on', async () => {
  for (const off of [{ awHttp: false }, { awWrites: false }, { financeHttp: false }]) {
    useAwStatus.mockReturnValue({ ...ON, ...off });
    await render();
    expect(container.textContent).toContain('غير مفعّلة');
    expect(container.querySelector('[data-testid="queues"]')).toBeNull();
  }
});

test('renders nothing for roles other than accountant and admin', async () => {
  mockRole = 'operations_manager';
  useAwStatus.mockReturnValue(ON);
  await render();
  expect(container.innerHTML).toBe('');
  expect(useAwStatus).toHaveBeenCalledWith({ enabled: false });
});
