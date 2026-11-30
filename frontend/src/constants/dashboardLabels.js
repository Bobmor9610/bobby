export const priorityOptions = [
  { value: 'normal', ar: 'عادية', en: 'Normal' },
  { value: 'high', ar: 'عالية', en: 'High' },
  { value: 'urgent', ar: 'عاجلة', en: 'Urgent' },
];

export const deliveryOptions = [
  { value: 'none', ar: 'بدون توصيل', en: 'No delivery' },
  { value: 'standard', ar: 'توصيل عادي', en: 'Standard delivery' },
  { value: 'express_24h', ar: 'توصيل سريع خلال 24 ساعة', en: 'Fast delivery within 24 hours' },
];

export const inlineStatusOptions = [
  { value: 'completed', ar: 'مكتمل', en: 'Completed' },
  { value: 'rescheduled', ar: 'أعيدت جدولته', en: 'Rescheduled' },
];

export const dashboardAnalyticsCopy = {
  ar: {
    spotlight: 'المشهد التشغيلي', spotlightText: 'ملخص تحليلي سريع يوضح ضغط الطلبات وعدد الأجهزة ومهام اليوم والغد وترتيب المدن قبل النزول للتفاصيل.',
    today: 'مهام اليوم', tomorrow: 'مهام الغد', cityLoad: 'ترتيب المدن', activeOrders: 'طلبات نشطة', totalDevices: 'إجمالي الأجهزة',
    dueToday: 'مرتبطة بتاريخ اليوم', dueTomorrow: 'مرتبطة بتاريخ الغد', urgent: 'عاجلة أو بها توصيل', archive: 'مكتمل أو ملغي',
    openTasks: 'المتبقي لليوم', endOfDay: 'تقرير نهاية اليوم', endOfDayHint: 'نقطة واحدة للوصول إلى تقرير اليوم وإغلاقه بشكل منظم.',
    printOwner: 'الطباعة متاحة لهذا الحساب', restricted: 'طباعة تقارير اليوم محصورة بالحساب المعتمد.', devices: 'الأجهزة', active: 'نشطة',
    noToday: 'لا توجد مهام مرتبطة بتاريخ اليوم الحالي.', noTomorrow: 'لا توجد مهام مرتبطة بتاريخ الغد.', openBoard: 'فتح لوحة المهام',
  },
  en: {
    spotlight: 'Operational snapshot', spotlightText: 'A concise analytical view of order pressure, devices, today and tomorrow tasks, and city load.',
    today: 'Today tasks', tomorrow: 'Tomorrow tasks', cityLoad: 'City ranking', activeOrders: 'Active orders', totalDevices: 'Total devices',
    dueToday: 'Linked to today', dueTomorrow: 'Linked to tomorrow', urgent: 'Urgent or delivery', archive: 'Completed or canceled',
    openTasks: 'Still open today', endOfDay: 'End-of-day report', endOfDayHint: 'One clear route for day reporting and orderly closure.',
    printOwner: 'Printing is enabled for this account', restricted: 'Daily report printing is limited to the approved account.', devices: 'Devices', active: 'Active',
    noToday: 'No tasks are linked to the active day.', noTomorrow: 'No tasks are linked to tomorrow yet.', openBoard: 'Open tasks board',
  },
};

const customerActionLabels = {
  none: { ar: 'لا يوجد إجراء خاص', en: 'No special action' },
  reschedule_requested: { ar: 'طلب إعادة جدولة', en: 'Reschedule requested' },
  cancel_requested: { ar: 'طلب إلغاء', en: 'Cancel requested' },
  defer_requested: { ar: 'العميل طلب التأجيل', en: 'Customer asked to defer' },
};

const optionLabel = (options, value, lang) => options.find((item) => item.value === value)?.[lang] || value;

export const priorityLabel = (value, lang) => optionLabel(priorityOptions, value, lang);
export const deliveryLabel = (value, lang) => optionLabel(deliveryOptions, value, lang);
export const customerActionLabel = (value, lang) => customerActionLabels[value]?.[lang] || value;

export const formatExcelIssueLine = (issue, lang) => {
  const labels = lang === 'ar' ? { row: 'الصف', field: 'الحقل' } : { row: 'Row', field: 'Field' };
  const parts = [`${labels.row} ${issue?.rowNumber || '—'}`];
  if (issue?.sheetName) parts.push(issue.sheetName);
  if (issue?.field) parts.push(`${labels.field}: ${issue.field}`);
  if (issue?.reason) parts.push(issue.reason);
  return parts.join(' - ');
};

export const buildExcelIssuesToast = (issues = [], lang = 'ar', limit = 3) => {
  const visible = (Array.isArray(issues) ? issues : []).slice(0, limit).map((issue) => formatExcelIssueLine(issue, lang));
  if (!visible.length) return '';
  const remaining = Math.max(0, (issues?.length || 0) - visible.length);
  if (!remaining) return visible.join('\n');
  const suffix = lang === 'ar' ? `و${remaining} صفوف أخرى بها مشاكل` : `and ${remaining} more rows with issues`;
  return `${visible.join('\n')}\n${suffix}`;
};
