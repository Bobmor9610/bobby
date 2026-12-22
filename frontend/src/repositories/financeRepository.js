import api from '../services/api';
import { downloadBlob, getBlob } from '../utils/awDownload';

const data = (request) => request.then((response) => response.data);
const withKey = (key) => ({ headers: { 'Idempotency-Key': key } });
const clean = (params) => Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined));
const repository = {
  customers: (q, cursor) => data(api.get('/accounting/customer-accounts', { params: clean({ q, cursor }) })),
  createCustomer: (payload, key) => data(api.post('/accounting/customer-accounts', { payload }, withKey(key))),
  updateCustomer: (accountId, expectedVersion, payload, key) => data(api.put(`/accounting/customer-accounts/${accountId}`, { expectedVersion, payload }, withKey(key))),
  saveBranch: (accountId, body, key) => data(api.post(`/accounting/customer-accounts/${accountId}/branches`, body, withKey(key))),
  statement: (accountId, branchId) => data(api.get(`/accounting/customer-accounts/${accountId}/statement`, { params: clean({ branchId }) })),
  openInvoices: (accountId) => data(api.get(`/accounting/customer-accounts/${accountId}/open-invoices`)),
  identity: (accountId) => data(api.get(`/accounting/customer-accounts/${accountId}/identity`)),
  previewIdentity: (accountId, body) => data(api.post(`/accounting/customer-accounts/${accountId}/identity/preview`, body)),
  approveIdentity: (accountId, body, key) => data(api.post(`/accounting/customer-accounts/${accountId}/identity/approve`, body, withKey(key))),
  retryIdentityWrite: (accountId, outboxId, body, key) =>
    data(api.post(`/accounting/customer-accounts/${accountId}/identity/outbox/${outboxId}/retry`, body, withKey(key))),
  bankList: (params) => data(api.get('/accounting/bank-transactions', { params: clean(params) })),
  bankCreate: (body, key) => data(api.post('/accounting/bank-transactions', body, withKey(key))),
  remittanceCandidates: (bankId) => data(api.get(`/accounting/bank-transactions/${bankId}/remittance-candidates`)),
  matchRemittance: (body, key) => data(api.post('/accounting/contractor-remittances', body, withKey(key))),
  allocate: (body, key) => data(api.post('/accounting/allocations', body, withKey(key))),
  refunds: (status, cursor) => data(api.get('/accounting/aw-refunds', { params: clean({ status, cursor }) })),
  verifyRefund: (refundId, body, key) => data(api.post(`/accounting/aw-refunds/${refundId}/verify`, body, withKey(key))),
  executeRefund: (refundId, body, key) => data(api.post(`/accounting/aw-refunds/${refundId}/execute`, body, withKey(key))),
  creditRefund: (body, key) => data(api.post('/accounting/credit-refunds', body, withKey(key))),
  payables: (params) => data(api.get('/accounting/contractor-payables', { params: clean(params) })),
  batches: (status, cursor) => data(api.get('/accounting/payout-batches', { params: clean({ status, cursor }) })),
  createBatch: (body, key) => data(api.post('/accounting/payout-batches', body, withKey(key))),
  transferBatch: (batchId, body, key) => data(api.post(`/accounting/payout-batches/${batchId}/transfer`, body, withKey(key))),
  cancelBatch: (batchId, body, key) => data(api.post(`/accounting/payout-batches/${batchId}/cancel`, body, withKey(key))),
  receivables: (params) => data(api.get('/accounting/contractor-receivables', { params: clean(params) })),
  offsetReceivable: (receivableId, body, key) => data(api.post(`/accounting/contractor-receivables/${receivableId}/offsets`, body, withKey(key))),
  contractorStatement: (contractorId) => data(api.get(`/accounting/contractors/${contractorId}/statement`)),
  uploadEvidence: (purpose, file, key) => {
    const form = new FormData(); form.append('file', file);
    return data(api.post('/accounting/finance-files', form, { params: { purpose }, headers: { 'Content-Type': undefined, 'Idempotency-Key': key } }));
  },
  // The caller owns the returned object URL and must call URL.revokeObjectURL(url) when done.
  fileUrl: async (fileId) => URL.createObjectURL(await getBlob(api, `/accounting/finance-files/${fileId}`)),
  report: (name, params) => data(api.get(`/accounting/aw-reports/${name}`, { params: clean(params) })),
  downloadReport: (name, params) => downloadBlob(api, `/accounting/aw-reports/${name}.xlsx`, `${name}.xlsx`, { params: clean(params) }),
  supplierProfile: () => data(api.get('/admin/finance/supplier-profile')),
  saveSupplierProfile: (body, key) => data(api.post('/admin/finance/supplier-profile', body, withKey(key))),
  settings: () => data(api.get('/admin/finance/settings')),
  saveSettings: (body, key) => data(api.post('/admin/finance/settings', body, withKey(key))),
};
export default repository;
