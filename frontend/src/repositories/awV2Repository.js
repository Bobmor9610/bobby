import api from '../services/api';
import { newAwIdempotencyKey } from '../utils/additionalWorks';

const data = (request) => request.then((response) => response.data);
const id = (value) => encodeURIComponent(String(value).replace(/^ORD-/i, ''));
const withKey = (key) => ({ headers: { 'Idempotency-Key': key } });
export const newCommandKey = () => newAwIdempotencyKey();
const readBlobText = (blob) => (typeof blob.text === 'function' ? blob.text() : new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsText(blob);
}));
// With responseType 'blob' an error body arrives as a Blob; parse it so the error code reaches the message map.
async function parseBlobError(error) {
  const body = error?.response?.data;
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    try { error.response.data = JSON.parse(await readBlobText(body)); } catch { error.response.data = {}; }
  }
  return error;
}
async function download(path, filename) {
  let response;
  try { response = await api.get(path, { responseType: 'blob' }); } catch (error) { throw await parseBlobError(error); }
  const url = URL.createObjectURL(response.data);
  try { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); }
  finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
const repository = {
  status: () => data(api.get('/aw/status')),
  quoteContext: (orderId) => data(api.get(`/technician/orders/${id(orderId)}/aw-quote-context`)),
  submit: (orderId, body, key) => data(api.post(`/technician/orders/${id(orderId)}/aw-requests`, body, withKey(key))),
  listTechnician: (cursor) => data(api.get('/technician/aw-requests', { params: cursor ? { cursor } : {} })),
  getTechnician: (requestId) => data(api.get(`/technician/aw-requests/${id(requestId)}`)),
  confirm: (requestId, body, key) => data(api.post(`/technician/aw-requests/${id(requestId)}/customer-confirmation`, body, withKey(key))),
  collect: (requestId, body, key) => data(api.post(`/technician/aw-requests/${id(requestId)}/collections`, body, withKey(key))),
  reportExecution: (requestId, body, key) => data(api.post(`/technician/aw-requests/${id(requestId)}/execution-report`, body, withKey(key))),
  requestCancellation: (requestId, body, key) => data(api.post(`/technician/aw-requests/${id(requestId)}/cancellation-request`, body, withKey(key))),
  uploadRefundProof: (requestId, refundId, file, expectedVersion, key) => {
    const form = new FormData();
    form.append('file', file); form.append('expectedVersion', String(expectedVersion)); form.append('requestId', id(requestId));
    return data(api.post(`/technician/aw-refunds/${id(refundId)}/proof`, form, { headers: { 'Content-Type': undefined, 'Idempotency-Key': key } }));
  },
  custody: () => data(api.get('/technician/aw-custody')),
  downloadReceipt: (requestId) => download(`/technician/aw-requests/${id(requestId)}/receipt`, `aw-receipt-${id(requestId)}.pdf`),
  listAccounting: (queue, cursor) => data(api.get('/accounting/aw-requests', { params: { queue, ...(cursor ? { cursor } : {}) } })),
  counts: () => data(api.get('/accounting/aw-requests/counts')),
  getAccounting: (requestId) => data(api.get(`/accounting/aw-requests/${id(requestId)}`)),
  decidePricing: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/pricing-decision`, body, withKey(key))),
  assignBuyer: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/buyer`, body, withKey(key))),
  companyApproval: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/company-approval`, body, withKey(key))),
  executionReview: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/execution-review`, body, withKey(key))),
  cancel: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/cancel`, body, withKey(key))),
  correction: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/quantity-corrections`, body, withKey(key))),
  externalInvoice: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/external-invoices`, body, withKey(key))),
  cancellationDecline: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/cancellation-decline`, body, withKey(key))),
  downloadAccountingReceipt: (requestId) => download(`/accounting/aw-requests/${id(requestId)}/receipt`, `aw-receipt-${id(requestId)}.pdf`),
  close: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/close`, body, withKey(key))),
  directTransfer: (requestId, body, key) => data(api.post(`/accounting/aw-requests/${id(requestId)}/direct-transfer`, body, withKey(key))),
  orderSummary: (orderId) => data(api.get(`/operations/orders/${id(orderId)}/aw-summary`)),
};
export default repository;
