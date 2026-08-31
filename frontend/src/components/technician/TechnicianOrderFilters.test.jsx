import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianOrderFilters from './TechnicianOrderFilters';

global.IS_REACT_ACT_ENVIRONMENT = true;
const labels = { search: 'Search', source: 'Source', status: 'Status', city: 'City', district: 'District', technician: 'Technician', assignment: 'Assignment', queue: 'Queue', all: 'All', pendingDistribution: 'Pending', assignedTeam: 'Team', active: 'Active', followUp: 'Follow-up', completed: 'Completed', submit: 'Search' };
const setInputValue = (input, value) => Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);

test('filter changes request only after explicit submit and manager fields are gated', () => {
  const host = document.createElement('div'); const root = createRoot(host); const onChange = jest.fn(); const onSubmit = jest.fn();
  act(() => root.render(<TechnicianOrderFilters draft={{}} isManager={false} labels={labels} onChange={onChange} onSubmit={onSubmit} />));
  const input = host.querySelector('input:not([type="date"])');
  act(() => { setInputValue(input, 'zamil'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(onSubmit).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain('Technician');
  expect(host.querySelectorAll('input[type="date"]')).toHaveLength(2);
  act(() => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  act(() => root.render(<TechnicianOrderFilters draft={{}} isManager labels={labels} onChange={onChange} onSubmit={onSubmit} technicians={[]} />));
  expect(host.textContent).toContain('Technician');
  act(() => root.unmount());
});

test('uses the same explicit multi-select city filter for technicians and regional managers', () => {
  const filterOptions = { cities: [{ value: 'riyadh', label: 'Riyadh' }, { value: 'jeddah', label: 'Jeddah' }] };
  for (const isManager of [false, true]) {
    const host = document.createElement('div'); const root = createRoot(host); const onChange = jest.fn();
    act(() => root.render(<TechnicianOrderFilters draft={{ cities: '' }} filterOptions={filterOptions} isManager={isManager} labels={labels} onChange={onChange} onSubmit={() => {}} technicians={[]} />));
    const citySummary = Array.from(host.querySelectorAll('.multi-select-filter summary')).find((item) => item.getAttribute('aria-label') === 'City');
    expect(citySummary).not.toBeNull();
    const cityDetails = citySummary.closest('details');
    const riyadh = Array.from(cityDetails.querySelectorAll('label')).find((item) => item.textContent.includes('Riyadh'));
    act(() => riyadh.querySelector('input').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onChange).toHaveBeenCalledWith('cities', 'riyadh');
    act(() => root.unmount());
  }
});
