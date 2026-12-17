import api from '../services/api';

// Daftra client matching (D1). Reads Daftra only through the Worker; nothing here writes to Daftra.
const data = (request) => request.then((response) => response.data);
const withKey = (key) => ({ headers: { 'Idempotency-Key': key } });
const clean = (params) => Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined));
const repository = {
  status: () => data(api.get('/accounting/daftra/status')),
  queue: (list, cursor) => data(api.get('/accounting/daftra/matches', { params: clean({ list, cursor }) })),
  decide: (linkId, body, key) => data(api.post(`/accounting/daftra/matches/${linkId}/decision`, body, withKey(key))),
  createAccount: (daftraClientId, payload, key) => data(api.post(`/accounting/daftra/clients/${daftraClientId}/account`, { payload }, withKey(key))),
  pull: (key) => data(api.post('/accounting/daftra/pull', {}, withKey(key))),
};
export default repository;
