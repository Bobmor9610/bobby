import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianTaskScopePicker from './TechnicianTaskScopePicker';

const labels = {
  taskRange: 'Task range',
  today: 'Today',
  tomorrow: 'Tomorrow',
  week: '7 days',
  customDate: 'Choose date',
};

describe('TechnicianTaskScopePicker', () => {
  let container;
  let root;

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });

  it('offers quick task ranges and exposes the date input only for a custom date', () => {
    const onScopeChange = jest.fn();
    const onCustomDateChange = jest.fn();
    const renderPicker = (scope) => act(() => root.render(
      <TechnicianTaskScopePicker
        customDate="2026-08-19"
        labels={labels}
        onCustomDateChange={onCustomDateChange}
        onScopeChange={onScopeChange}
        scope={scope}
      />
    ));

    renderPicker('today');
    expect(Array.from(container.querySelectorAll('button')).map((button) => button.textContent.trim())).toEqual([
      'Today',
      'Tomorrow',
      '7 days',
      'Choose date',
    ]);
    expect(container.querySelector('input[type="date"]')).toBeNull();

    act(() => container.querySelectorAll('button')[2].click());
    expect(onScopeChange).toHaveBeenCalledWith('week');

    renderPicker('custom');
    const dateInput = container.querySelector('input[type="date"]');
    expect(dateInput.value).toBe('2026-08-19');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(dateInput, '2026-08-21');
      dateInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onCustomDateChange).toHaveBeenCalledWith('2026-08-21');
  });
});
