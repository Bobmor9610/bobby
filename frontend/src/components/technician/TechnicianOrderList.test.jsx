import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../../repositories/coreRepository';
import TechnicianOrderList from './TechnicianOrderList';

jest.mock('../../repositories/coreRepository', () => ({ __esModule: true, default: { orders: { update: jest.fn() } } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const labels = { pendingDistribution: 'Pending', assignment: 'Assignment', staleAssignment: 'Stale' };

test('opens only on row activation and a 409 refreshes exactly once', async () => {
  const host = document.createElement('div'); const root = createRoot(host); const onOpenOrder = jest.fn(); const onConflictRefresh = jest.fn().mockResolvedValue(null);
  coreRepository.orders.update.mockRejectedValue({ response: { status: 409 } });
  act(() => root.render(<TechnicianOrderList isManager labels={labels} lang="en" onConflictRefresh={onConflictRefresh} onOpenOrder={onOpenOrder} onReplaceOrder={() => {}} orders={[{ id: 'ORD-7', requestNumber: 'SO-7', status: 'scheduled' }]} teamTechnicians={[{ id: 8, name: 'Tech' }]} />));
  expect(onOpenOrder).not.toHaveBeenCalled();
  await act(async () => { const select = host.querySelector('select'); select.value = '8'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(onConflictRefresh).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role="alert"]').textContent).toBe('Stale');
  act(() => host.querySelector('button').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(onOpenOrder).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});

test('renders a retryable inline error for non-conflict assignment failures', async () => {
  const host = document.createElement('div'); const root = createRoot(host); const retry = jest.fn().mockResolvedValue(null);
  coreRepository.orders.update.mockRejectedValue({ response: { status: 503 }, message: 'offline' });
  act(() => root.render(<TechnicianOrderList isManager labels={{ ...labels, assignmentError: 'Assignment failed', retry: 'Retry' }} lang="en" onConflictRefresh={retry} onOpenOrder={() => {}} onReplaceOrder={() => {}} orders={[{ id: 'ORD-8', requestNumber: 'SO-8', status: 'scheduled' }]} teamTechnicians={[{ id: 9, name: 'Tech' }]} />));
  await act(async () => { const select = host.querySelector('select'); select.value = '9'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(host.querySelector('[role="alert"]').textContent).toContain('Assignment failed');
  await act(async () => host.querySelector('[role="alert"] button').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(retry).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});

test('shows the device total and type breakdown in the manager order list', () => {
  const host = document.createElement('div'); const root = createRoot(host);
  act(() => root.render(<TechnicianOrderList
    isManager
    labels={{ ...labels, devices: 'Devices' }}
    lang="en"
    onConflictRefresh={() => {}}
    onOpenOrder={() => {}}
    onReplaceOrder={() => {}}
    orders={[{
      id: 'ORD-9',
      requestNumber: 'SO-9',
      status: 'scheduled',
      acDetails: [
        { type: 'split', quantity: 2 },
        { type: 'window', quantity: 1 },
      ],
    }]}
  />));

  expect(host.querySelector('.technician-order-devices').textContent).toBe('Devices: 3 · Split × 2 • Window × 1');
  act(() => root.unmount());
});

test('uses SO ID instead of WO ID as the primary visible order identity', () => {
  const host = document.createElement('div'); const root = createRoot(host);
  act(() => root.render(<TechnicianOrderList
    isManager={false}
    labels={labels}
    lang="en"
    onConflictRefresh={() => {}}
    onOpenOrder={() => {}}
    onReplaceOrder={() => {}}
    orders={[{ id: 'ORD-10', soId: '659100', woId: '771200', requestNumber: 'REQ-10', status: 'scheduled' }]}
  />));
  const primary = host.querySelector('.technician-order-open strong');
  expect(primary.textContent).toBe('SO ID: 659100');
  expect(primary.textContent).not.toContain('771200');
  act(() => root.unmount());
});
