export function getTechnicianClosureAction(order = {}) {
  const safeOrder = order && typeof order === 'object' ? order : {};
  const status = String(safeOrder.status || '').trim();
  const closureStatus = String(safeOrder.zamilClosureStatus || '').trim();

  if (['closed', 'completed'].includes(closureStatus)) {
    return 'closed';
  }
  const directPolicy = String(safeOrder.closurePolicy || '').trim() === 'internal_direct';
  // A sync may have marked the order completed while Zamil still waits for the OTP;
  // the server reconciles if Zamil already completed it.
  if (!directPolicy && !['canceled', 'suspended'].includes(status) && ['requested', 'otp_submitted'].includes(closureStatus)) {
    return 'otp';
  }
  if (status === 'completed') {
    return 'closed';
  }
  if (['canceled', 'suspended'].includes(status)) {
    return 'unavailable';
  }
  // A customer-paid order is not completed before payment (see usePaidOrderStates).
  if (safeOrder.paymentPending) {
    return 'awaiting_payment';
  }
  if (directPolicy) {
    return 'direct';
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
