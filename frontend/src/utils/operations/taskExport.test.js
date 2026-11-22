import { fetchBoundedTaskExport } from './taskExport';

test('fetches an explicit bounded export instead of reusing current-page rows', async () => {
  const calls = [];
  const repository = {
    operations: {
      listOrdersForDateRange: async (params) => {
        calls.push(params);
        return [{ id: 41 }];
      },
    },
  };

  await expect(fetchBoundedTaskExport(repository, {
    activeDate: '2026-08-12',
    city: 'Riyadh',
    search: 'SO-41',
    slaRisk: true,
    sortBy: 'scheduledDate',
    sortDir: 'asc',
    status: 'pending',
    technician: '7',
  })).resolves.toEqual([{ id: 41 }]);
  expect(calls).toEqual([{
    dateFrom: '2026-08-12',
    dateTo: '2026-08-12',
    city: 'Riyadh',
    maxPages: 10,
    pageSize: 50,
    search: 'SO-41',
    slaRisk: true,
    sortBy: 'scheduledDate',
    sortDir: 'asc',
    status: 'pending',
    technicianId: '7',
  }]);
});

test('exports the complete selected date range through bounded pages', async () => {
  const calls = [];
  const repository = { operations: { listOrdersForDateRange: async (params) => { calls.push(params); return []; } } };
  await fetchBoundedTaskExport(repository, {
    dateFrom: '2026-08-10',
    dateTo: '2026-08-16',
    city: 'all',
    search: '',
    slaRisk: false,
    sortBy: 'scheduledDate',
    sortDir: 'asc',
    status: 'all',
    technician: 'all',
  });
  expect(calls[0]).toMatchObject({ dateFrom: '2026-08-10', dateTo: '2026-08-16', maxPages: 10, pageSize: 50 });
});

test('preserves multi-select and warehouse filters in exports', async () => {
  const fn = jest.fn().mockResolvedValue([]);
  await fetchBoundedTaskExport({ operations: { listOrdersForDateRange: fn } }, { dateFrom: '2026-11-09', dateTo: '2026-11-15', technicianIds: '7,8', cities: 'Dammam,Riyadh', sources: 'customer_service', acTypes: 'split', warehouseReceipt: 'not_received', status: 'all' });
  expect(fn).toHaveBeenCalledWith(expect.objectContaining({ technicianIds: '7,8', cities: 'Dammam,Riyadh', sources: 'customer_service', acTypes: 'split', warehouseReceipt: 'not_received' }));
});
