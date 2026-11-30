import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AddReasonAction, { buildReasonPayload, UNREACHABLE_REASON_TOKEN } from './AddReasonAction';
import coreRepository from '../../repositories/coreRepository';

jest.mock('../../repositories/coreRepository', () => ({ __esModule: true, default: { orders: { update: jest.fn() } } }));

global.IS_REACT_ACT_ENVIRONMENT = true;
let host; let root;
const setValue = (element, value) => act(() => {
  const proto = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : element.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
  element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
const clickButton = (text) => act(async () => {
  Array.from(host.querySelectorAll('button')).find((button) => button.textContent === text).click();
});
const submit = () => act(async () => {
  host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
});
const order = { id: 41, requestNumber: 'REQ-41' };
const render = (props = {}) => act(() => root.render(<AddReasonAction order={order} lang="en" {...props} />));

beforeEach(() => {
  jest.clearAllMocks();
  coreRepository.orders.update.mockResolvedValue({ order: { id: 41 } });
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

test('payload mapping uses only fields the order update route accepts', () => {
  expect(buildReasonPayload('unreachable')).toEqual({ delayReason: UNREACHABLE_REASON_TOKEN });
  expect(UNREACHABLE_REASON_TOKEN).toBe('[unreachable]');
  expect(buildReasonPayload('defer', '', '  call later ')).toEqual({ customerAction: 'defer_requested', delayNote: 'call later' });
  expect(buildReasonPayload('operational', '  Parts late  ', '')).toEqual({ delayReason: 'Parts late' });
});

test('requires a choice and operational text before saving', async () => {
  render();
  await clickButton('Add reason');
  await submit();
  expect(host.querySelector('[role="alert"]').textContent).toBe('Choose a reason.');
  setValue(host.querySelector('select'), 'operational');
  await submit();
  expect(host.querySelector('[role="alert"]').textContent).toBe('Write the operational reason.');
  expect(host.querySelector('textarea[name="reasonText"]').maxLength).toBe(500);
  expect(coreRepository.orders.update).not.toHaveBeenCalled();
});

test('saves a deferral through orders.update and confirms', async () => {
  const onSaved = jest.fn();
  render({ onSaved });
  await clickButton('Add reason');
  setValue(host.querySelector('select'), 'defer');
  setValue(host.querySelector('textarea[name="reasonNote"]'), 'Back on Sunday');
  await submit();
  expect(coreRepository.orders.update).toHaveBeenCalledWith(41, { customerAction: 'defer_requested', delayNote: 'Back on Sunday' });
  expect(host.querySelector('[role="status"]').textContent).toBe('Reason saved.');
  expect(host.querySelector('form')).toBeNull();
  expect(onSaved).toHaveBeenCalled();
});

test('saves an operational reason', async () => {
  render();
  await clickButton('Add reason');
  setValue(host.querySelector('select'), 'operational');
  setValue(host.querySelector('textarea[name="reasonText"]'), 'No crane available');
  await submit();
  expect(coreRepository.orders.update).toHaveBeenCalledWith(41, { delayReason: 'No crane available' });
});

test('refuses operational text equal to the reserved unreachable token', async () => {
  render();
  await clickButton('Add reason');
  setValue(host.querySelector('select'), 'operational');
  setValue(host.querySelector('textarea[name="reasonText"]'), '[unreachable]');
  await submit();
  expect(host.querySelector('[role="alert"]').textContent).toBe('Write the operational reason.');
  expect(coreRepository.orders.update).not.toHaveBeenCalled();
});

test('shows the server error and keeps the typed text', async () => {
  coreRepository.orders.update.mockRejectedValue({ response: { data: { message: 'Scheduled date is required' } } });
  render();
  await clickButton('Add reason');
  setValue(host.querySelector('select'), 'operational');
  setValue(host.querySelector('textarea[name="reasonText"]'), 'No crane available');
  setValue(host.querySelector('textarea[name="reasonNote"]'), 'extra');
  await submit();
  expect(host.querySelector('[role="alert"]').textContent).toBe('Scheduled date is required');
  expect(host.querySelector('textarea[name="reasonText"]').value).toBe('No crane available');
  expect(host.querySelector('textarea[name="reasonNote"]').value).toBe('extra');
  expect(host.querySelector('button[type="submit"]').disabled).toBe(false);
});
