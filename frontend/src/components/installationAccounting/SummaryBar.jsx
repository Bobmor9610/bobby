import React, { useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import { riyadhToday } from '../../utils/riyadhDate';
import { money, num } from './shared';

// YYYY-MM-DD minus whole days, by UTC calendar arithmetic (the text is already a Riyadh calendar day).
const daysBefore = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// The periodic summary above every section: amounts for the range, bank coverage and gaps, and the oldest exception.
export default function SummaryBar({ lang = 'ar' }) {
  const ar = lang === 'ar';
  const [state, setState] = useState({ loading: true, error: false, summary: null });
  const [range, setRange] = useState(() => { const to = riyadhToday(); return { from: daysBefore(to, 6), to }; });
  const valid = DATE.test(range.from) && DATE.test(range.to) && range.from <= range.to;
  useEffect(() => {
    if (!valid) return undefined;
    let active = true;
    setState((s) => ({ ...s, loading: s.summary === null }));
    repository.summary({ from: range.from, to: range.to }).then(
      (summary) => { if (active) setState({ loading: false, error: false, summary }); },
      () => { if (active) setState({ loading: false, error: true, summary: null }); },
    );
    return () => { active = false; };
  }, [range, valid]);
  const chooser = (
    <div className="aw2-actions">
      <label className="aw2-field"><span>{ar ? 'من' : 'From'}</span>
        <input name="summaryFrom" type="date" value={range.from} max={range.to} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} /></label>
      <label className="aw2-field"><span>{ar ? 'إلى' : 'To'}</span>
        <input name="summaryTo" type="date" value={range.to} min={range.from} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} /></label>
    </div>);
  if (state.loading) return <>{chooser}<p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p></>;
  if (state.error || !state.summary) return <>{chooser}<p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل الملخص.' : 'The summary could not be loaded.'}</p></>;
  const s = state.summary;
  const bank = s.bank || {};
  const gaps = bank.gaps || [];
  const mismatches = bank.mismatches || [];
  const cell = (label, value, testId) => <div className="aw2-stat"><dt>{label}</dt><dd data-testid={testId}>{value}</dd></div>;
  return (
    <article className="panel installation-summary" aria-label={ar ? 'ملخص الفترة' : 'Period summary'}>
      {chooser}
      <p>{ar ? 'الفترة' : 'Period'}: {s.from} — {s.to}</p>
      <dl className="aw2-stats">
        {cell(ar ? 'المطالَب به' : 'Claimed', money(s.claimed, lang), 'sum-claimed')}
        {cell(ar ? 'المحصّل' : 'Collected', money(s.collected, lang), 'sum-collected')}
        {cell(ar ? 'المدفوع للمقاولين' : 'Paid', money(s.paid, lang), 'sum-paid')}
        {cell(ar ? 'الخصومات' : 'Deducted', money(s.deducted, lang), 'sum-deducted')}
        {cell(ar ? 'غير مخصّص' : 'Unallocated', money(s.unallocated, lang), 'sum-unallocated')}
        {cell(ar ? 'تغطية كشف البنك' : 'Bank coverage', bank.coveredFrom ? `${bank.coveredFrom} — ${bank.coveredTo}` : (ar ? 'لا يوجد كشف' : 'No statement'), 'sum-coverage')}
        {cell(ar ? 'فجوات الكشف' : 'Statement gaps', num(gaps.length, lang), 'sum-gaps')}
        {cell(ar ? 'أقدم استثناء (أيام)' : 'Oldest exception (days)', num(s.oldestExceptionAgeDays, lang), 'sum-oldest')}
      </dl>
      {gaps.length ? <ul data-testid="sum-gap-list">{gaps.map((g) => <li key={`${g.from}-${g.to}`}>{ar ? 'فجوة' : 'Gap'}: {g.from} — {g.to}</li>)}</ul> : null}
      {mismatches.length ? <ul data-testid="sum-mismatch-list">{mismatches.map((m) => (
        <li key={m.importId}>{ar ? 'عدم تطابق الرصيد حتى' : 'Balance mismatch up to'} {m.periodTo}: {money(m.difference, lang)}</li>))}</ul> : null}
    </article>
  );
}
