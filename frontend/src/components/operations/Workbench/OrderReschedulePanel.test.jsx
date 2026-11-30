import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OrderReschedulePanel, { isZamilOwnedSchedule } from './OrderReschedulePanel';
import coreRepository from '../../../repositories/coreRepository';
import { canUserRescheduleOrders } from '../../../utils/workspaceAccess';

jest.mock('../../../repositories/coreRepository', () => ({ __esModule: true, default: { orders: { update: jest.fn() } } }));

global.IS_REACT_ACT_ENVIRONMENT = true;
let host; let root;
const setValue = (element, value) => act(() => {
  const proto = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
});
const click = (text) => act(async () => {
  Array.from(host.querySelectorAll('button')).find((button) => button.textContent === text).click();
});
const render = (order) => act(() => root.render(<OrderReschedulePanel lang="en" order={order} />));

beforeEach(() => {
  jest.clearAllMocks();
  coreRepository.orders.update.mockImplementation(async (id, body) => ({ order: { id, status: body.status || 'scheduled', scheduledDate: body.scheduledDate, scheduledTime: body.scheduledTime, coordinationNote: body.coordinationNote } }));
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

// Owner decision 2026-11-12.
test('operations, admin and customer service may reschedule; technicians and customers may not', () => {
  for (const role of ['operations_manager', 'admin', 'customer_service']) expect(canUserRescheduleOrders({ role })).toBe(true);
  for (const role of ['technician', 'customer', 'excel_uploader', 'accountant', '']) expect(canUserRescheduleOrders({ role })).toBe(false);
});

test('reschedules a manual pending order and schedules it', async () => {
  render({ id: 7, status: 'pending', closurePolicy: 'internal_direct', scheduledDate: '', scheduledTime: '', coordinationNote: '' });
  await click('Change appointment');
  setValue(host.querySelector('[name="scheduledDate"]'), '2026-11-20');
  setValue(host.querySelector('[name="scheduledTime"]'), '10:30');
  setValue(host.querySelector('[name="coordinationNote"]'), 'Customer confirmed by phone');
  await click('Save appointment');
  expect(coreRepository.orders.update).toHaveBeenCalledWith(7, {
    scheduledDate: '2026-11-20', scheduledTime: '10:30', coordinationNote: 'Customer confirmed by phone', status: 'scheduled', customerAction: 'none',
  }, expect.objectContaining({ eventOriginToken: expect.any(String) }));
});

test('locks the date of a Zamil order and sends only time and note changes with the unchanged date', async () => {
  const order = { id: 9, status: 'scheduled', closurePolicy: 'provider_otp', scheduledDate: '2026-11-12', scheduledTime: '09:00', coordinationNote: '' };
  expect(isZamilOwnedSchedule(order)).toBe(true);
  render(order);
  expect(host.querySelector('[data-zamil-schedule-owned]').textContent).toContain('set in Zamil');
  await click('Change appointment');
  expect(host.querySelector('[name="scheduledDate"]').disabled).toBe(true);
  setValue(host.querySelector('[name="scheduledTime"]'), '14:00');
  await click('Save appointment');
  expect(coreRepository.orders.update).toHaveBeenCalledWith(9, {
    scheduledDate: '2026-11-12', scheduledTime: '14:00', coordinationNote: '', customerAction: 'none',
  }, expect.any(Object));
});

test('project orders are not treated as Zamil-owned', () => {
  expect(isZamilOwnedSchedule({ closurePolicy: 'provider_otp', projectId: 5 })).toBe(false);
  expect(isZamilOwnedSchedule({ closurePolicy: 'internal_direct' })).toBe(false);
});

test('does not render for closed orders', () => {
  for (const status of ['completed', 'canceled']) {
    render({ id: 3, status, closurePolicy: 'internal_direct', scheduledDate: '2026-11-12' });
    expect(host.querySelector('[data-order-reschedule]')).toBeNull();
  }
});

test('does not call the server when nothing changed', async () => {
  render({ id: 4, status: 'scheduled', closurePolicy: 'internal_direct', scheduledDate: '2026-11-12', scheduledTime: '09:00', coordinationNote: 'x' });
  await click('Change appointment');
  await click('Save appointment');
  expect(coreRepository.orders.update).not.toHaveBeenCalled();
  expect(host.textContent).toContain('did not change');
});

test('shows the server refusal message', async () => {
  coreRepository.orders.update.mockRejectedValue({ response: { status: 409, data: { code: 'ZAMIL_DATE_SOURCE_OWNED', message: 'This is a Zamil order: its appointment date is set in Zamil and synchronized to RentIT' } } });
  render({ id: 5, status: 'scheduled', closurePolicy: 'internal_direct', scheduledDate: '2026-11-12', scheduledTime: '' });
  await click('Change appointment');
  setValue(host.querySelector('[name="scheduledDate"]'), '2026-11-21');
  await click('Save appointment');
  expect(host.querySelector('[role="alert"]').textContent).toContain('set in Zamil');
});

test('sends the reason for change as rescheduleReason when the appointment changes', async () => {
  render({ id: 11, status: 'scheduled', closurePolicy: 'internal_direct', scheduledDate: '2026-11-12', scheduledTime: '09:00', coordinationNote: '' });
  await click('Change appointment');
  expect(host.querySelector('[name="rescheduleReason"]').maxLength).toBe(500);
  setValue(host.querySelector('[name="scheduledDate"]'), '2026-11-22');
  setValue(host.querySelector('[name="rescheduleReason"]'), '  Customer travelling  ');
  await click('Save appointment');
  expect(coreRepository.orders.update).toHaveBeenCalledWith(11, expect.objectContaining({ scheduledDate: '2026-11-22', rescheduleReason: 'Customer travelling', customerAction: 'none' }), expect.any(Object));
});

test('keeps the payload unchanged when no reason is typed or only the note changes', async () => {
  render({ id: 12, status: 'scheduled', closurePolicy: 'internal_direct', scheduledDate: '2026-11-12', scheduledTime: '09:00', coordinationNote: '' });
  await click('Change appointment');
  setValue(host.querySelector('[name="scheduledTime"]'), '11:00');
  await click('Save appointment');
  expect(coreRepository.orders.update.mock.calls[0][1]).not.toHaveProperty('rescheduleReason');
  coreRepository.orders.update.mockClear();
  render({ id: 13, status: 'scheduled', closurePolicy: 'internal_direct', scheduledDate: '2026-11-12', scheduledTime: '09:00', coordinationNote: '' });
  await click('Change appointment');
  setValue(host.querySelector('[name="coordinationNote"]'), 'call first');
  setValue(host.querySelector('[name="rescheduleReason"]'), 'ignored without a date or time change');
  await click('Save appointment');
  expect(coreRepository.orders.update.mock.calls[0][1]).not.toHaveProperty('rescheduleReason');
});

test('a Zamil order time change can carry a reason but never requires one', async () => {
  const order = { id: 14, status: 'scheduled', closurePolicy: 'provider_otp', scheduledDate: '2026-11-12', scheduledTime: '09:00', coordinationNote: '' };
  render(order);
  await click('Change appointment');
  setValue(host.querySelector('[name="scheduledTime"]'), '15:00');
  setValue(host.querySelector('[name="rescheduleReason"]'), 'Customer at work');
  await click('Save appointment');
  expect(coreRepository.orders.update).toHaveBeenCalledWith(14, expect.objectContaining({ scheduledDate: '2026-11-12', scheduledTime: '15:00', rescheduleReason: 'Customer at work' }), expect.any(Object));
});
