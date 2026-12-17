import React, { useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import AccrualList from './AccrualList';
import { REASON_WORDS, SIDE_WORDS, WORK_WORDS, num, word } from './shared';

const KIND_WORDS = {
  blocked_accruals: ['مستحقات معلّقة', 'Blocked accruals'], suggested_deductions: ['خصومات مقترحة', 'Suggested deductions'],
  unallocated_receipts: ['مقبوضات غير مخصّصة', 'Unallocated receipts'], unconfirmed_settlements: ['تسويات غير مؤكدة', 'Unconfirmed settlements'],
  pending_corrections: ['تصحيحات معلّقة', 'Pending corrections'], failed_deliveries: ['إرسالات فاشلة', 'Failed deliveries'],
};

// The six exception cards. The blocked-accruals card opens its groups (accountant only); a group opens the accrual list for that scope.
export default function ExceptionsSection({ lang = 'ar', readOnly = false, lookups }) {
  const ar = lang === 'ar';
  const [box, setBox] = useState({ loading: true, error: false, categories: [] });
  const [view, setView] = useState({ name: 'cards' });
  const [groups, setGroups] = useState({ loading: true, error: false, items: [] });
  useEffect(() => {
    let active = true;
    repository.exceptions().then((r) => { if (active) setBox({ loading: false, error: false, categories: r?.categories || [] }); },
      () => { if (active) setBox({ loading: false, error: true, categories: [] }); });
    return () => { active = false; };
  }, []);
  const openGroups = () => {
    setView({ name: 'groups' }); setGroups({ loading: true, error: false, items: [] });
    repository.exceptionGroups().then((items) => setGroups({ loading: false, error: false, items: items || [] }), () => setGroups({ loading: false, error: true, items: [] }));
  };
  if (view.name === 'list') return <AccrualList lang={lang} readOnly={readOnly} lookups={lookups} group={view.group} onBack={() => setView({ name: 'groups' })} />;
  if (view.name === 'groups') {
    return (
      <article className="panel" data-testid="exc-groups">
        <button type="button" onClick={() => setView({ name: 'cards' })}>{ar ? 'رجوع' : 'Back'}</button>
        {groups.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : groups.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل المجموعات.' : 'The groups could not be loaded.'}</p> : (
          <ul>{groups.items.map((g, i) => (
            <li key={i} data-testid="exc-group">
              {[word(SIDE_WORDS, g.side, lang), word(REASON_WORDS, g.reason, lang), word(WORK_WORDS, g.workType, lang), g.sourceKey || '—', g.cityCode || (ar ? 'بلا مدينة' : 'No city'),
                g.contractorTechnicianId ? lookups.contractorName(g.contractorTechnicianId) : null].filter(Boolean).join(' · ')}
              {' — '}{num(g.count, lang)}
              <button type="button" onClick={() => setView({ name: 'list', group: g })}>{ar ? 'فتح' : 'Open'}</button>
            </li>))}</ul>)}
      </article>
    );
  }
  if (box.loading) return <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>;
  if (box.error) return <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل الاستثناءات.' : 'The exceptions could not be loaded.'}</p>;
  return (
    <div className="aw2-stats" data-testid="section-exceptions">
      {box.categories.map((c) => (
        <article key={c.kind} className="panel" data-testid={`exc-card-${c.kind}`}>
          <h3>{word(KIND_WORDS, c.kind, lang)}</h3>
          <p className="aw2-stat-value">{num(c.count, lang)}</p>
          {c.ageDays !== null && c.ageDays !== undefined ? <p>{ar ? `منذ ${num(c.ageDays, lang)} يوم` : `${c.ageDays} day(s) ago`}</p> : null}
          {c.kind === 'blocked_accruals' && !readOnly ? <button type="button" onClick={openGroups}>{ar ? 'عرض المجموعات' : 'Show groups'}</button> : null}
        </article>))}
    </div>
  );
}
