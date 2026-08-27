import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerSearchEntry from './CustomerSearchEntry';

global.IS_REACT_ACT_ENVIRONMENT = true;

const labels = {
  searchTitle: 'Customer file search',
  searchHint: 'Search for a customer file.',
  searchLabel: 'Search customer file',
  searchPlaceholder: 'Order, mobile, or name',
  searchAction: 'Search',
  orderDesk: 'Create manual order',
  orderLookupTitle: 'Identify the customer before creating the order',
  orderLookupHint: 'Search first to prevent duplicate customer files.',
  complaintLookupTitle: 'Identify the customer before creating the complaint',
  complaintLookupHint: 'Find the customer before recording the complaint.',
  orderProgressLabel: 'New order progress',
  identifyCustomerStep: 'Identify customer',
  orderDetailsStep: 'Order details',
  currentStep: 'Current step',
  nextStep: 'Next',
  customerLookupLabel: 'Customer mobile, order number, or customer name',
  customerLookupPlaceholder: 'Prefer the customer mobile number',
  continueToOrder: 'Continue to order details',
  newCustomerLookupNote: 'A new customer file will be started when no match exists.',
};

test('presents new order lookup as the first step and submits only explicitly', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const onChange = jest.fn();
  const onSubmit = jest.fn((event) => event.preventDefault());

  act(() => root.render(
    <CustomerSearchEntry
      mode="order"
      onChange={onChange}
      onSubmit={onSubmit}
      query="0501234567"
      t={labels}
    />
  ));

  expect(host.querySelector('[aria-current="step"]').textContent).toContain('Identify customer');
  expect(host.textContent).toContain('Continue to order details');
  expect(host.textContent).toContain('new customer file');
  expect(host.querySelector('input').value).toBe('0501234567');
  expect(onSubmit).not.toHaveBeenCalled();

  act(() => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(onSubmit).toHaveBeenCalledTimes(1);

  act(() => root.unmount());
});

test('keeps the customer file lookup compact and without order steps', () => {
  const host = document.createElement('div');
  const root = createRoot(host);

  act(() => root.render(
    <CustomerSearchEntry onChange={() => {}} onSubmit={() => {}} t={labels} />
  ));

  expect(host.textContent).toContain('Customer file search');
  expect(host.querySelector('.cs-intake-steps')).toBeNull();

  act(() => root.unmount());
});
