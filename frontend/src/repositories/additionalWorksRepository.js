import api from '../services/api';

const compactId = id => encodeURIComponent(String(id).replace(/^ORD-/i, ''));
const payload = request => request.then(response => response.data);
const cleanFilters = filters => Object.fromEntries(Object.entries(filters || {}).filter(([, value]) => value !== '' && value !== null && value !== undefined));

async function download(path, filename, params) {
  const response = await api.get(path, { params: cleanFilters(params), responseType: 'blob' });
  const url = URL.createObjectURL(response.data);
  try {
    const link = document.createElement('a'); link.href = url; link.download = filename;
    document.body.appendChild(link); link.click(); link.remove();
  } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

const repository = {
  catalog: (includeInactive = false) => payload(api.get('/additional-works/catalog', { params: includeInactive ? { includeInactive: '1' } : {} })),
  saveCatalog: body => payload(api.put('/accounting/additional-works/catalog', body)),
  listAccounting: filters => payload(api.get('/accounting/additional-works', { params: cleanFilters(filters) })),
  listTechnician: filters => payload(api.get('/technician/additional-works', { params: cleanFilters(filters) })),
  getAccounting: id => payload(api.get(`/accounting/additional-works/${compactId(id)}`)),
  getTechnician: id => payload(api.get(`/technician/additional-works/${compactId(id)}`)),
  submit: (orderId, body, key) => payload(api.post(`/technician/orders/${compactId(orderId)}/additional-works`, body,
    { headers: { 'Idempotency-Key': key } })),
  resubmit: (id, body) => payload(api.post(`/technician/additional-works/${compactId(id)}/resubmit`, body)),
  decide: (id, body) => payload(api.post(`/accounting/additional-works/${compactId(id)}/decision`, body)),
  void: (id, body) => payload(api.post(`/accounting/additional-works/${compactId(id)}/void`, body)),
  uploadFile: (id, file, kind, key) => {
    const body = new FormData(); body.append('photo', file); body.append('kind', kind);
    return payload(api.post(`/technician/additional-works/${compactId(id)}/files`, body,
      { headers: { 'Content-Type': undefined, 'Idempotency-Key': key } }));
  },
  photoUrl: async (id, fileId) => {
    const response = await api.get(`/additional-works/${compactId(id)}/files/${compactId(fileId)}`, { responseType: 'blob' });
    return URL.createObjectURL(response.data);
  },
  download: (id, kind = 'certificate') => {
    if (!['receipt', 'certificate'].includes(kind)) throw new Error('Invalid document kind');
    return download(`/additional-works/${compactId(id)}/${kind}`, `additional-work-${compactId(id)}-${kind}.pdf`);
  },
  exportAccounting: filters => {
    const { cursorId: _cursorId, cursorSubmittedAt: _cursorSubmittedAt, limit: _limit, ...scope } = filters || {};
    return download('/accounting/additional-works/export', 'additional-works.xlsx', scope);
  },
};
export default repository;
