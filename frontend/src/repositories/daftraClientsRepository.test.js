import api from '../services/api';
import repository from './daftraClientsRepository';

jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

beforeEach(() => { api.get.mockReset(); api.post.mockReset(); });

test('reads hit the Daftra matching routes and drop empty params', async () => {
  api.get.mockResolvedValue({ data: { items: [] } });
  await repository.status();
  expect(api.get).toHaveBeenLastCalledWith('/accounting/daftra/status');
  await repository.queue('needs_review', null);
  expect(api.get).toHaveBeenLastCalledWith('/accounting/daftra/matches', { params: { list: 'needs_review' } });
  await repository.queue('linked', 40);
  expect(api.get).toHaveBeenLastCalledWith('/accounting/daftra/matches', { params: { list: 'linked', cursor: 40 } });
});

test('commands carry the idempotency key and only the documented body', async () => {
  api.post.mockResolvedValue({ data: { ok: true } });
  const key = { headers: { 'Idempotency-Key': 'k-1' } };
  await repository.decide(12, { expectedVersion: 2, decision: 'confirm' }, 'k-1');
  expect(api.post).toHaveBeenLastCalledWith('/accounting/daftra/matches/12/decision', { expectedVersion: 2, decision: 'confirm' }, key);
  await repository.createAccount(9901, { kind: 'company', legalName: 'شركة' }, 'k-1');
  expect(api.post).toHaveBeenLastCalledWith('/accounting/daftra/clients/9901/account', { payload: { kind: 'company', legalName: 'شركة' } }, key);
  await repository.pull('k-1');
  expect(api.post).toHaveBeenLastCalledWith('/accounting/daftra/pull', {}, key);
});
