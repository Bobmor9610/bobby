import React, { useCallback, useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { moneyField } from '../awFinance/settlementShared';
import PriceRuleForm from './PriceRuleForm';
import { BASIS_WORDS, REASON_WORDS, REPRICE_WORDS, SIDE_WORDS, WORK_WORDS, money, num, useSectionCtx, word } from './shared';

// Open accruals of one exception group (or of the suggested ones), with the fixes: a price rule, a manual price, an entity link, and bulk approval.
const SKIP_WORDS = { INST_VERSION_CONFLICT: ['تغيّر السجل', 'The record changed'], INST_ACCRUAL_NOT_FOUND: ['غير موجود', 'Not found'], INST_ACCRUAL_NOT_PRICEABLE: ['لم يعد مقترحًا', 'No longer suggested'] };

export default function AccrualList({ lang = 'ar', readOnly = false, lookups, group, onBack }) {
  const ar = lang === 'ar';
  const [status, setStatus] = useState(group.status || 'blocked');
  const [cursor, setCursor] = useState('');
  const [state, setState] = useState({ loading: true, error: false, items: [], nextCursor: null });
  const [selected, setSelected] = useState([]);
  const [panel, setPanel] = useState(null); // { kind: 'rule' | 'manual' | 'entity', row? }
  const [result, setResult] = useState(null);
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({ amount: '', basis: 'per_unit', reason: '', account: '' });
  const query = { side: group.side, reason: status === 'blocked' ? group.reason : undefined, workType: group.workType, sourceKey: group.sourceKey,
    cityCode: group.cityCode ?? '', contractorId: group.contractorTechnicianId ?? undefined, status, cursor: cursor || undefined, limit: 500 };
  const queryKey = JSON.stringify(query);
  const load = useCallback(() => repository.accruals(JSON.parse(queryKey)).then(
    (r) => setState({ loading: false, error: false, items: r?.items || [], nextCursor: r?.nextCursor ?? null }),
    () => setState((s) => ({ ...s, loading: false, error: true }))), [queryKey]);
  useEffect(() => { setSelected([]); load(); }, [load]);
  const { ctx, message } = useSectionCtx(lang, load);
  const closeAndReload = () => { setPanel(null); load(); };
  const manual = useFinanceCommand(ctx, 'manual-price', { onApplied: closeAndReload });
  const entity = useFinanceCommand(ctx, 'entity-source', { onApplied: closeAndReload });
  const approve = useFinanceCommand(ctx, 'bulk-approve', { onApplied: (r) => { setResult(r); setSelected([]); load(); } });
  const rows = state.items;
  const open = (next) => { manual.touch(); entity.touch(); setForm({ amount: '', basis: 'per_unit', reason: '', account: '' }); setPanel(next); };
  const edit = (name) => (e) => { manual.touch(); entity.touch(); setForm((f) => ({ ...f, [name]: e.target.value })); };
  const amount = moneyField(form.amount, { ar });
  const accounts = new Set(rows.map((r) => r.customerAccountId).filter((x) => x !== null && x !== undefined));
  const ruleInitial = { side: group.side, workType: group.workType, cityCode: group.cityCode || '',
    ...(group.side === 'pay' && group.contractorTechnicianId ? { contractorTechnicianId: String(group.contractorTechnicianId) } : {}),
    ...(group.side === 'claim' && accounts.size === 1 ? { customerAccountId: String([...accounts][0]) } : {}) };
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const bulk = status === 'suggested' && !readOnly;
  const reasonWord = (reason) => word(REASON_WORDS, reason, lang);
  return (
    <section data-testid="accrual-list">
      <div className="aw2-actions">
        <button type="button" onClick={onBack}>{ar ? 'رجوع' : 'Back'}</button>
        <select name="accrualStatus" value={status} aria-label={ar ? 'الحالة' : 'Status'} onChange={(e) => { setStatus(e.target.value); setCursor(''); }}>
          <option value="blocked">{ar ? 'معلّقة' : 'Blocked'}</option><option value="suggested">{ar ? 'مقترحة' : 'Suggested'}</option></select>
        {!readOnly && group.side && group.workType ? <button type="button" onClick={() => open({ kind: 'rule' })}>{ar ? 'إنشاء قاعدة سعر' : 'Create price rule'}</button> : null}
        {bulk ? <button type="button" disabled={!selected.length || approve.busy}
          onClick={() => approve.run(() => rows.filter((r) => selected.includes(r.accrualId)).map((r) => ({ id: r.accrualId, version: r.version })), (items, key) => repository.accrualsApprove(items, key))}>
          {ar ? 'اعتماد المحدد' : 'Approve selected'}</button> : null}
      </div>
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {result ? (
        <div data-testid="approve-result" role="status">
          <p>{ar ? `اعتُمد ${num(result.approved, lang)}` : `Approved ${result.approved}`}</p>
          {(result.skipped || []).length ? <ul>{result.skipped.map((s) => <li key={s.id}>{`#${num(s.id, lang)} — ${word(SKIP_WORDS, s.reason, lang)}`}</li>)}</ul> : null}
        </div>) : null}
      {!readOnly && panel?.kind === 'rule' ? <PriceRuleForm lang={lang} ctx={ctx} lookups={lookups} initial={ruleInitial} onSaved={(saved) => { setNotice(word(REPRICE_WORDS, saved?.repriceAt, lang)); closeAndReload(); }} onCancel={() => setPanel(null)} /> : null}
      {!readOnly && panel?.kind === 'manual' ? (
        <form className="panel" data-form="manual-price" onSubmit={(e) => e.preventDefault()}>
          <h3>{ar ? 'تسعير يدوي' : 'Manual price'} #{num(panel.row.accrualId, lang)}</h3>
          <label className="aw2-field"><span>{ar ? 'المبلغ' : 'Amount'}</span><input name="amount" inputMode="decimal" value={form.amount} onChange={edit('amount')} /></label>
          <label className="aw2-field"><span>{ar ? 'الأساس' : 'Basis'}</span><select name="basis" value={form.basis} onChange={edit('basis')}>
            {Object.keys(BASIS_WORDS).map((k) => <option key={k} value={k}>{word(BASIS_WORDS, k, lang)}</option>)}</select></label>
          <label className="aw2-field"><span>{ar ? 'السبب' : 'Reason'}</span><textarea name="reason" value={form.reason} onChange={edit('reason')} /></label>
          {form.amount && amount.error ? <p role="alert" className="aw2-error">{amount.error}</p> : null}
          <button type="button" data-action="manual-price-submit" disabled={Boolean(amount.error) || form.reason.trim().length < 3 || manual.busy}
            onClick={() => manual.run(() => ({ expectedVersion: panel.row.version, basis: form.basis, amount: amount.value, reason: form.reason.trim() }),
              (body, key) => repository.accrualManualPrice(panel.row.accrualId, body, key))}>{ar ? 'حفظ السعر' : 'Save price'}</button>
          <button type="button" onClick={() => setPanel(null)}>{ar ? 'إغلاق' : 'Close'}</button>
        </form>) : null}
      {!readOnly && panel?.kind === 'entity' ? (
        <form className="panel" data-form="entity-source" onSubmit={(e) => e.preventDefault()}>
          <h3>{ar ? 'ربط الجهة' : 'Link entity'}: {panel.row.sourceKey}</h3>
          <label className="aw2-field"><span>{ar ? 'العميل' : 'Account'}</span><select name="mapAccount" value={form.account} onChange={edit('account')}>
            <option value="">—</option>{(lookups?.accounts || []).map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}</select></label>
          <button type="button" data-action="entity-submit" disabled={!form.account || entity.busy}
            onClick={() => entity.run(() => ({ sourceKey: panel.row.sourceKey, customerAccountId: Number(form.account) }), (body, key) => repository.entitySourceSave(body, key))}>{ar ? 'حفظ الربط' : 'Save link'}</button>
          <button type="button" onClick={() => setPanel(null)}>{ar ? 'إغلاق' : 'Close'}</button>
        </form>) : null}
      {state.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : state.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل المستحقات.' : 'The accruals could not be loaded.'}</p> : (
        <table>
          <thead><tr>
            <th>{bulk ? <input type="checkbox" data-action="select-all" aria-label={ar ? 'تحديد الكل' : 'Select all'} checked={rows.length > 0 && selected.length === rows.length}
              onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.accrualId) : [])} /> : null}</th>
            {(ar ? ['الطلب', 'التاريخ', 'الجهة', 'العمل', 'الكمية', 'المبلغ', 'السبب', ''] : ['Order', 'Date', 'Side', 'Work', 'Qty', 'Amount', 'Reason', '']).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.accrualId} data-testid={`accrual-row-${r.accrualId}`}>
              <td>{bulk ? <input type="checkbox" checked={selected.includes(r.accrualId)} onChange={() => toggle(r.accrualId)} aria-label={`#${r.accrualId}`} /> : null}</td>
              <td>{r.orderReference}</td><td>{r.executionDate}</td><td>{word(SIDE_WORDS, r.side, lang)}</td><td>{word(WORK_WORDS, r.workType, lang)}</td>
              <td>{num(r.quantity, lang)}</td><td>{r.amount ? money(r.amount, lang) : '—'}</td><td>{r.blockReason ? reasonWord(r.blockReason) : '—'}</td>
              <td>{!readOnly ? (
                <>
                  <button type="button" data-action="manual-price" onClick={() => open({ kind: 'manual', row: r })}>{ar ? 'تسعير يدوي' : 'Manual price'}</button>
                  {r.blockReason === 'ENTITY_UNMAPPED' ? <button type="button" onClick={() => open({ kind: 'entity', row: r })}>{ar ? 'ربط الجهة' : 'Link entity'}</button> : null}
                </>) : null}</td>
            </tr>))}</tbody>
        </table>)}
      {state.nextCursor ? <button type="button" onClick={() => setCursor(state.nextCursor)}>{ar ? 'التالي' : 'Next'}</button> : null}
    </section>
  );
}
