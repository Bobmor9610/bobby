import React, { useCallback, useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { moneyField } from '../awFinance/settlementShared';
import { money, useSectionCtx, word } from './shared';

const STATUS_WORDS = { suggested: ['مقترح', 'Suggested'], approved: ['معتمد', 'Approved'], dismissed: ['مرفوض', 'Dismissed'] };
const EMPTY = { contractor: '', serviceOrderId: '', amount: '', reason: '', reference: '' };

// The contractor's open and suggested deductions (from contractorPay), and the three writes: record one, decide a suggested one
// (approve, or dismiss with a note of at least 3 characters), and adjust one by a positive reduction with a reason.
export default function DeductionsPanel({ lang = 'ar', readOnly = false, lookups, contractorId, onBack }) {
  const ar = lang === 'ar';
  const [viewed, setViewed] = useState(String(contractorId));
  const [state, setState] = useState({ loading: true, error: false, items: [] });
  const [action, setAction] = useState(null); // { kind: 'dismiss' | 'adjust', id }
  const [text, setText] = useState({ note: '', adjustAmount: '', reason: '' });
  const [form, setForm] = useState(EMPTY);
  const load = useCallback(() => repository.contractorPay(Number(viewed)).then(
    (r) => setState({ loading: false, error: false, items: r?.deductions || [] }), () => setState({ loading: false, error: true, items: [] })), [viewed]);
  useEffect(() => { load(); }, [load]);
  const { ctx, message } = useSectionCtx(lang, load);
  const settle = () => { setAction(null); setText({ note: '', adjustAmount: '', reason: '' }); load(); };
  const create = useFinanceCommand(ctx, 'deduction-create', { onApplied: () => { setForm(EMPTY); load(); } });
  const decide = useFinanceCommand(ctx, 'deduction-decision', { onApplied: settle });
  const adjust = useFinanceCommand(ctx, 'deduction-adjust', { onApplied: settle });
  const amount = moneyField(form.amount, { ar });
  const reduction = moneyField(text.adjustAmount, { ar });
  const edit = (name) => (e) => { create.touch(); setForm((f) => ({ ...f, [name]: e.target.value })); };
  const editText = (name, cmd) => (e) => { cmd.touch(); setText((t) => ({ ...t, [name]: e.target.value })); };
  const choose = (kind, id) => { decide.touch(); adjust.touch(); setText({ note: '', adjustAmount: '', reason: '' }); setAction({ kind, id }); };
  const formContractor = form.contractor || viewed;
  const orderId = form.serviceOrderId.trim();
  const createOk = !amount.error && form.reason.trim().length >= 3 && (!orderId || /^[1-9]\d*$/.test(orderId));
  return (
    <article className="panel" data-testid="deductions-panel">
      <button type="button" onClick={onBack}>{ar ? 'رجوع' : 'Back'}</button>
      <h2>{ar ? 'خصومات المقاولين' : 'Contractor deductions'}</h2>
      <label className="aw2-field"><span>{ar ? 'المقاول' : 'Contractor'}</span>
        <select name="viewContractor" value={viewed} onChange={(e) => setViewed(e.target.value)}>
          {(lookups.contractors || []).map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}</select></label>
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      {state.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : state.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل الخصومات.' : 'The deductions could not be loaded.'}</p> : (
        <table>
          <thead><tr>{(ar ? ['#', 'الحالة', 'المبلغ', 'المتبقي', 'السبب', 'المرجع', ''] : ['#', 'Status', 'Amount', 'Open', 'Reason', 'Reference', '']).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>{state.items.map((d) => (
            <tr key={d.deductionId} data-testid={`deduction-${d.deductionId}`}>
              <td>{d.deductionId}</td><td>{word(STATUS_WORDS, d.status, lang)}</td><td>{money(d.amount, lang)}</td><td>{money(d.open, lang)}</td>
              <td>{d.reason}</td><td>{d.reference || '—'}</td>
              <td>{readOnly ? null : d.status === 'suggested' ? (
                <>
                  <button type="button" data-action="approve" disabled={decide.busy}
                    onClick={() => decide.run(() => ({ expectedVersion: d.version, decision: 'approve', note: '' }), (body, key) => repository.deductionDecision(d.deductionId, body, key))}>{ar ? 'اعتماد' : 'Approve'}</button>
                  <button type="button" data-action="dismiss" onClick={() => choose('dismiss', d.deductionId)}>{ar ? 'رفض' : 'Dismiss'}</button>
                </>) : <button type="button" data-action="adjust" onClick={() => choose('adjust', d.deductionId)}>{ar ? 'تعديل' : 'Adjust'}</button>}</td>
            </tr>))}</tbody>
        </table>)}
      {!readOnly && action?.kind === 'dismiss' ? (
        <div className="panel" data-testid="dismiss-panel">
          <label className="aw2-field"><span>{ar ? 'ملاحظة' : 'Note'}</span><textarea name="note" value={text.note} onChange={editText('note', decide)} /></label>
          <button type="button" data-action="dismiss-submit" disabled={text.note.trim().length < 3 || decide.busy}
            onClick={() => decide.run(() => ({ expectedVersion: state.items.find((d) => d.deductionId === action.id)?.version, decision: 'dismiss', note: text.note.trim() }),
              (body, key) => repository.deductionDecision(action.id, body, key))}>{ar ? 'تأكيد الرفض' : 'Confirm dismiss'}</button>
          <button type="button" onClick={() => setAction(null)}>{ar ? 'إغلاق' : 'Close'}</button>
        </div>) : null}
      {!readOnly && action?.kind === 'adjust' ? (
        <div className="panel" data-testid="adjust-panel">
          <label className="aw2-field"><span>{ar ? 'مبلغ التخفيض' : 'Reduction amount'}</span>
            <input name="adjustAmount" inputMode="decimal" value={text.adjustAmount} onChange={editText('adjustAmount', adjust)} /></label>
          {text.adjustAmount && reduction.error ? <p role="alert" className="aw2-error">{reduction.error}</p> : null}
          <label className="aw2-field"><span>{ar ? 'السبب' : 'Reason'}</span><textarea name="reason" value={text.reason} onChange={editText('reason', adjust)} /></label>
          <button type="button" data-action="adjust-submit" disabled={Boolean(reduction.error) || text.reason.trim().length < 3 || adjust.busy}
            onClick={() => adjust.run(() => ({ amount: reduction.value, reason: text.reason.trim() }), (body, key) => repository.deductionAdjust(action.id, body, key))}>{ar ? 'حفظ التعديل' : 'Save adjustment'}</button>
          <button type="button" onClick={() => setAction(null)}>{ar ? 'إغلاق' : 'Close'}</button>
        </div>) : null}
      {!readOnly ? (
        <form className="panel" data-form="deduction-create" onSubmit={(e) => e.preventDefault()}>
          <h3>{ar ? 'تسجيل خصم' : 'Record a deduction'}</h3>
          <label className="aw2-field"><span>{ar ? 'المقاول' : 'Contractor'}</span>
            <select name="contractor" value={formContractor} onChange={edit('contractor')}>
              {(lookups.contractors || []).map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}</select></label>
          <label className="aw2-field"><span>{ar ? 'رقم الطلب (اختياري)' : 'Order id (optional)'}</span><input name="serviceOrderId" inputMode="numeric" value={form.serviceOrderId} onChange={edit('serviceOrderId')} /></label>
          <label className="aw2-field"><span>{ar ? 'المبلغ' : 'Amount'}</span><input name="amount" inputMode="decimal" value={form.amount} onChange={edit('amount')} /></label>
          <label className="aw2-field"><span>{ar ? 'السبب' : 'Reason'}</span><textarea name="reason" value={form.reason} onChange={edit('reason')} /></label>
          <label className="aw2-field"><span>{ar ? 'المرجع' : 'Reference'}</span><input name="reference" value={form.reference} onChange={edit('reference')} /></label>
          {form.amount && amount.error ? <p role="alert" className="aw2-error">{amount.error}</p> : null}
          <button type="button" data-action="create-submit" disabled={!createOk || create.busy}
            onClick={() => create.run(() => ({ contractorTechnicianId: Number(formContractor), serviceOrderId: orderId ? Number(orderId) : undefined, amount: amount.value,
              reason: form.reason.trim(), reference: form.reference.trim() }), (body, key) => repository.deductionCreate(body, key))}>{ar ? 'تسجيل الخصم' : 'Record deduction'}</button>
        </form>) : null}
    </article>
  );
}
