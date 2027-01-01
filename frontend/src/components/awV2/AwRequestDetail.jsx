import React, { useCallback, useEffect, useRef, useState } from 'react';
import repository from '../../repositories/awV2Repository';
import useAwStatus from '../../hooks/useAwStatus';
import { formatSar } from '../../utils/awMoneyText';
import { awV2Message, awV2Status } from '../../utils/awV2';
import AwNextActionCard from './AwNextActionCard';
import useAwCommand from './useAwCommand';
import './AwV2.css';

const CANCELABLE = ['pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval', 'ready_to_execute'];
export const statusTone = (status) => {
  if (['closed', 'execution_approved'].includes(status)) return 'aw2-state-ok';
  if (/^awaiting_/.test(status) || ['pricing_pending', 'execution_reported'].includes(status)) return 'aw2-state-warn';
  if (/^canceled_/.test(status) || status === 'cancellation_pending_refund') return 'aw2-state-bad';
  return 'aw2-state-info';
};

export default function AwRequestDetail({ requestId, lang, onBack, onStatus }) {
  const ar = lang === 'ar';
  const t = (arabic, english) => (ar ? arabic : english);
  const { awWrites } = useAwStatus();
  const [request, setRequest] = useState(null);
  const [error, setError] = useState('');
  const [cardBusy, setCardBusy] = useState(false);
  const seq = useRef(0);
  const guard = useRef(false);
  const [reason, setReason] = useState('');
  const [cancelSent, setCancelSent] = useState(false);

  // Only the latest load of the current screen may apply; older or post-unmount answers are ignored.
  const load = useCallback(() => {
    seq.current += 1;
    const n = seq.current;
    return repository.getTechnician(requestId)
      .then((r) => { if (n === seq.current) setRequest(r); })
      .catch((e) => { if (n === seq.current) setError(awV2Message(e, lang)); });
  }, [requestId, lang]);
  useEffect(() => { load(); return () => { seq.current += 1; }; }, [load]);

  const onChanged = useCallback((updated, source) => {
    if (updated && Array.isArray(updated.lines)) {
      seq.current += 1;
      // A command result is not a full detail: keep receipt, refunds and cancellationRequestedAt unless it carries them.
      // A server snapshot ('current') is complete and replaces.
      setRequest((prev) => (source === 'result' && prev ? { ...prev, ...updated } : updated));
    }
    if (source !== 'current') { if (source === 'result') setError(''); load(); }
  }, [load]);
  const onCurrent = useCallback((c) => onChanged(c, 'current'), [onChanged]);
  const onCancelApplied = useCallback((r) => { setReason(''); setCancelSent(true); onChanged(r, 'result'); }, [onChanged]);
  const cancelCommand = useAwCommand({ lang, onApplied: onCancelApplied, onCurrent, onReload: load, onMessage: setError, onBusy: setCardBusy, guard });
  const resetCancel = cancelCommand.reset;
  // Tells an embedding screen when the request's status changes (e.g. after a collection).
  const status = request?.status;
  const report = useRef(onStatus);
  report.current = onStatus;
  useEffect(() => { if (status) report.current?.(status); }, [status]);
  const version = request?.version;
  useEffect(() => { resetCancel(); }, [version, resetCancel]);

  if (!request) {
    return <div><p role={error ? 'alert' : 'status'}>{error || t('جارٍ التحميل...', 'Loading...')}</p>
      {error ? <button type="button" className="btn-light" onClick={load}>{t('إعادة المحاولة', 'Retry')}</button> : null}</div>;
  }

  const canCancel = CANCELABLE.includes(request.status) && !request.cancellationRequestedAt && !cancelSent;
  const cancel = () => {
    if (reason.trim().length < 3) { setError(t('اكتب سبب الإلغاء (3 أحرف على الأقل).', 'Give a reason (at least 3 characters).')); return; }
    cancelCommand.run(() => ({ expectedVersion: request.version, reason: reason.trim() }),
      (body, key) => repository.requestCancellation(request.id, body, key));
  };
  const unpriced = (line) => !line.listUnitPrice && !line.customUnitPrice;
  const awaitingPrice = request.status === 'pricing_pending' && (request.lines || []).some(unpriced);
  const price = (line) => (unpriced(line) && request.status === 'pricing_pending' ? t('بانتظار التسعير', 'Awaiting price')
    : formatSar(line.listUnitPrice || line.customUnitPrice, lang));
  const discount = (line) => (line.discountStatus === 'pending' ? `${formatSar(line.discountRequested, lang)} (${t('مطلوب', 'requested')})`
    : formatSar(line.discountApproved, lang));

  return <article className="panel aw2-detail">
    {onBack ? <button type="button" className="btn-light" onClick={onBack}>{t('رجوع', 'Back')}</button> : null}
    <h2>{request.requestNumber} · <span className={`aw2-badge ${statusTone(request.status)}`} data-status={request.status}>{awV2Status(request.status, lang)}</span></h2>
    <AwNextActionCard key={`${request.id}-${request.version}`} request={request} lang={lang} onChanged={onChanged} onReload={load}
      onMessage={setError} onBusy={setCardBusy} guard={guard} />
    {(request.lines || []).map((line) => <div className="aw2-row" key={line.id} data-line-id={line.id}>
      <strong>{ar ? line.labelAr : (line.labelEn || line.labelAr)}</strong>
      <span>{t('الكمية', 'Qty')}: {line.orderedQuantity}</span>
      <span>{t('السعر الأصلي', 'Original price')}: {price(line)}</span>
      <span>{t('الخصم', 'Discount')}: {discount(line)}</span>
      <span>{t('الصافي', 'Net')}: {formatSar(line.lineNet, lang)}</span>
      <span>{t('الضريبة', 'VAT')}: {formatSar(line.lineVat, lang)}</span>
      <span>{t('الإجمالي', 'Total')}: {formatSar(line.lineGross, lang)}</span>
    </div>)}
    <p>{t('المستحق شامل الضريبة', 'Due incl. VAT')}: <strong className="aw2-amount">{awaitingPrice ? t('بانتظار التسعير', 'Awaiting price') : formatSar(request.grossTotal, lang)}</strong></p>
    {request.receipt ? <button type="button" className="btn-light" data-action="receipt"
      onClick={() => repository.downloadReceipt(request.id).catch((e) => setError(awV2Message(e, lang)))}>
      {t('تنزيل إيصال الاستلام', 'Download payment receipt')}</button> : null}
    {canCancel ? <section className="aw2-cancel"><fieldset className="aw2-body" disabled={cardBusy}>
      <label>{t('سبب الإلغاء', 'Cancellation reason')}
        <textarea name="cancelReason" maxLength={1000} value={reason} onChange={(e) => { cancelCommand.touch(); setReason(e.target.value); }} /></label>
      <button type="button" className="btn-light" data-action="cancel" disabled={cardBusy || !awWrites} onClick={cancel}>
        {request.status === 'ready_to_execute' ? t('طلب إلغاء من المحاسب', 'Ask the accountant to cancel') : t('إلغاء الطلب', 'Cancel request')}</button>
    </fieldset></section> : null}
    {error ? <p role="alert" className="form-error">{error}</p> : null}
  </article>;
}
