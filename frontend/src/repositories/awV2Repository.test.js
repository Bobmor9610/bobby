import api from '../services/api';
import repository, { newCommandKey } from './awV2Repository';

jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));

test('commands send the caller key as Idempotency-Key and money as strings', async () => {
  api.post.mockResolvedValue({ data: { id: 7 } });
  await repository.collect(7, { expectedVersion: 2, amount: '115.00', receivedAt: '2026-12-09T20:50:00.000Z' }, 'k-1');
  expect(api.post).toHaveBeenCalledWith('/technician/aw-requests/7/collections',
    { expectedVersion: 2, amount: '115.00', receivedAt: '2026-12-09T20:50:00.000Z' }, { headers: { 'Idempotency-Key': 'k-1' } });
});

test('command keys are UUIDs, one per call', () => {
  const { webcrypto } = require('crypto'); // eslint-disable-line global-require
  Object.defineProperty(global, 'crypto', { value: { getRandomValues: (a) => webcrypto.getRandomValues(a) }, configurable: true });
  expect(newCommandKey()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(newCommandKey()).not.toBe(newCommandKey());
});

test('refund proof posts file, expectedVersion and requestId as form fields with the key header', async () => {
  api.post.mockResolvedValue({ data: { id: 3, status: 'executed_pending_verification' } });
  const file = new File(['x'], 'proof.pdf', { type: 'application/pdf' });
  expect(await repository.uploadRefundProof('ORD-12', 3, file, 4, 'k-2')).toEqual({ id: 3, status: 'executed_pending_verification' });
  const [path, form, config] = api.post.mock.calls[0];
  expect(path).toBe('/technician/aw-refunds/3/proof');
  expect(form.get('file')).toBeInstanceOf(File);
  expect(form.get('expectedVersion')).toBe('4');
  expect(form.get('requestId')).toBe('12');
  expect(config).toEqual({ headers: { 'Content-Type': undefined, 'Idempotency-Key': 'k-2' } });
});

test('accountant client covers cancellation decline and the receipt download', async () => {
  api.post.mockResolvedValue({ data: { ok: true } });
  await repository.cancellationDecline(9, { expectedVersion: 1, reason: 'سبب' }, 'k-3');
  expect(api.post).toHaveBeenCalledWith('/accounting/aw-requests/9/cancellation-decline',
    { expectedVersion: 1, reason: 'سبب' }, { headers: { 'Idempotency-Key': 'k-3' } });
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  URL.createObjectURL = jest.fn(() => 'blob:x'); URL.revokeObjectURL = jest.fn();
  api.get.mockResolvedValue({ data: new Blob(['%PDF']) });
  await repository.downloadAccountingReceipt(9);
  expect(api.get).toHaveBeenCalledWith('/accounting/aw-requests/9/receipt', { responseType: 'blob' });
});

test('a failed receipt download exposes the JSON error code from the Blob body', async () => {
  const blob = new Blob([JSON.stringify({ code: 'FIN_SUPPLIER_PROFILE_REQUIRED', message: 'FIN_SUPPLIER_PROFILE_REQUIRED' })]);
  api.get.mockRejectedValue({ response: { status: 409, data: blob } });
  await expect(repository.downloadReceipt(5)).rejects.toMatchObject({ response: { status: 409, data: { code: 'FIN_SUPPLIER_PROFILE_REQUIRED' } } });
  api.get.mockRejectedValue({ response: { status: 503, data: new Blob(['not json']) } });
  await expect(repository.downloadReceipt(5)).rejects.toMatchObject({ response: { data: {} } });
  api.get.mockRejectedValue(new Error('Network Error'));
  await expect(repository.downloadReceipt(5)).rejects.toThrow('Network Error');
});
