const clampInteger = (value, fallback, minimum, maximum) => {
  const parsed = Number.parseInt(value, 10);
  return Math.min(maximum, Math.max(minimum, Number.isFinite(parsed) ? parsed : fallback));
};

export const buildTechnicianWorkspaceRequestParams = (params = {}) => {
  const request = {
    page: clampInteger(params.page, 1, 1, 10000),
    pageSize: clampInteger(params.pageSize, 100, 1, 100),
  };
  const dateFrom = String(params.dateFrom || '').slice(0, 10);
  const dateTo = String(params.dateTo || '').slice(0, 10);
  const status = String(params.status || '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => /^[a-z0-9_-]+$/i.test(value))
    .slice(0, 12)
    .join(',');
  if (dateFrom) request.dateFrom = dateFrom;
  if (dateTo) request.dateTo = dateTo;
  if (status) request.status = status;
  const workQueue = String(params.workQueue || '').trim().toLowerCase();
  if (['follow-up', 'returns'].includes(workQueue)) request.workQueue = workQueue;
  const operationalDate = String(params.operationalDate || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(operationalDate)) request.operationalDate = operationalDate;
  if (params.includeCompleted === true) request.includeCompleted = true;
  if (params.completedLimit !== undefined) {
    request.completedLimit = clampInteger(params.completedLimit, 50, 1, 100);
  }
  return request;
};
