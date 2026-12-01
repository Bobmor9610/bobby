import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import ActionItemsList from './ActionItemsList';

test('lists open actions and closes one', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const onClose = jest.fn().mockResolvedValue({});
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<div className="reports-ui"><ActionItemsList lang="en" onClose={onClose}
    items={[{ id: 1, status: 'open', correctiveAction: 'Call customer', responsiblePerson: 'Ali', followUpDate: '2026-11-29' }, { id: 2, status: 'done', correctiveAction: 'Done one' }]} /></div>));
  expect(host.textContent).toContain('Call customer');
  expect(host.querySelectorAll('button.r-button')).toHaveLength(1);
  await act(async () => host.querySelector('button.r-button').click());
  expect(onClose).not.toHaveBeenCalled();
  expect(host.querySelector('textarea')).not.toBeNull();
  await act(async () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Confirm').click());
  expect(onClose).toHaveBeenCalledWith(1, '');
  act(() => root.unmount());
});

test('shows an empty message when there are no actions', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<ActionItemsList lang="en" items={[]} />));
  expect(host.textContent).toContain('No open actions.');
  act(() => root.unmount());
});

function setValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

test('closing note field is optional, limited to 500 and sent trimmed', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const onClose = jest.fn().mockResolvedValue({});
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<ActionItemsList lang="ar" onClose={onClose} items={[{ id: 3, status: 'open', correctiveAction: 'x' }]} />));
  await act(async () => host.querySelector('button.r-button').click());
  const field = host.querySelector('textarea');
  expect(field.maxLength).toBe(500);
  expect(host.querySelector(`label[for="${field.id}"]`).textContent).toContain('ملاحظة الإغلاق');
  act(() => setValue(field, '  تم الاتصال بالعميل  '));
  await act(async () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'تأكيد الإغلاق').click());
  expect(onClose).toHaveBeenCalledWith(3, 'تم الاتصال بالعميل');
  act(() => root.unmount());
});

test('cancel closes the note field without calling onClose', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const onClose = jest.fn();
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<ActionItemsList lang="en" onClose={onClose} items={[{ id: 3, status: 'open', correctiveAction: 'x' }]} />));
  await act(async () => host.querySelector('button.r-button').click());
  await act(async () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Cancel').click());
  expect(host.querySelector('textarea')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  act(() => root.unmount());
});

test('done items show the saved closing note; absent-manager list uses the same flow', async () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const onClose = jest.fn().mockResolvedValue({});
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<ActionItemsList lang="en" showManager onClose={onClose} items={[
    { id: 1, status: 'done', managerKey: '9', correctiveAction: 'a', closingNote: 'Customer confirmed' },
    { id: 2, status: 'open', managerKey: '9', correctiveAction: 'b' },
  ]} />));
  expect(host.textContent).toContain('Closing note: Customer confirmed');
  await act(async () => host.querySelector('button.r-button').click());
  expect(host.querySelector('textarea')).not.toBeNull();
  act(() => root.unmount());
});
