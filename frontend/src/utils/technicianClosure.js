export function getTechnicianClosureAction(order = {}) {
  const status = String(order.status || '').trim();
  const closureStatus = String(order.zamilClosureStatus || '').trim();

  if (status === 'completed' || ['closed', 'completed'].includes(closureStatus)) {
    return 'closed';
  }
  if (['canceled', 'suspended'].includes(status)) {
    return 'unavailable';
  }
  if (['requested', 'otp_submitted'].includes(closureStatus)) {
    return 'otp';
  }
  return 'request';
}

export const normalizeTechnicianOtp = (value) => String(value || '').replace(/\s+/g, '').trim();

export const isTechnicianOtpValid = (value) => /^\d{4,8}$/.test(normalizeTechnicianOtp(value));

export function classifyTechnicianClosureError(error, fallbackMessage = '') {
  const data = error?.response?.data || {};
  return {
    outcomeUnknown: data.outcomeUnknown === true,
    message: String(data.message || error?.message || fallbackMessage || '').trim(),
  };
}
