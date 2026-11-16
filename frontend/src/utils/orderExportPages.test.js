import { collectOrderExport, orderExportErrorMessage } from './orderExportPages';

test('cursor export starts from the first page and returns all unique orders', async () => {
  const fetchPage = jest.fn().mockResolvedValueOnce({ orders: [{ id: 1 }], hasMore: true, nextCursor: 'c1' }).mockResolvedValueOnce({ orders: [{ id: 2 }], hasMore: false });
  await expect(collectOrderExport({ fetchPage })).resolves.toEqual([{ id: 1 }, { id: 2 }]);
  expect(fetchPage.mock.calls.map(([x]) => x)).toEqual([{ page: 1, cursor: '' }, { page: 2, cursor: 'c1' }]);
});
test('numbered exports follow technician pagination and deduplicate overlapping rows', async () => {
  const fetchPage = jest.fn().mockResolvedValueOnce({ orders: [{ id: 1 }], pagination: { hasMore: true } }).mockResolvedValueOnce({ orders: [{ id: 1 }, { id: 2 }], pagination: { hasMore: false } });
  await expect(collectOrderExport({ fetchPage, pagination: 'page' })).resolves.toEqual([{ id: 1 }, { id: 2 }]);
});
test.each(['cursor', 'page'])('refuses a partial %s export at its existing limit', async pagination => {
  const fetchPage = jest.fn().mockResolvedValue({ orders: [{ id: 1 }], hasMore: true, nextCursor: 'c1', pagination: { hasMore: true } });
  await expect(collectOrderExport({ fetchPage, pagination, maxPages: 1 })).rejects.toMatchObject({ code: 'ORDER_EXPORT_LIMIT_EXCEEDED' });
  expect(fetchPage).toHaveBeenCalledTimes(1);
});
test('accepts exactly the limit when the final page is complete', async () => {
  await expect(collectOrderExport({ fetchPage: async () => ({ orders: [{ id: 1 }], hasMore: false }), maxPages: 1 })).resolves.toHaveLength(1);
});
test.each([null, 'repeat'])('refuses a missing or looping cursor (%s)', async cursor => {
  const fetchPage = jest.fn().mockResolvedValueOnce({ orders: [{ id: 1 }], hasMore: true, nextCursor: cursor });
  if (cursor) fetchPage.mockResolvedValueOnce({ orders: [{ id: 2 }], hasMore: true, nextCursor: cursor });
  await expect(collectOrderExport({ fetchPage })).rejects.toMatchObject({ code: 'ORDER_EXPORT_CURSOR_INVALID' });
});
test('refuses a repeated technician page and missing pagination metadata', async () => {
  const fetchPage = jest.fn().mockResolvedValue({ orders: [{ id: 1 }], pagination: { hasMore: true } });
  await expect(collectOrderExport({ fetchPage, pagination: 'page' })).rejects.toMatchObject({ code: 'ORDER_EXPORT_PAGINATION_INVALID' });
  await expect(collectOrderExport({ fetchPage: async () => ({ orders: [] }) })).rejects.toMatchObject({ code: 'ORDER_EXPORT_PAGINATION_INVALID' });
});
test('explains an incomplete export in the selected language', () => {
  expect(orderExportErrorMessage({ code: 'ORDER_EXPORT_LIMIT_EXCEEDED' }, 'ar', 'fallback')).toContain('ضيّق');
  expect(orderExportErrorMessage({ code: 'ORDER_EXPORT_CURSOR_INVALID' }, 'en', 'fallback')).toContain('retry');
  expect(orderExportErrorMessage({ message: 'Provider failure' }, 'en', 'fallback')).toBe('Provider failure');
});

test('refuses a full technician merge window even when hasMore cannot reveal truncation', async () => {
  const fetchPage = jest.fn(async ({ page }) => ({ orders: Array.from({ length: 50 }, (_, i) => ({ id: (page - 1) * 50 + i + 1 })), pagination: { pageSize: 50, hasMore: page < 20 } }));
  await expect(collectOrderExport({ fetchPage, pagination: 'page' })).rejects.toMatchObject({ code: 'ORDER_EXPORT_LIMIT_EXCEEDED' });
  expect(fetchPage).toHaveBeenCalledTimes(20);
});
