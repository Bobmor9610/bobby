import React, { useState } from 'react';
import repository from '../../repositories/awV2Repository';
import useAwStatus from '../../hooks/useAwStatus';
import { formatSar, isQuantityText, normalizeDecimalInput, toHundredths } from '../../utils/awMoneyText';
import { awV2NextAction } from '../../utils/awV2';
import useAwCommand from './useAwCommand';
import './AwV2.css';

const pad = (n) => String(n).padStart(2, '0');
const localInput = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
const DAY = 24 * 60 * 60 * 1000;

// Exactly one action per nextAction. Write buttons need awWrites; the refund proof also needs financeWrites.
export default function AwNextActionCard({ request, lang, onChanged, onReload, onMessage, onBusy, guard }) {
  const ar = lang === 'ar';
  const t = (arabic, english) => (ar ? arabic : english);
  const { awWrites, financeWrites } = useAwStatus();
  const { busy, error, setError, run, touch } = useAwCommand({
    lang,
    onApplied: (result) => onChanged?.(result, 'result'),
    onCurrent: (current) => onChanged?.(current, 'current'),
    onReload, onMessage, onBusy, guard,
  });
  const [receivedAt, setReceivedAt] = useState(''); // empty = "now" at the moment of submit
  const [executed, setExecuted] = useState({});
  const [reasons, setReasons] = useState({});
  const [proof, setProof] = useState(null);
  const action = request.nextAction;
  const refund = (request.refunds || []).find((r) => r.payer === 'contractor' && r.status === 'approved');
  const title = <h3>{awV2NextAction(action, lang)}</h3>;
  const errorLine = error ? <p role="alert" className="form-error">{error}</p> : null;
  const wrap = (children, tone = '') => <section className={`aw2-card ${tone}`.trim()} data-next-action={action}>
    <fieldset className="aw2-body" disabled={busy}>{title}{children}{errorLine}</fieldset></section>;

  if (action === 'collect_full' || action === 'collect_after_decision') {
    const now = new Date();
    const submit = () => {
      const fresh = new Date();
      const at = receivedAt ? new Date(receivedAt) : fresh;
      if (Number.isNaN(at.getTime()) || at.getTime() > fresh.getTime() + 60000 || at.getTime() < fresh.getTime() - 30 * DAY) {
        setError(t('وقت الاستلام غير صالح. اختر وقتًا خلال آخر 30 يومًا.', 'Invalid receipt time. Choose a time in the last 30 days.'));
        return;
      }
      run(() => ({ expectedVersion: request.version, amount: request.grossTotal, receivedAt: at.toISOString() }),
        (body, key) => repository.collect(request.id, body, key));
    };
    return wrap(<>
      <p>{t('المبلغ المطلوب من العميل شامل الضريبة', 'Amount due from the customer incl. VAT')}</p>
      <p className="aw2-due">{formatSar(request.grossTotal, lang)}</p>
      <label>{t('وقت الاستلام من العميل', 'Time received from the customer')}
        <input type="datetime-local" name="receivedAt" value={receivedAt}
          min={localInput(new Date(now.getTime() - 30 * DAY))} max={localInput(now)}
          onChange={(e) => { touch(); setReceivedAt(e.target.value); }} />
      </label>
      {receivedAt ? null : <p className="muted" data-role="received-now">{t('إن تركته فارغًا يُسجَّل وقت الإرسال (الآن).', 'Left empty, the time you send is used (now).')}</p>}
      <p className="muted">{t('الإدخال المتأخر أكثر من 30 دقيقة يُبلَّغ به المحاسب.', 'Entries more than 30 minutes late are flagged to the accountant.')}</p>
      <button type="button" className="btn-primary" data-action="collect" disabled={busy || !awWrites} onClick={submit}>
        {t(`استلمت ${formatSar(request.grossTotal, lang)} كاملة`, `I received ${formatSar(request.grossTotal, lang)} in full`)}</button>
    </>);
  }

  if (action === 'confirm_customer_price') {
    return wrap(<>
      <p className="aw2-due">{formatSar(request.grossTotal, lang)}</p>
      <button type="button" className="btn-primary" data-action="confirm" disabled={busy || !awWrites}
        onClick={() => run(() => ({ expectedVersion: request.version }), (body, key) => repository.confirm(request.id, body, key))}>
        {t('وافق العميل على السعر', 'Customer accepted the price')}</button>
    </>);
  }

  if (action === 'report_execution') {
    const valueOf = (line) => (executed[line.id] ?? line.orderedQuantity);
    const submit = () => {
      const lines = [];
      for (const line of request.lines || []) {
        const value = normalizeDecimalInput(valueOf(line));
        if (!isQuantityText(value)) { setError(t('الكمية المنفذة غير صحيحة.', 'Invalid executed quantity.')); return; }
        if (line.quantityKind === 'integer' && !/^\d+$/.test(value)) { setError(t('الكمية لهذا البند عدد صحيح.', 'The quantity for this item is a whole number.')); return; }
        const done = toHundredths(value);
        const ordered = toHundredths(line.orderedQuantity);
        if (done > ordered) { setError(t('الكمية المنفذة أكبر من المطلوبة.', 'The executed quantity exceeds the ordered quantity.')); return; }
        const short = done < ordered;
        const reason = String(reasons[line.id] || '').trim();
        if (short && !reason) { setError(t('اكتب سبب النقص لكل بند لم يُنفَّذ كاملًا.', 'Give a reason for each shortfall.')); return; }
        lines.push({ lineId: line.id, executedQuantity: value, ...(short ? { shortfallReason: reason } : {}) });
      }
      run(() => ({ expectedVersion: request.version, lines }), (body, key) => repository.reportExecution(request.id, body, key));
    };
    return wrap(<>
      {(request.lines || []).map((line) => <div className="aw2-line" key={line.id} data-line-id={line.id}>
        <strong>{ar ? line.labelAr : (line.labelEn || line.labelAr)}{line.unitAr ? ` (${ar ? line.unitAr : (line.unitEn || line.unitAr)})` : ''}</strong>
        <p className="muted">{t('المطلوب', 'Ordered')}: <span className="aw2-amount">{line.orderedQuantity}</span></p>
        <label>{t('المنفذ', 'Executed')}
          <input name={`executed-${line.id}`} inputMode="decimal" value={valueOf(line)}
            onChange={(e) => { touch(); setExecuted((s) => ({ ...s, [line.id]: normalizeDecimalInput(e.target.value) })); }} />
        </label>
        <label>{t('سبب النقص', 'Shortfall reason')}
          <input name={`reason-${line.id}`} maxLength={500} value={reasons[line.id] || ''}
            onChange={(e) => { touch(); setReasons((s) => ({ ...s, [line.id]: e.target.value })); }} />
        </label>
      </div>)}
      <button type="button" className="btn-primary" data-action="report" disabled={busy || !awWrites} onClick={submit}>
        {t('إرسال الكميات المنفذة', 'Send executed quantities')}</button>
    </>);
  }

  if (action === 'record_refund_proof' && refund) {
    return wrap(<>
      <p>{t('ردّ للعميل مبلغ', 'Refund to the customer')} <strong className="aw2-amount">{formatSar(refund.amount, lang)}</strong></p>
      <label>{t('إثبات الرد (صورة أو PDF)', 'Proof of refund (image or PDF)')}
        <input type="file" name="proof" accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(e) => { touch(); setProof(e.target.files?.[0] || null); }} />
      </label>
      <button type="button" className="btn-primary" data-action="refund-proof" disabled={busy || !awWrites || !financeWrites || !proof}
        onClick={() => run(() => ({ file: proof, expectedVersion: refund.version }),
          (body, key) => repository.uploadRefundProof(request.id, refund.id, body.file, body.expectedVersion, key))}>
        {financeWrites ? t('رفع إثبات الرد', 'Upload refund proof') : t('رفع الإثبات غير مفعّل حاليًا', 'Proof upload is not enabled right now')}</button>
    </>, 'aw2-state-warn');
  }

  if (action === 'record_refund_proof') {
    return wrap(<p className="muted">{t('لا يوجد ردّ معتمد على المقاول لرفع إثباته. حدّث الصفحة أو راجع المحاسبة.', 'No approved contractor refund to attach proof to. Refresh or contact accounting.')}</p>, 'aw2-state-warn');
  }

  const waiting = action === 'none' && request.cancellationRequestedAt;
  return <section className="aw2-card aw2-state-info" data-next-action={action}>
    <h3>{waiting ? t('طلبت الإلغاء؛ بانتظار قرار المحاسب', 'Cancellation requested; waiting for the accountant') : awV2NextAction(action, lang)}</h3>
  </section>;
}
