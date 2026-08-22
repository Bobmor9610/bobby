import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianTaskScopePicker from './TechnicianTaskScopePicker';

global.IS_REACT_ACT_ENVIRONMENT = true;

test('scope buttons submit only through the explicit scope callback', () => {
  const host = document.createElement('div'); const root = createRoot(host); const onScopeChange = jest.fn();
  act(() => root.render(<TechnicianTaskScopePicker customDate="" labels={{ taskRange: 'Range', today: 'Today', tomorrow: 'Tomorrow', week: 'Week', customDate: 'Custom' }} onCustomDateChange={() => {}} onScopeChange={onScopeChange} scope="today" />));
  act(() => host.querySelectorAll('button')[2].dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(onScopeChange).toHaveBeenCalledWith('week');
  act(() => root.unmount());
});
