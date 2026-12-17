import api from '../services/api';
import { getBlob } from '../utils/awDownload';

// Zamil copper claims (copper B). One function per Worker handler in edge-api/src/services/copperRoutes.js, named after the
// route id without its "copper" prefix. Every write takes its idempotency key as the last argument. Money and metres travel
// as two-decimal strings.
const BASE = '/accounting/installations';
const data = (request) => request.then((response) => response.data);
const withKey = (key) => ({ headers: { 'Idempotency-Key': key } });
const clean = (params) => Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined));
const orderId = (value) => encodeURIComponent(String(value).replace(/^ORD-/i, ''));
const get = (path, params) => data(api.get(`${BASE}${path}`, { params: clean(params) }));
const post = (path, body, key) => data(api.post(`${BASE}${path}`, body, withKey(key)));

const repository = {
  // Multipart, like the AW refund proof: file, meters, receiptAmount and the optional note.
  techRecord: (serviceOrderId, { file, meters, receiptAmount, note }, key) => {
    const form = new FormData();
    form.append('file', file); form.append('meters', String(meters)); form.append('receiptAmount', String(receiptAmount));
    if (note) form.append('note', note);
    return data(api.post(`/technician/orders/${orderId(serviceOrderId)}/copper-claims`, form,
      { headers: { 'Content-Type': undefined, 'Idempotency-Key': key } }));
  },
  techList: (serviceOrderId) => data(api.get('/technician/copper-claims', { params: clean({ orderId: serviceOrderId ? String(serviceOrderId).replace(/^ORD-/i, '') : '' }) })),
  techCancel: (claimId, body, key) => data(api.post(`/technician/copper-claims/${claimId}/cancel`, body, withKey(key))),

  // query: status (a claim status or open), contractorId, orderId, billable, billed, cursor, limit.
  claims: (query) => get('/copper-claims', query),
  claim: (claimId) => get(`/copper-claims/${claimId}`),
  // An object URL for the receipt; the caller revokes it.
  receiptUrl: async (claimId) => URL.createObjectURL(await getBlob(api, `${BASE}/copper-claims/${claimId}/receipt`)),
  cancel: (claimId, body, key) => post(`/copper-claims/${claimId}/cancel`, body, key),
  submit: (claimId, body, key) => post(`/copper-claims/${claimId}/submit`, body, key),
  decision: (claimId, body, key) => post(`/copper-claims/${claimId}/decision`, body, key),
  finalize: (claimId, body, key) => post(`/copper-claims/${claimId}/finalize`, body, key),

  invoices: (query) => get('/copper-invoices', query),
  invoice: (invoiceId) => get(`/copper-invoices/${invoiceId}`),
  invoiceCreate: (body, key) => post('/copper-invoices', body, key),
  invoiceNumber: (invoiceId, body, key) => post(`/copper-invoices/${invoiceId}/invoice-number`, body, key),
  invoiceCancel: (invoiceId, body, key) => post(`/copper-invoices/${invoiceId}/cancel`, body, key),
};

export default repository;
