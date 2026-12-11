import React, { useCallback, useEffect, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { formatSar, isMoneyText, normalizeMoneyInput, positiveMoney, toHalalas } from '../../utils/awMoneyText';
import { awV2ErrorKind } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';
import { isUsableCreditSource } from './bankLineRules';

// One refund action per credit with an available balance: typed amount, reason, then an explicit confirm step.
// onRecheck (required by both parents): re-reads this credit and resolves once the fresh balance is applied (rejects on failure).
export default function CreditRefundForm({ credit, lang, canWrite, guard, setMessage, onDone, onRecheck, onRetryPending, onUncertain }) {
  const ar = lang === 'ar';
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  // An edit after an uncertain failure (network, 503, 429) starts a new key while the first refund may have landed. The edit asks the
  // parent to re-read the credit (onDone), a warning stays until a success, and the amount is capped to the fresh available balance.
  const uncertainFailure = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  // '' | 'pending' | 'failed': Review and Confirm stay disabled until the re-read has succeeded.
  const [recheck, setRecheck] = useState('');
  const mounted = useRef(true);
  const recheckSeq = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // onRetryPending(true) while a frozen key waits for its retry; onUncertain(true) while the uncertain state lasts (optional: Customer
  // accounts locks its navigation on both, so neither the key nor the warning is dropped). Both report false on success and on unmount;
  // Cancel ends the uncertain state once the re-read has finished.
  const [retryPending, setRetryPending] = useState(false);
  const holders = useRef({ onRetryPending, onUncertain });
  holders.current = { onRetryPending, onUncertain };
  useEffect(() => { holders.current.onRetryPending?.(retryPending); }, [retryPending]);
  useEffect(() => { holders.current.onUncertain?.(uncertain); }, [uncertain]);
  useEffect(() => () => { holders.current.onRetryPending?.(false); holders.current.onUncertain?.(false); }, []);
  const runRecheck = useCallback(() => {
    recheckSeq.current += 1;
    const n = recheckSeq.current;
    setRecheck('pending');
    Promise.resolve().then(() => (onRecheck ? onRecheck() : onDone()))
      .then(() => { if (mounted.current && n === recheckSeq.current) setRecheck(''); })
      .catch(() => { if (mounted.current && n === recheckSeq.current) setRecheck('failed'); });
  }, [onRecheck, onDone]);
  const done = useCallback(() => { uncertainFailure.current = false; setUncertain(false); setRecheck(''); setRetryPending(false); setOpen(false); setConfirming(false); setAmount(''); setReason(''); onDone(); }, [onDone]);
  const cmd = useAwCommand({ lang, onApplied: done, onCurrent: onDone, onReload: onDone, onMessage: setMessage, guard });
  useEffect(() => {
    if (!uncertain || recheck || !isMoneyText(credit.available)) return;
    const typed = normalizeMoneyInput(amount);
    if (isMoneyText(typed) && toHalalas(typed) > toHalalas(credit.available)) setAmount(credit.available);
  }, [uncertain, recheck, credit.available, amount]);
  const normalized = normalizeMoneyInput(amount);
  const valid = positiveMoney(normalized) && toHalalas(normalized) <= toHalalas(credit.available) && reason.trim().length >= 3;
  const send = () => cmd.run(() => ({ sourceKind: credit.kind, sourceId: credit.id, amount: normalized, reason: reason.trim() }),
    async (body, key) => {
      try { return await finance.creditRefund(body, key); } catch (e) {
        uncertainFailure.current = awV2ErrorKind(e) === 'retry'; setRetryPending(uncertainFailure.current); throw e;
      }
    });
  const edit = (apply) => (e) => {
    cmd.touch(); setRetryPending(false); apply(e.target.value);
    if (uncertainFailure.current) { uncertainFailure.current = false; setUncertain(true); runRecheck(); }
  };
  // Only a credit note or a customer receipt can be refunded (SQL answers FIN_SOURCE_NOT_FOUND for any other source); other callers get nothing.
  if (!isUsableCreditSource(credit)) return null;
  if (!open) {
    return <button type="button" className="btn-light" data-action="credit-refund" data-credit={`${credit.kind}-${credit.id}`} disabled={!canWrite}
      onClick={() => { setMessage(''); setOpen(true); }}>{ar ? 'رد الرصيد' : 'Refund balance'}</button>;
  }
  return <div data-form="credit-refund">
    <label>{ar ? 'المبلغ المراد رده (ر.س)' : 'Refund amount (SAR)'}
      <input name="refundAmount" inputMode="decimal" placeholder="0.00" dir="ltr" value={amount} disabled={confirming}
        onChange={edit(setAmount)} /></label>
    <label>{ar ? 'سبب الرد' : 'Reason'}
      <input name="refundReason" maxLength={1000} value={reason} disabled={confirming}
        onChange={edit(setReason)} /></label>
    {uncertain && recheck === 'pending' ? <p className="aw2-badge aw2-state-warn" role="status" data-hint="refund-uncertain">{ar
      ? 'قد يكون الرد السابق سُجّل؛ جارٍ التحقق من الرصيد...' : 'The previous refund may have been recorded; checking the balance...'}</p> : null}
    {uncertain && !recheck ? <p className="aw2-badge aw2-state-warn" role="status" data-hint="refund-uncertain">{ar
      ? `قد يكون الرد السابق سُجّل؛ راجع الرصيد المحدّث قبل الإرسال. المتاح الآن ${formatSar(credit.available, lang)}.`
      : `The previous refund may have been recorded; check the refreshed balance before sending. Available now ${formatSar(credit.available, lang)}.`}</p> : null}
    {recheck === 'failed' ? <p role="alert" className="form-error" data-hint="refund-recheck-failed">{ar
      ? 'تعذّر التحقق من الرصيد بعد العملية غير المؤكدة؛ لا يمكن الإرسال قبل التحقق.' : 'The balance could not be checked after the uncertain attempt; sending is blocked until it is.'}
      <button type="button" className="btn-light" data-action="credit-refund-recheck" onClick={runRecheck}>{ar ? 'إعادة التحقق' : 'Check again'}</button></p> : null}
    {confirming
      ? <>
        <p role="status">{ar ? 'تأكيد رد' : 'Confirm refund of'} <span className="aw2-amount">{formatSar(normalized, lang)}</span> ({credit.reference})</p>
        <button type="button" className="btn-primary" data-action="credit-refund-confirm" disabled={!canWrite || !valid || Boolean(recheck) || cmd.busy} onClick={send}>{ar ? 'تأكيد الرد' : 'Confirm refund'}</button>
        <button type="button" className="btn-light" data-action="credit-refund-back" disabled={cmd.busy} onClick={() => setConfirming(false)}>{ar ? 'رجوع' : 'Back'}</button>
      </>
      : <>
        <button type="button" className="btn-primary" data-action="credit-refund-review" disabled={!canWrite || !valid || Boolean(recheck)} onClick={() => setConfirming(true)}>{ar ? 'مراجعة الرد' : 'Review refund'}</button>
        <button type="button" className="btn-light" data-action="credit-refund-cancel" disabled={retryPending || recheck === 'pending'}
          onClick={() => { if (!recheck) setUncertain(false); setOpen(false); }}>{ar ? 'إلغاء' : 'Cancel'}</button>
      </>}
  </div>;
}
