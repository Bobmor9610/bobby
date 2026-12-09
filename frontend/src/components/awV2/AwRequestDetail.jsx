import React, { useCallback, useEffect, useState } from 'react';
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

export default function AwRequestDetail({ requestId, lang, onBack }) {
  const ar = lang === 'ar';
  const t = (arabic, english) => (ar ? arabic : english);
  const { awWrites } = useAwStatus();
  const [request, setRequest] = useState(null);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');

  const load = useCallback(() => repository.getTechnician(requestId)
    .then((r) => { setRequest(r); setError(''); }).catch((e) => setError(awV2Message(e, lang))), [requestId, lang]);
  useEffect(() => { load(); }, [load]);

  const onChanged = useCallback((updated, source) => {
    if (updated && Array.isArray(updated.lines)) setRequest(updated);
    if (source !== 'current') load();
  }, [load]);
  const cancelCommand = useAwCommand({ lang, onApplied: (r) => onChanged(r, 'result'), onCurrent: (c) => onChanged(c, 'current'), onReload: load });

  if (!request) {
    return <div><p role={error ? 'alert' : 'status'}>{error || t('جارٍ التحميل...', 'Loading...')}</p>
      {error ? <button type="button" className="btn-light" onClick={load}>{t('إعادة المحاولة', 'Retry')}</button> : null}</div>;
  }

  const canCancel = CANCELABLE.includes(request.status) && !request.cancellationRequestedAt;
  const cancel = () => {
    if (reason.trim().length < 3) { cancelCommand.setError(t('اكتب سبب الإلغاء (3 أحرف على الأقل).', 'Give a reason (at least 3 characters).')); return; }
    cancelCommand.run(() => ({ expectedVersion: request.version, reason: reason.trim() }),
      (body, key) => repository.requestCancellation(request.id, body, key));
  };
  const unpriced = (line) => !line.listUnitPrice && !line.customUnitPrice;
  const price = (line) => (unpriced(line) && request.status === 'pricing_pending' ? t('بانتظار التسعير', 'Awaiting price')
    : formatSar(line.listUnitPrice || line.customUnitPrice, lang));
  const discount = (line) => (line.discountStatus === 'pending' ? `${formatSar(line.discountRequested, lang)} (${t('مطلوب', 'requested')})`
    : formatSar(line.discountApproved, lang));

  return <article className="panel aw2-detail">
    <button type="button" className="btn-light" onClick={onBack}>{t('رجوع', 'Back')}</button>
    <h2>{request.requestNumber} · <span className={`aw2-badge ${statusTone(request.status)}`} data-status={request.status}>{awV2Status(request.status, lang)}</span></h2>
    <AwNextActionCard key={`${request.id}-${request.version}`} request={request} lang={lang} onChanged={onChanged} onReload={load} />
    {(request.lines || []).map((line) => <div className="aw2-row" key={line.id} data-line-id={line.id}>
      <strong>{line.labelAr}</strong>
      <span>{t('الكمية', 'Qty')}: {line.orderedQuantity}</span>
      <span>{t('السعر الأصلي', 'Original price')}: {price(line)}</span>
      <span>{t('الخصم', 'Discount')}: {discount(line)}</span>
      <span>{t('الصافي', 'Net')}: {formatSar(line.lineNet, lang)}</span>
      <span>{t('الضريبة', 'VAT')}: {formatSar(line.lineVat, lang)}</span>
      <span>{t('الإجمالي', 'Total')}: {formatSar(line.lineGross, lang)}</span>
    </div>)}
    <p>{t('المستحق شامل الضريبة', 'Due incl. VAT')}: <strong className="aw2-amount">{formatSar(request.grossTotal, lang)}</strong></p>
    {request.receipt ? <button type="button" className="btn-light" data-action="receipt"
      onClick={() => repository.downloadReceipt(request.id).catch((e) => setError(awV2Message(e, lang)))}>
      {t('تنزيل إيصال الاستلام', 'Download payment receipt')}</button> : null}
    {canCancel ? <section className="aw2-cancel"><fieldset className="aw2-body" disabled={cancelCommand.busy}>
      <label>{t('سبب الإلغاء', 'Cancellation reason')}
        <textarea name="cancelReason" maxLength={1000} value={reason} onChange={(e) => { cancelCommand.touch(); setReason(e.target.value); }} /></label>
      <button type="button" className="btn-light" data-action="cancel" disabled={cancelCommand.busy || !awWrites} onClick={cancel}>
        {request.status === 'ready_to_execute' ? t('طلب إلغاء من المحاسب', 'Ask the accountant to cancel') : t('إلغاء الطلب', 'Cancel request')}</button>
      {cancelCommand.error ? <p role="alert" className="form-error">{cancelCommand.error}</p> : null}
    </fieldset></section> : null}
    {error ? <p role="alert" className="form-error">{error}</p> : null}
  </article>;
}
