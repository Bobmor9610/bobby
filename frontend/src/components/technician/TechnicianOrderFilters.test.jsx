import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianOrderFilters from './TechnicianOrderFilters';

global.IS_REACT_ACT_ENVIRONMENT = true;
const labels = { search: 'Search', source: 'Source', status: 'Status', city: 'City', district: 'District', technician: 'Technician', assignment: 'Assignment', queue: 'Queue', all: 'All', pendingDistribution: 'Pending', assignedTeam: 'Team', active: 'Active', followUp: 'Follow-up', completed: 'Completed', submit: 'Search' };

test('typing changes draft but requests only after explicit submit and manager fields are gated', () => {
  const host = document.createElement('div'); const root = createRoot(host); const onChange = jest.fn(); const onSubmit = jest.fn();
  act(() => root.render(<TechnicianOrderFilters draft={{}} isManager={false} labels={labels} onChange={onChange} onSubmit={onSubmit} />));
  const input = host.querySelector('input[type="search"]');
  act(() => { input.value = '0501234567'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(onSubmit).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain('Technician');
  act(() => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  act(() => root.render(<TechnicianOrderFilters draft={{}} isManager labels={labels} onChange={onChange} onSubmit={onSubmit} technicians={[]} />));
  expect(host.textContent).toContain('Technician');
  act(() => root.unmount());
});
