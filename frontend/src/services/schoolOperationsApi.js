import apiClient from './api';

export function createSchoolOperationsApi(client) {
  const path = (projectId, customer) => `${customer ? '/customer' : ''}/projects/${encodeURIComponent(projectId)}/school-operations`;
  return {
    read: (projectId, params = {}, { customer = false, signal } = {}) =>
      client.get(path(projectId, customer), { params, signal }),
    command: (projectId, payload, key) => client.post(`${path(projectId, false)}/commands`, payload, {
      headers: { 'Idempotency-Key': key },
    }),
  };
}

export const schoolOperationsApi = createSchoolOperationsApi(apiClient);
