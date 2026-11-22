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

test('lets operations manage the next complaint transition with an audit note', () => {
  const onAction = jest.fn();
  const host = document.createElement('div');
  const root = createRoot(host);

  act(() => root.render(
    <ComplaintQueuePanel
      canManageWorkflow
      complaints={[complaints[0]]}
      lang="en"
      onAction={onAction}
      today="2026-08-24"
    />
  ));

  const note = host.querySelector('[data-complaint-note="1"]');
  expect(note).not.toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(note, 'Customer confirmed access window.');
    note.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => host.querySelector('[data-complaint-action="assign_to_technician"]').dispatchEvent(new MouseEvent('click', { bubbles: true })));

  expect(onAction).toHaveBeenCalledWith(
    expect.objectContaining({ id: complaints[0].id }),
    'assign_to_technician',
    'Customer confirmed access window.'
  );
  act(() => root.unmount());
});

test('requires operations to choose a real regional manager before assigning a complaint', () => {
  const onAssignManager = jest.fn();
  const host = document.createElement('div');
  const root = createRoot(host);

  act(() => root.render(
    <ComplaintQueuePanel
      canAssignManager
      canManageWorkflow
      complaints={[complaints[0]]}
      lang="en"
      managerOptions={[{ id: '31', name: 'Regional Lead', assignmentEligible: true }]}
      onAssignManager={onAssignManager}
      today="2026-08-24"
    />
  ));

  const button = host.querySelector('[data-complaint-action="assign_manager"]');
  expect(button).not.toBeNull();
  expect(button.disabled).toBe(true);

  act(() => {
    const select = host.querySelector('[data-complaint-manager="1"]');
    select.value = '31';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const note = host.querySelector('[data-complaint-note="1"]');
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(note, 'Escalated for regional field handling.');
    note.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => host.querySelector('[data-complaint-action="assign_manager"]').dispatchEvent(new MouseEvent('click', { bubbles: true })));

  expect(onAssignManager).toHaveBeenCalledWith(
    expect.objectContaining({ id: complaints[0].id }),
    '31',
    'Escalated for regional field handling.'
  );
  act(() => root.unmount());
});

test('does not expose workflow mutation controls in the read-only queue', () => {
  const host = document.createElement('div');
  const root = createRoot(host);

  act(() => root.render(
    <ComplaintQueuePanel complaints={[complaints[0]]} lang="en" today="2026-08-24" />
  ));

  expect(host.querySelector('[data-complaint-note]')).toBeNull();
  expect(host.querySelector('[data-complaint-action]')).toBeNull();
  act(() => root.unmount());
});


test('processing workspace advances a manager-tracked case while tracking-only viewers have no controls', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const onAction = jest.fn();
  const assigned = { ...complaints[0], complaintStatus: 'assigned_to_manager', complaintStage: 'technician_manager' };
  act(() => root.render(<ComplaintQueuePanel canManageWorkflow complaints={[assigned]} lang="en" onAction={onAction} />));
  const action = host.querySelector('[data-complaint-action="assign_to_technician"]');
  expect(action).not.toBeNull();
  expect(host.querySelector('[data-complaint-action="assign_manager"]')).toBeNull();
  expect(host.textContent).toContain('Technician assignment and field visits belong to the linked service order. Complaint actions track handling only.');
  expect(action.disabled).toBe(true);
  act(() => {
    const note = host.querySelector('[data-complaint-note="1"]');
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(note, 'Customer service starts processing.');
    note.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => host.querySelector('[data-complaint-action="assign_to_technician"]').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 'assign_to_technician', 'Customer service starts processing.');
  act(() => root.render(<ComplaintQueuePanel complaints={[assigned]} lang="en" />));
  expect(host.querySelector('[data-complaint-action]')).toBeNull();
  expect(host.querySelector('[data-complaint-note]')).toBeNull();
  act(() => root.unmount());
});
