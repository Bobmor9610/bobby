import api from '../services/api';
import repository from './additionalWorksRepository';

jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));

beforeEach(() => jest.clearAllMocks());

test('submits through the existing authenticated API with an unchanged retry key', async () => {
  api.post.mockResolvedValue({ data: { id: 9 } });
  const body = { lines: [], collectedAmount: 0 };
  expect(await repository.submit('ORD-41', body, 'retry-key')).toEqual({ id: 9 });
  expect(api.post).toHaveBeenCalledWith('/technician/orders/41/additional-works', body,
    { headers: { 'Idempotency-Key': 'retry-key' } });
});

test('passes keyset and city filters without falling back to local data', async () => {
  api.get.mockRejectedValue(new Error('unavailable'));
  await expect(repository.listAccounting({ city: 'Makkah', cursorId: 9, cursorSubmittedAt: '2026-11-11T00:00:00Z' }))
    .rejects.toThrow('unavailable');
  expect(api.get).toHaveBeenCalledWith('/accounting/additional-works', { params: {
    city: 'Makkah', cursorId: 9, cursorSubmittedAt: '2026-11-11T00:00:00Z',
  } });
});
