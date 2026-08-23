import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OperationsTaskFilters from './OperationsTaskFilters';

window.IS_REACT_ACT_ENVIRONMENT = true;

const labels = {
  all: 'All', city: 'City', customer: 'Customer', date: 'Date', dateFrom: 'From date', dateTo: 'To date', filters: 'Task filters',
  scheduledDate: 'Scheduled date', search: 'Search orders', searchButton: 'Search',
  searchPlaceholder: 'SO or phone', slaRisk: 'SLA risk', sort: 'Sort', status: 'Status',
  technician: 'Technician', unassigned: 'Unassigned', updatedAt: 'Updated', statuses: {},
};

test('submits the trimmed search explicitly without applying draft changes', () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const onChange = jest.fn();
  const onSubmit = jest.fn();
  act(() => root.render(
    <OperationsTaskFilters
      labels={labels}
      onChange={onChange}
      onSubmit={onSubmit}
      value={{ activeDate: '2026-08-20', city: 'all', cursor: 'old', search: '', sortBy: 'scheduledDate', sortDir: 'asc', status: 'all', technician: 'all' }}
    />
  ));

  const input = host.querySelector('input[type="search"]');
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '  SO-42  ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(onChange).not.toHaveBeenCalledWith('search', expect.anything());
  expect(onSubmit).not.toHaveBeenCalled();

  act(() => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ search: 'SO-42', cursor: '' }));

  act(() => root.unmount());
  host.remove();
});

test('shows an optional from and to range for the all-orders workspace', () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(
    <OperationsTaskFilters
      labels={labels}
      onChange={jest.fn()}
      onSubmit={jest.fn()}
      value={{ mode: 'all', dateFrom: '', dateTo: '', search: '', sortBy: 'scheduledDate', sortDir: 'desc', status: 'all', technician: 'all' }}
    />
  ));

  expect(host.querySelector('input[name="dateFrom"]')).not.toBeNull();
  expect(host.querySelector('input[name="dateTo"]')).not.toBeNull();

  act(() => root.unmount());
  host.remove();
});
