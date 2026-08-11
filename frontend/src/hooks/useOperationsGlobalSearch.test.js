import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import useOperationsGlobalSearch from './useOperationsGlobalSearch';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    orders: { list: jest.fn() },
  },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

let latestSearch;

function SearchHarness() {
  latestSearch = useOperationsGlobalSearch();
  return <span>{latestSearch.result.total}</span>;
}

describe('useOperationsGlobalSearch', () => {
  beforeEach(() => {
    coreRepository.orders.list.mockReset();
    latestSearch = null;
  });

  it('queries the complete server order list with a bounded page size', async () => {
    coreRepository.orders.list.mockResolvedValue({
      orders: [{ id: 'ORD-90' }],
      page: 2,
      total: 30,
      totalPages: 2,
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(<SearchHarness />));
    await act(async () => latestSearch.setQuery('WO-900'));
    await act(async () => latestSearch.runSearch(2));

    expect(coreRepository.orders.list).toHaveBeenCalledWith({
      page: 2,
      pageSize: 25,
      search: 'WO-900',
      sortBy: 'updatedAt',
      sortDir: 'desc',
      includeTotal: true,
    });
    expect(latestSearch.result.items).toEqual([{ id: 'ORD-90' }]);
    expect(latestSearch.result.total).toBe(30);

    await act(async () => root.unmount());
    container.remove();
  });
});
