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

test('blob helpers parse JSON error bodies and the caller revokes file URLs', async () => {
  URL.createObjectURL = jest.fn(() => 'blob:file'); URL.revokeObjectURL = jest.fn();
  api.get.mockResolvedValueOnce({ data: new Blob(['x']) });
  const url = await repository.fileUrl(5);
  expect(url).toBe('blob:file');
  URL.revokeObjectURL(url);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:file');
  const body = new Blob([JSON.stringify({ code: 'AW_EXPORT_LIMIT' })]);
  api.get.mockRejectedValue({ response: { status: 413, data: body } });
  await expect(repository.downloadReport('awaiting-external-invoice', {})).rejects.toMatchObject({ response: { data: { code: 'AW_EXPORT_LIMIT' } } });
  api.get.mockRejectedValue({ response: { status: 404, data: new Blob([JSON.stringify({ code: 'FIN_FILE_NOT_FOUND' })]) } });
  await expect(repository.fileUrl(9)).rejects.toMatchObject({ response: { data: { code: 'FIN_FILE_NOT_FOUND' } } });
});
