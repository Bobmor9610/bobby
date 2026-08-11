import {
  createDefaultOrderDateRange,
  startOfOrderWeek,
  validateOrderDateRange,
} from './orderDateRange';

describe('order date range', () => {
  it('starts the default range on Monday and ends after seven days', () => {
    expect(startOfOrderWeek('2026-08-11')).toBe('2026-08-10');
    expect(createDefaultOrderDateRange('2026-08-11')).toEqual({
      from: '2026-08-10',
      to: '2026-08-16',
    });
  });

  it('accepts inclusive ranges up to 90 days', () => {
    expect(validateOrderDateRange('2026-01-01', '2026-03-31')).toEqual({
      valid: true,
      reason: '',
      days: 90,
    });
  });

  it('rejects reversed and oversized ranges', () => {
    expect(validateOrderDateRange('2026-08-11', '2026-08-10').reason).toBe('reversed');
    expect(validateOrderDateRange('2026-01-01', '2026-04-01').reason).toBe('too_long');
  });
});
