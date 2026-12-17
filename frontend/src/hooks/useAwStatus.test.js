import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../repositories/awV2Repository';
import useAwStatus, { resetAwStatusCache } from './useAwStatus';

jest.mock('../repositories/awV2Repository', () => ({ __esModule: true, default: { status: jest.fn() } }));
let mockRole = 'technician';
let mockId = 1;
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: mockRole ? { id: mockId, role: mockRole } : null }) }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const ALL_OFF = { awHttp: false, awWrites: false, financeHttp: false, financeWrites: false, daftraSync: false, installationHttp: false, installationCopper: false, isSystemOwner: false };
function Harness({ report }) { report(useAwStatus()); return null; }
async function mount(values) {
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Harness report={(value) => values.push(value)} />));
  return root;
}

beforeEach(() => { mockRole = 'technician'; mockId = 1; resetAwStatusCache(); });

test('two mounts share one request and expose the flags', async () => {
  repository.status.mockResolvedValue({ awHttp: true, awWrites: true, financeHttp: false, financeWrites: true, isSystemOwner: false });
  const a = []; const b = [];
  await mount(a); await mount(b);
  expect(repository.status).toHaveBeenCalledTimes(1);
  expect(a.at(-1)).toEqual({ loading: false, awHttp: true, awWrites: true, financeHttp: false, financeWrites: true, daftraSync: false, installationHttp: false, installationCopper: false, isSystemOwner: false });
  expect(b.at(-1).awHttp).toBe(true);
});

test('an error or non-boolean values leave every flag off', async () => {
  repository.status.mockRejectedValue(Object.assign(new Error('404'), { response: { status: 404 } }));
  const values = [];
  await mount(values);
  expect(values.at(-1)).toEqual({ loading: false, ...ALL_OFF });
  resetAwStatusCache();
  repository.status.mockResolvedValue({ awHttp: 'true', awWrites: 1 });
  const odd = [];
  await mount(odd);
  expect(odd.at(-1)).toEqual({ loading: false, ...ALL_OFF });
});

test('a status call that never answers falls back to all off after 5 seconds', async () => {
  jest.useFakeTimers();
  try {
    repository.status.mockReturnValue(new Promise(() => {}));
    const values = [];
    await mount(values);
    expect(values.at(-1).loading).toBe(true);
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(values.at(-1)).toEqual({ loading: false, ...ALL_OFF });
  } finally { jest.useRealTimers(); }
});

test('auth-invalidated clears the cache and a new workspace role asks again', async () => {
  repository.status.mockResolvedValue({ awHttp: true });
  const values = [];
  const root = await mount(values);
  await mount([]);
  expect(repository.status).toHaveBeenCalledTimes(1);
  await act(async () => { window.dispatchEvent(new Event('auth-invalidated')); });
  await mount([]);
  expect(repository.status).toHaveBeenCalledTimes(2);
  mockRole = 'accountant';
  await act(async () => root.render(<Harness report={(value) => values.push(value)} />));
  expect(repository.status).toHaveBeenCalledTimes(3);
});

test('logout then another admin in the same tab refetches and does not reuse isSystemOwner', async () => {
  mockRole = 'admin'; mockId = 1;
  repository.status.mockResolvedValueOnce({ awHttp: true, isSystemOwner: true }).mockResolvedValueOnce({ awHttp: true, isSystemOwner: false });
  const values = [];
  const root = await mount(values);
  expect(values.at(-1).isSystemOwner).toBe(true);
  mockRole = '';
  await act(async () => root.render(<Harness report={(value) => values.push(value)} />));
  expect(values.at(-1)).toEqual({ loading: false, ...ALL_OFF });
  mockRole = 'admin'; mockId = 2;
  await act(async () => root.render(<Harness report={(value) => values.push(value)} />));
  expect(repository.status).toHaveBeenCalledTimes(2);
  expect(values.at(-1).isSystemOwner).toBe(false);
});

test('same role, different user id asks again, and no user means no request', async () => {
  repository.status.mockResolvedValue({ awHttp: true });
  await mount([]);
  mockId = 2;
  await mount([]);
  expect(repository.status).toHaveBeenCalledTimes(2);
  resetAwStatusCache(); repository.status.mockClear(); mockRole = '';
  const values = [];
  await mount(values);
  expect(repository.status).not.toHaveBeenCalled();
  expect(values.at(-1)).toEqual({ loading: false, ...ALL_OFF });
});

test('failures and timeouts are not cached, the next mount retries', async () => {
  repository.status.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ awHttp: true });
  const first = []; const second = [];
  await mount(first);
  expect(first.at(-1).awHttp).toBe(false);
  await mount(second);
  expect(repository.status).toHaveBeenCalledTimes(2);
  expect(second.at(-1).awHttp).toBe(true);
});

test('a 404 (Worker without v2) is cached as all off: one request per session, later mounts do not ask', async () => {
  repository.status.mockRejectedValue(Object.assign(new Error('404'), { response: { status: 404 } }));
  await mount([]);
  const again = [];
  await mount(again);
  expect(repository.status).toHaveBeenCalledTimes(1);
  expect(again.at(-1)).toEqual({ loading: false, ...ALL_OFF });
});

test('enabled:false is all off with no request and leaves the session cache alone', async () => {
  repository.status.mockResolvedValue({ awHttp: true });
  const off = [];
  const root = createRoot(document.createElement('div'));
  function Disabled() { off.push(useAwStatus({ enabled: false })); return null; }
  await act(async () => root.render(<Disabled />));
  expect(repository.status).not.toHaveBeenCalled();
  expect(off.at(-1)).toEqual({ loading: false, ...ALL_OFF });
  const on = [];
  await mount(on);
  expect(repository.status).toHaveBeenCalledTimes(1);
  expect(on.at(-1).awHttp).toBe(true);
});

test('exposes the installation switch', async () => {
  repository.status.mockResolvedValue({ awHttp: true, installationHttp: true });
  const values = [];
  await mount(values);
  expect(values.at(-1).installationHttp).toBe(true);
});

test('exposes the copper switch, off unless it is exactly true', async () => {
  repository.status.mockResolvedValue({ installationHttp: true, installationCopper: true });
  const values = [];
  await mount(values);
  expect(values.at(-1).installationCopper).toBe(true);
  resetAwStatusCache();
  repository.status.mockResolvedValue({ installationCopper: 'true' });
  const odd = [];
  await mount(odd);
  expect(odd.at(-1).installationCopper).toBe(false);
});
