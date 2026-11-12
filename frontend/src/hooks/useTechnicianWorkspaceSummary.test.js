import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import useTechnicianWorkspaceSummary from './useTechnicianWorkspaceSummary';

jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { technicians: { getWorkspaceSummary: jest.fn() } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;
function Harness({ report }) { report(useTechnicianWorkspaceSummary('2026-10-22')); return null; }

test('refreshes authoritative counts with notifications and focus, and cleans up listeners', async () => {
  jest.useFakeTimers();
  const host = document.createElement('div'); const root = createRoot(host); const values = [];
  coreRepository.technicians.getWorkspaceSummary.mockResolvedValueOnce({ activeOrders: 1 }).mockResolvedValue({ activeOrders: 2 });
  try {
    await act(async () => root.render(<Harness report={(value) => values.push(value)} />));
    expect(values.at(-1).data.activeOrders).toBe(1);
    await act(async () => {
      window.dispatchEvent(new Event('operations-updated'));
      window.dispatchEvent(new Event('operations-updated'));
      jest.advanceTimersByTime(500);
    });
    expect(coreRepository.technicians.getWorkspaceSummary).toHaveBeenCalledTimes(2);
    expect(values.at(-1).data.activeOrders).toBe(2);
    await act(async () => { window.dispatchEvent(new Event('focus')); jest.advanceTimersByTime(500); });
    expect(coreRepository.technicians.getWorkspaceSummary).toHaveBeenCalledTimes(3);
    act(() => root.unmount());
    await act(async () => { window.dispatchEvent(new Event('operations-updated')); jest.advanceTimersByTime(500); });
    expect(coreRepository.technicians.getWorkspaceSummary).toHaveBeenCalledTimes(3);
  } finally { jest.useRealTimers(); }
});
