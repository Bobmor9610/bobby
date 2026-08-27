export function getTechnicianClosureAction(order = {}) {
  const safeOrder = order && typeof order === 'object' ? order : {};
  const status = String(safeOrder.status || '').trim();
  const closureStatus = String(safeOrder.zamilClosureStatus || '').trim();

  if (status === 'completed' || ['closed', 'completed'].includes(closureStatus)) {
    return 'closed';
  }
  if (['canceled', 'suspended'].includes(status)) {
    return 'unavailable';
  }
  if (String(safeOrder.closurePolicy || '').trim() === 'internal_direct') {
    return 'direct';
  }
  if (['requested', 'otp_submitted'].includes(closureStatus)) {
    return 'otp';
  }
  return 'request';
}

export const isProviderOtpOrder = (order = {}) => String(order?.closurePolicy || '').trim() !== 'internal_direct';

export const normalizeTechnicianOtp = (value) => String(value || '').replace(/\s+/g, '').trim();

export const isTechnicianOtpValid = (value) => /^\d{4,8}$/.test(normalizeTechnicianOtp(value));

export function classifyTechnicianClosureError(error, fallbackMessage = '') {
  const data = error?.response?.data || {};
  return {
    outcomeUnknown: data.outcomeUnknown === true,
    message: String(data.message || error?.message || fallbackMessage || '').trim(),
  };
}
