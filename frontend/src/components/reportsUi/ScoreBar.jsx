import React from 'react';

const NAMES = {
  ar: { daily_commitment_execution: 'الالتزامات', backlog_recovery: 'المتأخر', emergency_response: 'الطارئ', carry_forward_discipline: 'انضباط الترحيل', closure_quality: 'جودة الإغلاق' },
  en: { daily_commitment_execution: 'Commitments', backlog_recovery: 'Backlog', emergency_response: 'Emergencies', carry_forward_discipline: 'Carry-forward discipline', closure_quality: 'Closure quality' },
};

export default function ScoreBar({ score = null, components = [], lang = 'ar' }) {
  const names = NAMES[lang === 'en' ? 'en' : 'ar'];
  const scored = components.filter((component) => component.status === 'scored');
  const label = `${score ?? '—'} / 100 — ${scored.map((component) => `${names[component.key] || component.key} ${component.score}`).join('، ')}`;
  return (
    <div className="r-scorebar">
      <div className="r-scorebar__track" role="img" aria-label={label}>
        {scored.map((component) => (
          <span key={component.key} className={`r-scorebar__segment r-scorebar__segment--${component.key}`}
            style={{ inlineSize: `${(component.appliedWeight * (component.score || 0)) / 100}%` }} />
        ))}
      </div>
      <ul className="r-scorebar__legend">
        {scored.map((component) => <li key={component.key}><span>{names[component.key] || component.key}</span><strong>{component.score}</strong></li>)}
      </ul>
    </div>
  );
}
