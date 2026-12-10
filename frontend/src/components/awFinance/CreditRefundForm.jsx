import React, { useCallback, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { formatSar, isMoneyText, normalizeMoneyInput, toHalalas } from '../../utils/awMoneyText';
import { awV2ErrorKind } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';

const ZERO = toHalalas('0.00');
export const positiveMoney = (text) => isMoneyText(text) && toHalalas(text) > ZERO;
const positive = positiveMoney;

// One refund action per credit with an available balance: typed amount, reason, then an explicit confirm step.
export default function CreditRefundForm({ credit, lang, canWrite, guard, setMessage, onDone, onRetryPending }) {
  const ar = lang === 'ar';
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const done = useCallback(() => { onRetryPending?.(false); setOpen(false); setConfirming(false); setAmount(''); setReason(''); onDone(); }, [onDone, onRetryPending]);
  const cmd = useAwCommand({ lang, onApplied: done, onCurrent: onDone, onReload: onDone, onMessage: setMessage, guard });
  const normalized = normalizeMoneyInput(amount);
  const valid = positive(normalized) && toHalalas(normalized) <= toHalalas(credit.available) && reason.trim().length >= 3;
  const send = () => cmd.run(() => ({ sourceKind: credit.kind, sourceId: credit.id, amount: normalized, reason: reason.trim() }),
    async (body, key) => {
      try { return await finance.creditRefund(body, key); } catch (e) { onRetryPending?.(awV2ErrorKind(e) === 'retry'); throw e; }
    });
  if (!open) {
    return <button type="button" className="btn-light" data-action="credit-refund" data-credit={`${credit.kind}-${credit.id}`} disabled={!canWrite}
      onClick={() => { setMessage(''); setOpen(true); }}>{ar ? 'رد الرصيد' : 'Refund balance'}</button>;
  }
  return <div data-form="credit-refund">
    <label>{ar ? 'المبلغ المراد رده (ر.س)' : 'Refund amount (SAR)'}
      <input name="refundAmount" inputMode="decimal" placeholder="0.00" dir="ltr" value={amount} disabled={confirming}
        onChange={(e) => { cmd.touch(); onRetryPending?.(false); setAmount(e.target.value); }} /></label>
    <label>{ar ? 'سبب الرد' : 'Reason'}
      <input name="refundReason" maxLength={1000} value={reason} disabled={confirming}
        onChange={(e) => { cmd.touch(); onRetryPending?.(false); setReason(e.target.value); }} /></label>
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
