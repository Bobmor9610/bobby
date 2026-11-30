import {
  buildExcelIssuesToast,
  customerActionLabel,
  dashboardAnalyticsCopy,
  deliveryLabel,
  priorityLabel,
} from './dashboardLabels';

describe('dashboard labels', () => {
  it('keeps analytics translation keys aligned', () => {
    expect(Object.keys(dashboardAnalyticsCopy.ar).sort()).toEqual(Object.keys(dashboardAnalyticsCopy.en).sort());
  });
  it('returns localized option and customer action labels', () => {
    expect(priorityLabel('urgent', 'ar')).toBe('عاجلة');
    expect(deliveryLabel('standard', 'en')).toBe('Standard delivery');
    expect(customerActionLabel('cancel_requested', 'ar')).toBe('طلب إلغاء');
    expect(customerActionLabel('defer_requested', 'ar')).toBe('العميل طلب التأجيل');
    expect(customerActionLabel('defer_requested', 'en')).toBe('Customer asked to defer');
  });

  it('formats Excel issues in the requested language', () => {
    const issues = [
      { rowNumber: 2, field: 'SO ID', reason: 'Required' },
      { rowNumber: 3, reason: 'Invalid' },
    ];
    expect(buildExcelIssuesToast(issues, 'en', 1)).toContain('Row 2');
    expect(buildExcelIssuesToast(issues, 'en', 1)).toContain('1 more rows');
    expect(buildExcelIssuesToast(issues, 'ar', 1)).toContain('الصف 2');
  });
});
