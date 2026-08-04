import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OperationsOrderLookup from './OperationsOrderLookup';

const labels = {
  title: 'Find order',
  placeholder: 'SO, WO, order number, or phone',
  action: 'Search',
  loading: 'Searching...',
  noResults: 'No matching orders',
  minChars: 'Enter at least 3 characters',
};

describe('OperationsOrderLookup', () => {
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

  it('renders bounded server results and opens the selected order', () => {
    const onSelect = jest.fn();
    const order = {
      id: 'order-1',
      externalOrderId: 'SO-900',
      externalWorkOrderId: 'WO-500',
      customerName: 'Customer',
      phone: '0500000000',
    };

    act(() => root.render(
      <OperationsOrderLookup
        labels={labels}
        onQueryChange={() => {}}
        onSelect={onSelect}
        onSubmit={() => {}}
        query="SO-900"
        results={[order]}
        searched
      />
    ));

    expect(container.querySelector('[role="listbox"]')).not.toBeNull();
    expect(container.textContent).toContain('SO-900');
    expect(container.textContent).toContain('WO-500');
    act(() => container.querySelector('[role="option"]').click());
    expect(onSelect).toHaveBeenCalledWith(order);
  });
});
