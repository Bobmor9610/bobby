import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianOrderFilters from './TechnicianOrderFilters';
import TechnicianOrderList from './TechnicianOrderList';

global.IS_REACT_ACT_ENVIRONMENT = true;
const labels = { search: 'Search', source: 'Source', status: 'Status', city: 'City', district: 'District', technician: 'Technician', assignment: 'Assignment', queue: 'Queue', all: 'All', pendingDistribution: 'Pending', assignedTeam: 'Team', active: 'Active', followUp: 'Follow-up', completed: 'Completed', submit: 'Search' };
const setInputValue = (input, value) => Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);

test('typing changes draft but requests only after explicit submit and manager fields are gated', () => {
  const host = document.createElement('div'); const root = createRoot(host); const onChange = jest.fn(); const onSubmit = jest.fn();
  act(() => root.render(<TechnicianOrderFilters draft={{}} isManager={false} labels={labels} onChange={onChange} onSubmit={onSubmit} />));
  const input = host.querySelector('input[type="search"]');
  act(() => { setInputValue(input, '0501234567'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(onSubmit).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain('Technician');
  expect(host.querySelectorAll('input[type="date"]')).toHaveLength(2);
  act(() => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  act(() => root.render(<TechnicianOrderFilters draft={{}} isManager labels={labels} onChange={onChange} onSubmit={onSubmit} technicians={[]} />));
  expect(host.textContent).toContain('Technician');
  act(() => root.unmount());
});

test('submitting a complete search never opens or selects the single returned row', () => {
  const onOpenOrder = jest.fn();
  function Harness() {
    const [draft, setDraft] = useState({ search: '' });
    const [submitted, setSubmitted] = useState({ search: '' });
    return <><TechnicianOrderFilters draft={draft} isManager={false} labels={labels} onChange={(key, value) => setDraft((current) => ({ ...current, [key]: value }))} onSubmit={() => setSubmitted(draft)} />
      <output>{submitted.search}</output>
      <TechnicianOrderList isManager={false} labels={{ pendingDistribution: 'Pending' }} lang="en" onConflictRefresh={() => {}} onOpenOrder={onOpenOrder} onReplaceOrder={() => {}} orders={[{ id: 'ORD-1', requestNumber: 'SO-1', status: 'scheduled' }]} /></>;
  }
  const host = document.createElement('div'); const root = createRoot(host);
  act(() => root.render(<Harness />));
  const search = host.querySelector('input[type="search"]');
  act(() => { setInputValue(search, '0501234567'); search.dispatchEvent(new Event('input', { bubbles: true })); });
  act(() => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(host.querySelector('output').textContent).toBe('0501234567');
  expect(onOpenOrder).not.toHaveBeenCalled();
  act(() => host.querySelector('.technician-order-open').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(onOpenOrder).toHaveBeenCalledTimes(1); act(() => root.unmount());
});

test('keeps manager search submission independent from applying list filters', () => {
  const host = document.createElement('div'); const root = createRoot(host);
  const onSearch = jest.fn(); const onSubmit = jest.fn();
  act(() => root.render(<TechnicianOrderFilters draft={{ search: 'SO-42' }} isManager labels={labels} onChange={() => {}} onSearch={onSearch} onSubmit={onSubmit} technicians={[]} />));

  act(() => host.querySelector('.technician-order-search-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onSearch).toHaveBeenCalledTimes(1);
  expect(onSubmit).not.toHaveBeenCalled();

  act(() => host.querySelector('.technician-order-filters').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSearch).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});
