import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../repositories/awV2Repository';
import useAwStatus, { resetAwStatusCache } from './useAwStatus';

jest.mock('../repositories/awV2Repository', () => ({ __esModule: true, default: { status: jest.fn() } }));
let mockRole = 'technician';
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: mockRole } }) }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const ALL_OFF = { awHttp: false, awWrites: false, financeHttp: false, financeWrites: false, isSystemOwner: false };
function Harness({ report }) { report(useAwStatus()); return null; }
async function mount(values) {
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Harness report={(value) => values.push(value)} />));
  return root;
}

beforeEach(() => { mockRole = 'technician'; resetAwStatusCache(); });

test('two mounts share one request and expose the flags', async () => {
  repository.status.mockResolvedValue({ awHttp: true, awWrites: true, financeHttp: false, financeWrites: true, isSystemOwner: false });
  const a = []; const b = [];
  await mount(a); await mount(b);
  expect(repository.status).toHaveBeenCalledTimes(1);
  expect(a.at(-1)).toEqual({ loading: false, awHttp: true, awWrites: true, financeHttp: false, financeWrites: true, isSystemOwner: false });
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
