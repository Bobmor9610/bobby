import React from 'react';

const WIDTH = 96;
const HEIGHT = 28;

export default function Sparkline({ points = [], lang = 'ar' }) {
  const scored = points.map((point, index) => ({ ...point, index })).filter((point) => point.source !== 'unavailable' && Number.isFinite(point.score));
  const step = points.length > 1 ? WIDTH / (points.length - 1) : 0;
  const x = (index) => (lang === 'ar' ? WIDTH - index * step : index * step);
  const y = (score) => HEIGHT - 3 - (Math.max(0, Math.min(100, score)) / 100) * (HEIGHT - 6);
  const label = scored.length
    ? `${lang === 'ar' ? 'الدرجات' : 'Scores'}: ${scored.map((point) => point.score).join(', ')}`
    : (lang === 'ar' ? 'لا يوجد تاريخ كافٍ' : 'Insufficient history');
  if (!scored.length) return <span className="r-sparkline-empty">{label}</span>;
  const runs = [];
  scored.forEach((point) => {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1].index === point.index - 1) last.push(point);
    else runs.push([point]);
  });
  return (
    <svg className="r-sparkline" viewBox={`-3 0 ${WIDTH + 6} ${HEIGHT}`} width={WIDTH} height={HEIGHT} role="img" aria-label={label}>
      {runs.filter((run) => run.length > 1).map((run) => (
        <polyline key={run[0].index} fill="none" stroke="currentColor" strokeWidth="1.5" points={run.map((point) => `${x(point.index)},${y(point.score)}`).join(' ')} />
      ))}
      {scored.map((point) => (
        <circle key={point.operationalDate} data-source={point.source} cx={x(point.index)} cy={y(point.score)} r="2.5"
          fill={point.source === 'snapshot' ? 'currentColor' : 'var(--r-surface-1)'} stroke="currentColor" strokeWidth="1.5" />
      ))}
    </svg>
  );
}
