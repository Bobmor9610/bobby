import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import ComplaintQueuePanel from './ComplaintQueuePanel';

global.IS_REACT_ACT_ENVIRONMENT = true;

const complaints = [
  {
    id: 1,
    requestNumber: 'CMP-1001',
    customerName: 'Critical Customer',
    phone: '0500000001',
    city: 'Riyadh',
    category: 'delay',
    complaintStatus: 'open',
    complaintStage: 'customer_service',
    order: { notes: 'Complaint urgency: critical\nFollow-up date: 2026-08-23' },
  },
  {
    id: 2,
    requestNumber: 'CMP-1002',
    customerName: 'Closed Customer',
    phone: '0500000002',
    city: 'Jeddah',
    category: 'billing',
    complaintStatus: 'closed',
    complaintStage: 'closed',
    order: { notes: 'Complaint urgency: normal\nFollow-up date: 2026-08-22' },
  },
];

test('renders queue metrics and combines search with complaint filters', () => {
  const host = document.createElement('div');
  const root = createRoot(host);

  act(() => root.render(
    <ComplaintQueuePanel complaints={complaints} lang="en" today="2026-08-24" />
  ));

  expect(host.querySelector('[data-metric="open"]').textContent).toContain('1');
  expect(host.querySelector('[data-metric="overdue"]').textContent).toContain('1');
  expect(host.querySelectorAll('[data-complaint-row]')).toHaveLength(2);

  act(() => {
    const search = host.querySelector('#complaint-queue-search');
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(search, 'Closed Customer');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelectorAll('[data-complaint-row]')).toHaveLength(1);
  expect(host.textContent).toContain('CMP-1002');

  act(() => {
    const stage = host.querySelector('#complaint-queue-stage');
    stage.value = 'customer_service';
    stage.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(host.querySelectorAll('[data-complaint-row]')).toHaveLength(0);
  expect(host.textContent).toContain('No complaints match these filters');

  act(() => root.unmount());
});

test('offers complaint creation only when the role can create complaints', () => {
  const onCreateNew = jest.fn();
  const host = document.createElement('div');
  const root = createRoot(host);

  act(() => root.render(
    <ComplaintQueuePanel
      canCreate
      complaints={complaints}
      lang="en"
      onCreateNew={onCreateNew}
      today="2026-08-24"
    />
  ));

  act(() => host.querySelector('[data-action="new-complaint"]').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(onCreateNew).toHaveBeenCalledTimes(1);

  act(() => root.render(
    <ComplaintQueuePanel complaints={complaints} lang="en" today="2026-08-24" />
  ));
  expect(host.querySelector('[data-action="new-complaint"]')).toBeNull();

  act(() => root.unmount());
});

