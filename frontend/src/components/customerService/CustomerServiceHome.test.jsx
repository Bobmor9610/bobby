import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerServiceHome from './CustomerServiceHome';

jest.mock('react-router-dom', () => ({
  Link: ({ children, to, ...props }) => <a href={to} {...props}>{children}</a>,
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

const labels = {
  homeEyebrow: 'Customer service workspace',
  homeTitle: 'What do you need to do now?',
  homeSubtitle: 'Start a focused workflow.',
  homeReady: 'Workspace ready',
  homeLoading: 'Refreshing workspace',
  homeCustomerFile: 'Find a customer file',
  homeCustomerFileHint: 'Search for customer history.',
  homeTodaySummary: 'Operational attention',
  homeTodaySummaryHint: 'Live indicators.',
  homeOpenComplaints: 'Open complaints',
  homeOverdue: 'Overdue',
  homeUrgent: 'Urgent',
  homeQuickActions: 'Quick actions',
  homeQuickActionsHint: 'Open a focused workflow.',
  homeNewOrder: 'Create new order',
  homeNewOrderHint: 'Create an installation or delivery order.',
  homeNewComplaint: 'Register complaint',
  homeNewComplaintHint: 'Link a complaint to the right order.',
  homeComplaintQueue: 'Complaint queue',
  homeComplaintQueueHint: 'Review complaints.',
  homeFollowUp: 'Follow-up log',
  homeFollowUpHint: 'Review cases requiring attention.',
  searchLabel: 'Search customer file',
  searchPlaceholder: 'Order, mobile, or name',
  searchAction: 'Search',
};

test('renders real queue metrics and dedicated customer service actions', () => {
  const host = document.createElement('div');
  const root = createRoot(host);

  act(() => root.render(
    <CustomerServiceHome
      attentionCount={4}
      complaintSummary={{ open: 7, overdue: 2, urgent: 3 }}
      onQueryChange={() => {}}
      onSearch={() => {}}
      t={labels}
    />
  ));

  expect(host.textContent).toContain('Open complaints7');
  expect(host.textContent).toContain('Overdue2');
  expect(host.textContent).toContain('Urgent3');
  expect(host.querySelector('[data-home-action="follow-up"] strong').textContent).toBe('4');
  expect(host.querySelector('[data-home-action="new-order"]').getAttribute('href')).toBe('/customer-service/new-order');
  expect(host.querySelectorAll('[data-home-action]')).toHaveLength(4);

  act(() => root.unmount());
});

test('customer lookup changes locally and runs only after explicit submit', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const onQueryChange = jest.fn();
  const onSearch = jest.fn((event) => event.preventDefault());

  act(() => root.render(
    <CustomerServiceHome
      onQueryChange={onQueryChange}
      onSearch={onSearch}
      query="0501234567"
      t={labels}
    />
  ));

  expect(onSearch).not.toHaveBeenCalled();
  act(() => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onSearch).toHaveBeenCalledTimes(1);

  act(() => root.unmount());
});
