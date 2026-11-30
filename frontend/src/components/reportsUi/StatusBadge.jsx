import React from 'react';

const COPY = {
  ar: { on_track: 'على المسار', watch: 'تحت المراقبة', intervention_required: 'يحتاج تدخلًا', insufficient_data: 'بيانات غير كافية' },
  en: { on_track: 'On track', watch: 'Watch', intervention_required: 'Intervention required', insufficient_data: 'Insufficient data' },
};
const TONE = { on_track: 'ok', watch: 'watch', intervention_required: 'risk', insufficient_data: 'neutral' };
const ICON = {
  ok: 'M4 8.5l2.5 2.5L12 5.5',
  watch: 'M8 4v5M8 11.5v.5',
  risk: 'M5 5l6 6M11 5l-6 6',
  neutral: 'M4.5 8h7',
};

export default function StatusBadge({ label = 'insufficient_data', lang = 'ar' }) {
  const tone = TONE[label] || 'neutral';
  const text = (COPY[lang === 'en' ? 'en' : 'ar'])[label] || label;
  return (
    <span className={`r-badge r-badge--${tone}`}>
      <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14"><path d={ICON[tone]} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      {text}
    </span>
  );
}
