import api from '../services/api';
import repository from './copperClaimsRepository';

jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const A = '/accounting/installations';
const K = { headers: { 'Idempotency-Key': 'k' } };

beforeEach(() => { jest.clearAllMocks(); [api.get, api.post].forEach((m) => m.mockResolvedValue({ data: { ok: true } })); });

test('techRecord sends multipart FormData with the key header and the ORD- prefix removed', async () => {
  const file = new File(['x'], 'r.jpg', { type: 'image/jpeg' });
  await repository.techRecord('ORD-42', { file, meters: '3.50', receiptAmount: '120.00', note: 'extra' }, 'k');
  const [path, form, config] = api.post.mock.calls[0];
  expect(path).toBe('/technician/orders/42/copper-claims');
  expect(form).toBeInstanceOf(FormData);
  expect(form.get('file')).toBeInstanceOf(File);
  expect(form.get('meters')).toBe('3.50');
  expect(form.get('receiptAmount')).toBe('120.00');
  expect(form.get('note')).toBe('extra');
  expect(config).toEqual({ headers: { 'Content-Type': undefined, 'Idempotency-Key': 'k' } });
});

test('techRecord leaves out an empty note', async () => {
  await repository.techRecord(42, { file: new File(['x'], 'r.pdf', { type: 'application/pdf' }), meters: '1.00', receiptAmount: '5.00', note: '' }, 'k');
  expect(api.post.mock.calls[0][1].has('note')).toBe(false);
});

test('techList asks for the order, techCancel posts with the key', async () => {
  await repository.techList('ORD-7');
  expect(api.get).toHaveBeenLastCalledWith('/technician/copper-claims', { params: { orderId: '7' } });
  await repository.techCancel(3, { expectedVersion: 1, reason: 'خطأ' }, 'k');
  expect(api.post).toHaveBeenLastCalledWith('/technician/copper-claims/3/cancel', { expectedVersion: 1, reason: 'خطأ' }, K);
});

test('accounting reads use the right path and drop empty params', async () => {
  await repository.claims({ status: 'open', contractorId: '', billable: true });
  expect(api.get).toHaveBeenLastCalledWith(`${A}/copper-claims`, { params: { status: 'open', billable: true } });
  await repository.claim(5);
  expect(api.get).toHaveBeenLastCalledWith(`${A}/copper-claims/5`, { params: {} });
  await repository.invoices({ cursor: 9 });
  expect(api.get).toHaveBeenLastCalledWith(`${A}/copper-invoices`, { params: { cursor: 9 } });
  await repository.invoice(2);
  expect(api.get).toHaveBeenLastCalledWith(`${A}/copper-invoices/2`, { params: {} });
});

test('receiptUrl reads the receipt as a blob and returns an object URL', async () => {
  URL.createObjectURL = jest.fn(() => 'blob:r'); URL.revokeObjectURL = jest.fn();
  api.get.mockResolvedValueOnce({ data: new Blob(['x']) });
  await expect(repository.receiptUrl(5)).resolves.toBe('blob:r');
  expect(api.get).toHaveBeenLastCalledWith(`${A}/copper-claims/5/receipt`, { responseType: 'blob' });
});

test.each([
  ['cancel', [4, { expectedVersion: 1, reason: 'abc' }], `${A}/copper-claims/4/cancel`, { expectedVersion: 1, reason: 'abc' }],
  ['submit', [4, { expectedVersion: 1, zamilRequestNumber: 'Z1' }], `${A}/copper-claims/4/submit`, { expectedVersion: 1, zamilRequestNumber: 'Z1' }],
  ['decision', [4, { decision: 'approved' }], `${A}/copper-claims/4/decision`, { decision: 'approved' }],
  ['finalize', [4, { choice: 'receipt' }], `${A}/copper-claims/4/finalize`, { choice: 'receipt' }],
  ['invoiceCreate', [{ claimIds: [1], expectedNet: '1.00' }], `${A}/copper-invoices`, { claimIds: [1], expectedNet: '1.00' }],
  ['invoiceNumber', [6, { invoiceNumber: 'INV' }], `${A}/copper-invoices/6/invoice-number`, { invoiceNumber: 'INV' }],
  ['invoiceCancel', [6, { reason: 'abc' }], `${A}/copper-invoices/6/cancel`, { reason: 'abc' }],
])('%s posts with the idempotency key last', async (name, args, path, body) => {
  await repository[name](...args, 'k');
  expect(api.post).toHaveBeenLastCalledWith(path, body, K);
});
