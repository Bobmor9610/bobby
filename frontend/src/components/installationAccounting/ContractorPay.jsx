import React, { useCallback, useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { WORK_WORDS, money, num, useSectionCtx, word } from './shared';

const PAGE = 100;
const PAY_WORDS = {
  awaiting_collection: ['بانتظار التحصيل', 'Awaiting collection'], ready: ['جاهز', 'Ready'], reserved: ['محجوز', 'Reserved'], covered: ['مغطّى', 'Covered'],
  paid: ['مدفوع', 'Paid'], reversed: ['معكوس', 'Reversed'], approved: ['معتمد', 'Approved'],
};

// A contractor's pay accruals with each status. "إفراج" (with a reason) releases a pay that waits for the customer's collection.
export default function ContractorPay({ lang = 'ar', readOnly = false, lookups, contractorId, onBack }) {
  const ar = lang === 'ar';
  const [state, setState] = useState({ loading: true, error: false, pay: [] });
  const [moreError, setMoreError] = useState(false);
  const [releasing, setReleasing] = useState(null);
  const [reason, setReason] = useState('');
  const load = useCallback(() => repository.contractorPay(contractorId, { limit: PAGE }).then(
    (r) => setState({ loading: false, error: false, pay: r?.pay || [] }), () => setState({ loading: false, error: true, pay: [] })), [contractorId]);
  // Oldest first, so later rows are reached with the last accrualId as the cursor.
  const more = () => repository.contractorPay(contractorId, { limit: PAGE, cursor: state.pay[state.pay.length - 1].accrualId })
    .then((r) => { setMoreError(false); setState((s) => ({ ...s, pay: [...s.pay, ...(r?.pay || [])] })); }, () => setMoreError(true));
  useEffect(() => { load(); }, [load]);
  const { ctx, message } = useSectionCtx(lang, load);
  const release = useFinanceCommand(ctx, 'release-pay', { onApplied: () => { setReleasing(null); setReason(''); load(); } });
  return (
    <article className="panel" data-testid="contractor-pay">
      <button type="button" onClick={onBack}>{ar ? 'رجوع' : 'Back'}</button>
      <h2>{lookups.contractorName(contractorId)} · {ar ? 'مستحقات الدفع' : 'Pay'}</h2>
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      {state.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : state.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل المستحقات.' : 'The pay could not be loaded.'}</p> : (
        <table>
          <thead><tr>{(ar ? ['الطلب', 'التاريخ', 'العمل', 'المبلغ', 'الحالة', ''] : ['Order', 'Date', 'Work', 'Amount', 'Status', '']).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>{state.pay.map((p) => (
            <tr key={p.accrualId} data-testid={`pay-row-${p.accrualId}`}>
              <td>#{num(p.serviceOrderId, lang)}</td><td>{p.executionDate}</td><td>{word(WORK_WORDS, p.workType, lang)}</td>
              <td>{money(p.amount, lang)}</td><td>{word(PAY_WORDS, p.status, lang)}</td>
              <td>{!readOnly && p.status === 'awaiting_collection' ? (
                <button type="button" data-action="release" onClick={() => { release.touch(); setReason(''); setReleasing(p.accrualId); }}>{ar ? 'إفراج' : 'Release'}</button>) : null}</td>
            </tr>))}</tbody>
        </table>)}
      {moreError ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل المزيد.' : 'More could not be loaded.'}</p> : null}
      {!state.loading && state.pay.length >= PAGE && state.pay.length % PAGE === 0 ? <button type="button" onClick={more}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
      {!readOnly && releasing ? (
        <div className="panel" data-testid="release-panel">
          <h3>{ar ? 'إفراج عن مستحق' : 'Release pay'} #{num(releasing, lang)}</h3>
          <label className="aw2-field"><span>{ar ? 'السبب' : 'Reason'}</span>
            <textarea name="reason" value={reason} onChange={(e) => { release.touch(); setReason(e.target.value); }} /></label>
          <button type="button" data-action="release-submit" disabled={reason.trim().length < 3 || release.busy}
            onClick={() => release.run(() => ({ reason: reason.trim() }), (body, key) => repository.accrualReleasePay(releasing, body, key))}>{ar ? 'إفراج' : 'Release'}</button>
          <button type="button" onClick={() => { release.touch(); setReleasing(null); }}>{ar ? 'إغلاق' : 'Close'}</button>
        </div>) : null}
    </article>
  );
}
