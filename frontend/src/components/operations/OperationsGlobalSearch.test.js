import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OperationsGlobalSearch from './OperationsGlobalSearch';

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('OperationsGlobalSearch', () => {
  it('shows server results and opens the selected order', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const order = {
      id: 'ORD-7',
      soId: 'SO-700',
      woId: 'WO-700',
      customerName: 'عميل الاختبار',
      phone: '0500000000',
      city: 'الرياض',
      status: 'scheduled',
    };
    const onOpenOrder = jest.fn();

    await act(async () => root.render(
      <OperationsGlobalSearch
        hasSearched
        lang="ar"
        onOpenOrder={onOpenOrder}
        query="SO-700"
        result={{ items: [order], page: 1, total: 1, totalPages: 1 }}
      />
    ));

    expect(container.textContent).toContain('بحث شامل في سجل الطلبات');
    expect(container.textContent).toContain('عميل الاختبار');
    const resultButton = container.querySelector('.ops-global-search-list > button');
    await act(async () => resultButton.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onOpenOrder).toHaveBeenCalledWith(order);

    await act(async () => root.unmount());
    container.remove();
  });

  it('provides bounded page navigation for multi-page results', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const onPageChange = jest.fn();

    await act(async () => root.render(
      <OperationsGlobalSearch
        hasSearched
        lang="en"
        onPageChange={onPageChange}
        query="customer"
        result={{ items: [], page: 2, total: 60, totalPages: 3 }}
      />
    ));

    const buttons = [...container.querySelectorAll('.ops-global-search-pagination button')];
    await act(async () => buttons[0].dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => buttons[1].dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onPageChange).toHaveBeenNthCalledWith(1, 1);
    expect(onPageChange).toHaveBeenNthCalledWith(2, 3);

    await act(async () => root.unmount());
    container.remove();
  });
});
