import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianTaskScopePicker from './TechnicianTaskScopePicker';

const labels = { taskRange: 'Task range', today: 'Today', tomorrow: 'Tomorrow', week: '7 days', customDate: 'Choose date' };

test('keeps daily and weekly choices in one range control and reveals the custom date', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const onScopeChange = jest.fn();
  const renderPicker = (scope) => act(() => root.render(
    <TechnicianTaskScopePicker customDate="2026-08-10" labels={labels} onCustomDateChange={jest.fn()} onScopeChange={onScopeChange} scope={scope} />
  ));

  renderPicker('today');
  expect(Array.from(host.querySelectorAll('button')).map((button) => button.textContent)).toEqual(['Today', 'Tomorrow', '7 days', 'Choose date']);
  expect(host.querySelector('input[type="date"]')).toBeNull();
  act(() => host.querySelectorAll('button')[2].dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(onScopeChange).toHaveBeenCalledWith('week');

  renderPicker('custom');
  expect(host.querySelector('input[type="date"]').value).toBe('2026-08-10');
  act(() => root.unmount());
});
