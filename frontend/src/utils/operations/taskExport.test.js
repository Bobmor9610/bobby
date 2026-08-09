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
    sortBy: 'scheduledDate',
    sortDir: 'asc',
    status: 'pending',
  })).resolves.toEqual([{ id: 41 }]);
  expect(calls).toEqual([{
    dateFrom: '2026-08-12',
    dateTo: '2026-08-12',
    maxPages: 10,
    pageSize: 40,
    sortBy: 'scheduledDate',
    sortDir: 'asc',
    status: 'pending',
  }]);
});
