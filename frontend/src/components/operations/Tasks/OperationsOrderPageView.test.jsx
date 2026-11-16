import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OperationsOrderPageView from './OperationsOrderPageView';

jest.mock('../../OrderWhatsAppChatPanel', () => () => null);
jest.mock('../../../repositories/coreRepository', () => ({
  __esModule: true,
  default: { chats: { getInternal: jest.fn(async () => ({ messages: [] })) } },
}));

window.IS_REACT_ACT_ENVIRONMENT = true;

const labels = { failed: 'Failed', loading: 'Loading', notFound: 'Not found' };

test('shows an initial snapshot then reconciles it with a fresh order read', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const loadOrder = jest.fn().mockResolvedValue({ id: 7, customerName: 'Fresh customer', status: 'scheduled' });
  await act(async () => root.render(
    <OperationsOrderPageView initialOrder={{ id: 7, customerName: 'Snapshot customer', status: 'pending' }} labels={labels} lang="en" loadOrder={loadOrder} orderId="7" />
  ));
  expect(loadOrder).toHaveBeenCalledWith('7', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(host.textContent).toContain('Fresh customer');
  act(() => root.unmount());
  host.remove();
});

test('renders an explicit not-found state for a 404', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const error = Object.assign(new Error('missing'), { response: { status: 404 } });
  await act(async () => root.render(
    <OperationsOrderPageView labels={labels} lang="en" loadOrder={jest.fn().mockRejectedValue(error)} orderId="9" />
  ));
  expect(host.textContent).toContain('Not found');
  act(() => root.unmount());
  host.remove();
});
