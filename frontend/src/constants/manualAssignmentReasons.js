// Stable reason text is persisted in the existing assignment audit contract.
const reasons = [
  ['موازنة الأحمال بين فرق العمل', 'Balance team workloads'],
  ['تغطية غياب أو عدم توفر الفريق', 'Cover an absent or unavailable team'],
  ['ملاءمة تخصص الفريق لطبيعة الطلب', 'Match team expertise to the task'],
  ['مراعاة موعد العميل المتفق عليه', 'Meet the agreed customer appointment'],
  ['تصحيح تعيين سابق للطلب', 'Correct a previous assignment'],
  ['إلغاء التعيين لإعادة التخطيط', 'Unassign for replanning'],
];

export const getManualAssignmentReasonOptions = (lang = 'ar') => reasons.map(([value, english]) => ({
  value, label: lang === 'ar' ? value : english,
}));

export const getManualAssignmentReasonPlaceholder = (lang = 'ar') =>
  lang === 'ar' ? 'اختر سبب الإسناد اليدوي' : 'Select a manual assignment reason';
