import React, { useCallback, useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import PriceRuleForm from './PriceRuleForm';
import { BASIS_WORDS, SIDE_WORDS, WORK_WORDS, money, num, useSectionCtx, word } from './shared';

const REPRICE = { now: ['يجري التسعير الآن', 'Pricing is running now'], next_sweep: ['تُطبّق في الدورة القادمة', 'Applied in the next sweep'] };

function RuleRow({ rule, lookups, lang, readOnly, ctx, reload, onNotice }) {
  const ar = lang === 'ar';
  const act = useFinanceCommand(ctx, `rule-${rule.ruleId}`, { onApplied: () => { onNotice(''); reload(); }, onConflict: () => { ctx.setMessage(ar ? 'تغيّرت البيانات. أُعيد تحميل القائمة.' : 'The data changed. The list was reloaded.'); reload(); } });
  const send = (action) => act.run(() => ({ expectedVersion: rule.version, action }), (body, key) => repository.priceRuleAction(rule.ruleId, body, key));
  const who = rule.side === 'claim' ? (rule.customerAccountId ? lookups.accountName(rule.customerAccountId) : '—') : (rule.contractorTechnicianId ? lookups.contractorName(rule.contractorTechnicianId) : (ar ? 'كل المقاولين' : 'All contractors'));
  return (
    <tr data-testid={`rule-${rule.ruleId}`}>
      <td>{word(SIDE_WORDS, rule.side, lang)}</td><td>{word(WORK_WORDS, rule.workType, lang)}</td><td>{who}</td><td>{rule.cityCode || '—'}</td>
      <td>{word(BASIS_WORDS, rule.basis, lang)}</td><td>{money(rule.amount, lang)}</td><td>{rule.effectiveFrom}</td>
      <td>{rule.status === 'active' ? (ar ? 'فعّالة' : 'Active') : (ar ? 'متقاعدة' : 'Retired')}</td>
      <td>{rule.autoApprove ? (ar ? 'تلقائي' : 'Auto') : (ar ? 'يدوي' : 'Manual')}</td><td>{num(rule.usedCount, lang)}</td>
      <td>{!readOnly && rule.status === 'active' ? (
        <>
          <button type="button" data-action="rule-toggle-auto" disabled={act.busy} onClick={() => send(rule.autoApprove ? 'auto_approve_off' : 'auto_approve_on')}>
            {rule.autoApprove ? (ar ? 'إيقاف الاعتماد التلقائي' : 'Auto-approve off') : (ar ? 'تفعيل الاعتماد التلقائي' : 'Auto-approve on')}</button>
          <button type="button" data-action="rule-retire" disabled={act.busy} onClick={() => send('retire')}>{ar ? 'إيقاف القاعدة' : 'Retire'}</button>
        </>) : null}</td>
    </tr>
  );
}

// Price rules: the list (side and status filters, cursor paging) and the create form with preview.
export default function PriceRulesSection({ lang = 'ar', readOnly = false, lookups }) {
  const ar = lang === 'ar';
  const [filters, setFilters] = useState({ side: '', status: '', cursor: '' });
  const [state, setState] = useState({ loading: true, error: false, items: [], nextCursor: null });
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');
  const load = useCallback((f) => repository.priceRules(f).then(
    (r) => setState({ loading: false, error: false, items: r?.items || [], nextCursor: r?.nextCursor ?? null }),
    () => setState((s) => ({ ...s, loading: false, error: true }))), []);
  useEffect(() => { load(filters); }, [filters, load]);
  const reload = useCallback(() => load(filters), [filters, load]);
  const { ctx, message } = useSectionCtx(lang, reload);
  const setFilter = (name) => (event) => setFilters((f) => ({ ...f, [name]: event.target.value, cursor: '' }));
  const saved = (result) => { setNotice(word(REPRICE, result?.repriceAt, lang)); setCreating(false); reload(); };
  const filter = (name, map, all) => (
    <select name={name} value={filters[name === 'filterSide' ? 'side' : 'status']} onChange={setFilter(name === 'filterSide' ? 'side' : 'status')} aria-label={all}>
      <option value="">{all}</option>{Object.entries(map).map(([k, v]) => <option key={k} value={k}>{v[ar ? 0 : 1]}</option>)}</select>);
  return (
    <article className="panel" data-testid="section-rules">
      <div className="aw2-actions">
        {filter('filterSide', SIDE_WORDS, ar ? 'كل الجهات' : 'All sides')}
        {filter('filterStatus', { active: ['فعّالة', 'Active'], retired: ['متقاعدة', 'Retired'] }, ar ? 'كل الحالات' : 'All statuses')}
        {!readOnly ? <button type="button" onClick={() => setCreating(true)}>{ar ? 'قاعدة جديدة' : 'New rule'}</button> : null}
      </div>
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {!readOnly && creating ? <PriceRuleForm lang={lang} ctx={ctx} lookups={lookups} onSaved={saved} onCancel={() => setCreating(false)} /> : null}
      {state.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : state.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل القواعد.' : 'The rules could not be loaded.'}</p> : (
        <table>
          <thead><tr>{(ar ? ['الجهة', 'العمل', 'الطرف', 'المدينة', 'الأساس', 'المبلغ', 'من', 'الحالة', 'الاعتماد', 'المستخدمة', ''] : ['Side', 'Work', 'Party', 'City', 'Basis', 'Amount', 'From', 'Status', 'Approval', 'Used', '']).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>{state.items.map((r) => <RuleRow key={r.ruleId} rule={r} lookups={lookups} lang={lang} readOnly={readOnly} ctx={ctx} reload={reload} onNotice={setNotice} />)}</tbody>
        </table>)}
      {state.nextCursor ? <button type="button" onClick={() => setFilters((f) => ({ ...f, cursor: state.nextCursor }))}>{ar ? 'التالي' : 'Next'}</button> : null}
    </article>
  );
}
