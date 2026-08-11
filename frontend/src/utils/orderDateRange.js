export const MAX_ORDER_DATE_RANGE_DAYS = 90;

export const isOrderDateString = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '').trim());

export const shiftOrderDate = (value, amount) => {
  const source = isOrderDateString(value) ? value : new Date().toISOString().slice(0, 10);
  const date = new Date(`${source}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
};

export const startOfOrderWeek = (value) => {
  const source = isOrderDateString(value) ? value : new Date().toISOString().slice(0, 10);
  const date = new Date(`${source}T12:00:00Z`);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday);
  return date.toISOString().slice(0, 10);
};

export const createDefaultOrderDateRange = (operationalDate) => {
  const from = startOfOrderWeek(operationalDate);
  return { from, to: shiftOrderDate(from, 6) };
};

export const validateOrderDateRange = (from, to, maxDays = MAX_ORDER_DATE_RANGE_DAYS) => {
  if (!isOrderDateString(from) || !isOrderDateString(to)) {
    return { valid: false, reason: 'invalid', days: 0 };
  }
  if (to < from) {
    return { valid: false, reason: 'reversed', days: 0 };
  }

  const startTime = Date.parse(`${from}T00:00:00Z`);
  const endTime = Date.parse(`${to}T00:00:00Z`);
  const days = Math.floor((endTime - startTime) / 86400000) + 1;
  if (days > maxDays) {
    return { valid: false, reason: 'too_long', days };
  }
  return { valid: true, reason: '', days };
};
