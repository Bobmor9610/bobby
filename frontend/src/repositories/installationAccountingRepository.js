import api from '../services/api';

// Installation accounting (phase 6). One function per Worker handler key in edge-api/src/services/installationRoutes.js.
// Every write takes its idempotency key as the last argument. Money travels as two-decimal strings.
const BASE = '/accounting/installations';
const data = (request) => request.then((response) => response.data);
const withKey = (key) => ({ headers: { 'Idempotency-Key': key } });
const clean = (params) => Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined));
const get = (path, params) => data(api.get(`${BASE}${path}`, { params: clean(params) }));
const post = (path, body, key) => data(api.post(`${BASE}${path}`, body, withKey(key)));

const repository = {
  lookups: () => get('/lookups'),
  summary: ({ from, to } = {}) => get('/summary', { from, to }),
  exceptions: () => get('/exceptions'),
  exceptionGroups: () => get('/exception-groups'),
  // query: side, status, reason, workType, sourceKey, contractorId, cursor, limit. cityCode may be '' (accruals without a city).
  accruals: (query = {}) => {
    const { cityCode, ...rest } = query;
    return data(api.get(`${BASE}/accruals`, { params: { ...clean(rest), ...(cityCode === undefined || cityCode === null ? {} : { cityCode }) } }));
  },
  accrualsApprove: (items, key) => post('/accruals/approve', { items }, key),
  accrualManualPrice: (accrualId, body, key) => post(`/accruals/${accrualId}/manual-price`, body, key),
  accrualReleasePay: (accrualId, body, key) => post(`/accruals/${accrualId}/release-pay`, body, key),

  priceRules: (query) => get('/price-rules', query),
  priceRulePreview: (rule) => data(api.post(`${BASE}/price-rules/preview`, { rule })),
  priceRuleCreate: (rule, key) => post('/price-rules', { rule }, key),
  priceRuleAction: (ruleId, body, key) => post(`/price-rules/${ruleId}/actions`, body, key),
  entitySourceSave: (body, key) => post('/entity-sources', body, key),
  settings: () => get('/settings'),
  settingsSave: (body, key) => data(api.put(`${BASE}/settings`, body, withKey(key))),

  claims: () => get('/claims'),
  claim: (statementId, query) => get(`/claims/${statementId}`, query),
  claimCollection: (statementId) => get(`/claims/${statementId}/collection`),
  claimCycle: (accountId, body, key) => post(`/claims/accounts/${accountId}/cycle`, body, key),
  claimIssue: (statementId, body, key) => post(`/claims/${statementId}/issue`, body, key),
  claimCorrection: (statementId, body, key) => post(`/claims/${statementId}/correction`, body, key),
  claimInvoice: (statementId, body, key) => post(`/claims/${statementId}/invoice`, body, key),
  claimDelivery: (statementId, body, key) => post(`/claims/${statementId}/delivery`, body, key),
  claimLineAdjustment: (lineId, body, key) => post(`/claim-lines/${lineId}/adjustments`, body, key),

  bankImports: (query) => get('/bank/imports', query),
  // The raw CSV file is the body; the preview writes nothing and needs no key.
  bankImportPreview: (file, { profileId } = {}) => data(api.post(`${BASE}/bank/imports/preview`, file,
    { params: clean({ profileId, fileName: file?.name }), headers: { 'Content-Type': 'text/csv' } })),
  bankImport: (file, { profileId } = {}, key) => data(api.post(`${BASE}/bank/imports`, file,
    { params: clean({ profileId, fileName: file?.name }), headers: { 'Content-Type': 'text/csv', 'Idempotency-Key': key } })),
  bankProfileSave: (body, key) => post('/bank/profiles', body, key),
  bankReceipts: (query) => get('/bank/receipts', query),
  bankReceiptSuggestions: (transactionId) => get(`/bank/receipts/${transactionId}/suggestions`),
  bankAssign: (transactionId, body, key) => post(`/bank/transactions/${transactionId}/assign`, body, key),
  bankAllocate: (transactionId, body, key) => post(`/bank/transactions/${transactionId}/allocate`, body, key),

  settlements: () => get('/settlements'),
  settlement: (settlementId) => get(`/settlements/${settlementId}`),
  contractorPay: (contractorId, query) => get(`/contractors/${contractorId}/pay`, query),
  settlementCycle: (contractorId, body, key) => post(`/settlements/contractors/${contractorId}/cycle`, body, key),
  settlementReserve: (settlementId, body, key) => post(`/settlements/${settlementId}/reserve`, body, key),
  settlementConfirm: (settlementId, body, key) => post(`/settlements/${settlementId}/confirm`, body, key),
  settlementCancel: (settlementId, body, key) => post(`/settlements/${settlementId}/cancel`, body, key),
  deductionCreate: (body, key) => post('/deductions', body, key),
  deductionDecision: (deductionId, body, key) => post(`/deductions/${deductionId}/decision`, body, key),
  deductionAdjust: (deductionId, body, key) => post(`/deductions/${deductionId}/adjust`, body, key),
};

// Names used in the plan; they point at the handler-key functions above.
repository.approveAccruals = repository.accrualsApprove;
repository.previewPriceRule = repository.priceRulePreview;
repository.createPriceRule = repository.priceRuleCreate;
repository.importStatement = repository.bankImport;

export default repository;
