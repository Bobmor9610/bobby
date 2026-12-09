import api from '../services/api';
import repository from './financeRepository';

jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), put: jest.fn() } }));

test('queries drop empty params and commands carry the key', async () => {
  api.get.mockResolvedValue({ data: { items: [] } });
  api.post.mockResolvedValue({ data: { id: 1 } });
  api.put.mockResolvedValue({ data: { id: 2 } });
  await repository.customers('', undefined);
  expect(api.get).toHaveBeenCalledWith('/accounting/customer-accounts', { params: {} });
  await repository.allocate({ sources: [], invoices: [] }, 'k-1');
  expect(api.post).toHaveBeenCalledWith('/accounting/allocations', { sources: [], invoices: [] }, { headers: { 'Idempotency-Key': 'k-1' } });
  await repository.updateCustomer(4, 3, { legalName: 'x' }, 'k-2');
  expect(api.put).toHaveBeenCalledWith('/accounting/customer-accounts/4', { expectedVersion: 3, payload: { legalName: 'x' } }, { headers: { 'Idempotency-Key': 'k-2' } });
});

test('evidence upload sends the purpose as a query param and one file part', async () => {
  api.post.mockResolvedValue({ data: { id: 8 } });
  await repository.uploadEvidence('bank_proof', new File(['x'], 'p.pdf', { type: 'application/pdf' }), 'k-3');
  const [path, form, config] = api.post.mock.calls[0];
  expect(path).toBe('/accounting/finance-files');
  expect(form.get('file')).toBeInstanceOf(File);
  expect(config).toEqual({ params: { purpose: 'bank_proof' }, headers: { 'Content-Type': undefined, 'Idempotency-Key': 'k-3' } });
});
