import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OrderMasterDetail from './OrderMasterDetail';

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('OrderMasterDetail pagination', () => {
  it('renders large order ranges in bounded pages', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const orders = Array.from({ length: 61 }, (_, index) => ({
      id: String(index + 1),
      requestNumber: `SO-${index + 1}`,
      customerName: `Customer ${index + 1}`,
      status: 'scheduled',
    }));
    const labels = {
      search: 'Search',
      orderId: 'Order',
      status: 'Status',
      customer: 'Customer',
      drawerTitle: 'Order details',
      close: 'Close',
      previous: 'Previous',
      next: 'Next',
      pagination: 'Order pages',
      page: (current, total) => `Page ${current} of ${total}`,
    };

    await act(async () => root.render(
      <OrderMasterDetail
        getOrderReference={(order) => order.requestNumber}
        labels={labels}
        orders={orders}
        pageSize={50}
        renderOrderDetails={() => null}
      />
    ));

    expect(container.querySelectorAll('.order-compact-body .order-compact-row')).toHaveLength(50);
    expect(container.textContent).toContain('Page 1 of 2');

    const nextButton = [...container.querySelectorAll('.order-list-pagination button')].find(
      (button) => button.textContent === 'Next'
    );
    await act(async () => nextButton.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    expect(container.querySelectorAll('.order-compact-body .order-compact-row')).toHaveLength(11);
    expect(container.textContent).toContain('SO-51');
    expect(container.textContent).toContain('Page 2 of 2');

    await act(async () => root.unmount());
    container.remove();
  });
});
