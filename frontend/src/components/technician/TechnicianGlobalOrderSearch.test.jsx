import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianGlobalOrderSearch from './TechnicianGlobalOrderSearch';

global.IS_REACT_ACT_ENVIRONMENT = true;
const labels = { title: 'Global search', eyebrow: 'Quick', hint: 'All assigned', input: 'Search', placeholder: 'SO ID', submit: 'Search', searching: 'Results', clear: 'Clear' };
const setInputValue = (input, value) => Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);

test('waits for explicit submit and supports clearing without opening an order', () => {
  const host = document.createElement('div'); const root = createRoot(host);
  const onChange = jest.fn(); const onSubmit = jest.fn(); const onClear = jest.fn();
  act(() => root.render(<TechnicianGlobalOrderSearch labels={labels} onChange={onChange} onClear={onClear} onSubmit={onSubmit} value="SO-42" />));
  const input = host.querySelector('input[type="search"]');
  act(() => { setInputValue(input, 'SO-43'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(onChange).toHaveBeenCalledWith('SO-43');
  expect(onSubmit).not.toHaveBeenCalled();
  act(() => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(host.querySelector('a')).toBeNull();
  act(() => root.unmount());
});

test('disables incomplete searches and exposes clear only for active results', () => {
  const host = document.createElement('div'); const root = createRoot(host); const onClear = jest.fn();
  act(() => root.render(<TechnicianGlobalOrderSearch labels={labels} onChange={() => {}} onClear={onClear} onSubmit={() => {}} value="S" />));
  expect(host.querySelector('button[type="submit"]').disabled).toBe(true);
  act(() => root.render(<TechnicianGlobalOrderSearch labels={labels} onChange={() => {}} onClear={onClear} onSubmit={() => {}} searching value="SO-42" />));
  const clear = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Clear'));
  act(() => clear.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(onClear).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});
