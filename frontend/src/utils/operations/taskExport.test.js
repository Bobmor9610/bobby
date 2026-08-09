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
    pageSize: 40,
    search: 'SO-41',
    slaRisk: true,
    sortBy: 'scheduledDate',
    sortDir: 'asc',
    status: 'pending',
    technicianId: '7',
  }]);
});
