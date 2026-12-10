import React, { useCallback, useEffect, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { formatSar, isMoneyText, normalizeMoneyInput, positiveMoney, toHalalas } from '../../utils/awMoneyText';
import { awV2ErrorKind } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';

// One refund action per credit with an available balance: typed amount, reason, then an explicit confirm step.
export default function CreditRefundForm({ credit, lang, canWrite, guard, setMessage, onDone, onRetryPending }) {
  const ar = lang === 'ar';
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  // An edit after an uncertain failure (network, 503, 429) starts a new key while the first refund may have landed. The edit asks the
  // parent to re-read the credit (onDone), a warning stays until a success, and the amount is capped to the fresh available balance.
  const uncertainFailure = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const done = useCallback(() => { uncertainFailure.current = false; setUncertain(false); onRetryPending?.(false); setOpen(false); setConfirming(false); setAmount(''); setReason(''); onDone(); }, [onDone, onRetryPending]);
  const cmd = useAwCommand({ lang, onApplied: done, onCurrent: onDone, onReload: onDone, onMessage: setMessage, guard });
  useEffect(() => {
    if (!uncertain || !isMoneyText(credit.available)) return;
    const typed = normalizeMoneyInput(amount);
    if (isMoneyText(typed) && toHalalas(typed) > toHalalas(credit.available)) setAmount(credit.available);
  }, [uncertain, credit.available, amount]);
  const normalized = normalizeMoneyInput(amount);
  const valid = positiveMoney(normalized) && toHalalas(normalized) <= toHalalas(credit.available) && reason.trim().length >= 3;
  const send = () => cmd.run(() => ({ sourceKind: credit.kind, sourceId: credit.id, amount: normalized, reason: reason.trim() }),
    async (body, key) => {
      try { return await finance.creditRefund(body, key); } catch (e) {
        uncertainFailure.current = awV2ErrorKind(e) === 'retry'; onRetryPending?.(uncertainFailure.current); throw e;
      }
    });
  const edit = (apply) => (e) => {
    cmd.touch(); onRetryPending?.(false); apply(e.target.value);
    if (uncertainFailure.current) { uncertainFailure.current = false; setUncertain(true); onDone(); }
  };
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
    {uncertain ? <p className="aw2-badge aw2-state-warn" role="status" data-hint="refund-uncertain">{ar
      ? `قد يكون الرد السابق سُجّل؛ راجع الرصيد المحدّث قبل الإرسال. المتاح الآن ${formatSar(credit.available, lang)}.`
      : `The previous refund may have been recorded; check the refreshed balance before sending. Available now ${formatSar(credit.available, lang)}.`}</p> : null}
    {confirming
      ? <>
        <p role="status">{ar ? 'تأكيد رد' : 'Confirm refund of'} <span className="aw2-amount">{formatSar(normalized, lang)}</span> ({credit.reference})</p>
        <button type="button" className="btn-primary" data-action="credit-refund-confirm" disabled={!canWrite || !valid || cmd.busy} onClick={send}>{ar ? 'تأكيد الرد' : 'Confirm refund'}</button>
        <button type="button" className="btn-light" data-action="credit-refund-back" disabled={cmd.busy} onClick={() => setConfirming(false)}>{ar ? 'رجوع' : 'Back'}</button>
      </>
      : <>
        <button type="button" className="btn-primary" data-action="credit-refund-review" disabled={!canWrite || !valid} onClick={() => setConfirming(true)}>{ar ? 'مراجعة الرد' : 'Review refund'}</button>
        <button type="button" className="btn-light" onClick={() => setOpen(false)}>{ar ? 'إلغاء' : 'Cancel'}</button>
      </>}
  </div>;
}
