import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianClosureCenter, { groupClosureCenterOrders } from './TechnicianClosureCenter';

global.IS_REACT_ACT_ENVIRONMENT = true;

const orders = [
  { id: 1, status: 'in_transit', zamilClosureStatus: 'requested', customerName: 'A' },
  { id: 2, status: 'scheduled', zamilClosureStatus: 'idle', customerName: 'B' },
  { id: 3, status: 'scheduled', closurePolicy: 'internal_direct', customerName: 'C' },
  { id: 4, status: 'completed', zamilClosureStatus: 'closed', customerName: 'D' },
  { id: 5, status: 'completed', zamilClosureStatus: 'requested', customerName: 'E' },
];

test('puts every pending OTP first, including orders wrongly marked completed', () => {
  const groups = groupClosureCenterOrders(orders);
  expect(groups.pending.map((order) => order.id)).toEqual([1, 5]);
  expect(groups.ready.map((order) => order.id)).toEqual([2, 3]);
  expect(groups.closed.map((order) => order.id)).toEqual([4]);
});

test('opens the closure dialog for the chosen order', () => {
  const host = document.createElement('div'); const root = createRoot(host); const onOpenClosure = jest.fn();
  act(() => root.render(<TechnicianClosureCenter lang="en" onOpenClosure={onOpenClosure} onOpenOrder={jest.fn()} orders={orders} />));
  const buttons = Array.from(host.querySelectorAll('button'));
  const enterOtp = buttons.find((button) => button.textContent.includes('Enter OTP'));
  act(() => enterOtp.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(onOpenClosure).toHaveBeenCalledWith(orders[0], enterOtp);
  expect(buttons.some((button) => button.textContent.includes('Close directly'))).toBe(true);
  act(() => root.unmount());
});

test('shows an empty state when nothing needs closing', () => {
  const host = document.createElement('div'); const root = createRoot(host);
  act(() => root.render(<TechnicianClosureCenter lang="ar" onOpenClosure={jest.fn()} onOpenOrder={jest.fn()} orders={[]} />));
  expect(host.textContent).toContain('لا توجد طلبات تحتاج إغلاقاً الآن.');
  act(() => root.unmount());
});
