import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import useTechnicianOrderList from './useTechnicianOrderList';

jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { technicians: { listOrders: jest.fn() } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

function Harness({ enabled, query, report }) { const value = useTechnicianOrderList(query, { enabled }); report(value); return null; }

test('keys only submitted filters, passes abort signal, preserves rows on retry error, and never polls', async () => {
  jest.useFakeTimers();
  coreRepository.technicians.listOrders.mockResolvedValueOnce({ orders: [{ id: 1 }], pagination: { page: 1, pageSize: 50, hasMore: false } }).mockRejectedValueOnce(new Error('offline'));
  const values = []; const host = document.createElement('div'); const root = createRoot(host);
  await act(async () => root.render(<Harness enabled query={{ page: 1, search: 'SO-1' }} report={(value) => values.push(value)} />));
  expect(coreRepository.technicians.listOrders).toHaveBeenCalledTimes(1);
  expect(coreRepository.technicians.listOrders.mock.calls[0][0]).toEqual(expect.objectContaining({ pageSize: 50, search: 'SO-1' }));
  expect(coreRepository.technicians.listOrders.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  await act(async () => values.at(-1).retry());
  expect(values.at(-1).orders).toEqual([{ id: 1 }]);
  expect(values.at(-1).error).toBeTruthy();
  act(() => jest.advanceTimersByTime(60000));
  expect(coreRepository.technicians.listOrders).toHaveBeenCalledTimes(2);
  act(() => root.unmount()); jest.useRealTimers();
});

test('disabled routes make no order request', () => {
  const host = document.createElement('div'); const root = createRoot(host); coreRepository.technicians.listOrders.mockClear();
  act(() => root.render(<Harness enabled={false} query={{ page: 1 }} report={() => {}} />));
  expect(coreRepository.technicians.listOrders).not.toHaveBeenCalled(); act(() => root.unmount());
});

test('a newly assigned task appears after an operations notification without searching', async () => {
  jest.useFakeTimers();
  coreRepository.technicians.listOrders.mockReset().mockResolvedValueOnce({ orders: [{ id: 1 }], pagination: { page: 1, hasMore: false } })
    .mockResolvedValue({ orders: [{ id: 2 }, { id: 1 }], pagination: { page: 1, hasMore: false } });
  const values = []; const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<Harness enabled query={{ page: 1, workQueue: 'active' }} report={(value) => values.push(value)} />));
    await act(async () => {
      window.dispatchEvent(new Event('operations-updated'));
      jest.advanceTimersByTime(500);
    });
    expect(values.at(-1).orders.map((order) => order.id)).toEqual([2, 1]);
    expect(coreRepository.technicians.listOrders.mock.calls.at(-1)[0].search).toBeUndefined();
  } finally { act(() => root.unmount()); jest.useRealTimers(); }
});

test('a changed date scope never exposes the previous scope while loading or after failure', async () => {
  let rejectTomorrow;
  coreRepository.technicians.listOrders.mockReset()
    .mockResolvedValueOnce({ orders: [{ id: 1 }], pagination: { page: 1, hasMore: false } })
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectTomorrow = reject; }));
  const values = []; const host = document.createElement('div'); const root = createRoot(host);
  const report = (value) => values.push(value);
  try {
    await act(async () => root.render(<Harness enabled query={{ scope: 'today', operationalDate: '2026-11-04' }} report={report} />));
    expect(values.at(-1).orders).toEqual([{ id: 1 }]);
    const transitionStart = values.length;
    await act(async () => root.render(<Harness enabled query={{ scope: 'tomorrow', operationalDate: '2026-11-04' }} report={report} />));
    expect(values.slice(transitionStart).every((value) => value.orders.length === 0)).toBe(true);
    expect(values.at(-1).loading).toBe(true);
    await act(async () => rejectTomorrow(new Error('tomorrow unavailable')));
    expect(values.at(-1).orders).toEqual([]);
    expect(values.at(-1).error).toBeTruthy();
  } finally { act(() => root.unmount()); }
});

test('a late response from the previous scope cannot replace the current scope', async () => {
  let resolveToday;
  coreRepository.technicians.listOrders.mockReset()
    .mockImplementationOnce(() => new Promise((resolve) => { resolveToday = resolve; }))
    .mockResolvedValueOnce({ orders: [{ id: 2 }], pagination: { page: 1, hasMore: false } });
  const values = []; const host = document.createElement('div'); const root = createRoot(host);
  const report = (value) => values.push(value);
  try {
    await act(async () => root.render(<Harness enabled query={{ scope: 'today', operationalDate: '2026-11-04' }} report={report} />));
    await act(async () => root.render(<Harness enabled query={{ scope: 'tomorrow', operationalDate: '2026-11-04' }} report={report} />));
    expect(values.at(-1).orders).toEqual([{ id: 2 }]);
    await act(async () => resolveToday({ orders: [{ id: 1 }] }));
    expect(values.at(-1).orders).toEqual([{ id: 2 }]);
    expect(coreRepository.technicians.listOrders.mock.calls[0][1].signal.aborted).toBe(true);
  } finally { act(() => root.unmount()); }
});
