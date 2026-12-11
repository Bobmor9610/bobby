import React, { useCallback, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { formatSar } from '../../utils/awMoneyText';
import { EvidenceLink } from './AwRequestPanels';
import { riyadhDate } from '../../utils/riyadhDate';
import { OFF_TEXT, PAYER, REFUND_STATUS, SCOPE, sameMoney, tone, usePagedList, word } from './settlementShared';
import useFinanceCommand from './useFinanceCommand';

const FILTERS = [['approved', 'بانتظار التنفيذ', 'Awaiting execution'], ['executed_pending_verification', 'بانتظار التحقق', 'Awaiting verification']];

// «الردود». Company refunds are executed against an out / customer_refund bank line of the same amount (read by purpose, open, paged),
// dated on or after the approval day in Riyadh (FIN_REFUND_DATE_MISMATCH). Contractor refunds are verified once the proof is in.
// Every write is an explicit confirm button; choosing a line never sends anything.
export default function SettlementRefunds({ ctx }) {
  const { lang, tick, canWrite, readOnly, retryPending } = ctx;
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const [status, setStatus] = useState('approved');
  const fetchRefunds = useCallback((cursor) => finance.refunds(status, cursor || null), [status]);
  const refunds = usePagedList(fetchRefunds, lang, tick);
  const fetchLines = useCallback((cursor) => finance.bankList({ purpose: 'customer_refund', open: '1', ...(cursor ? { cursor } : {}) }), []);
  const lines = usePagedList(!readOnly ? fetchLines : null, lang, tick);
  return <div data-panel="refunds">
    <label>{t('عرض الردود', 'Show refunds')}
      <select name="refundStatus" value={status} disabled={retryPending} onChange={(e) => setStatus(e.target.value)}>
        {FILTERS.map(([v, a, e]) => <option key={v} value={v}>{ar ? a : e}</option>)}</select></label>
    {!readOnly && !canWrite ? <p className="aw2-hint" role="status">{OFF_TEXT[ar ? 0 : 1]}</p> : null}
    {refunds.error ? <p role="alert" className="form-error">{refunds.error}</p> : null}
    {lines.error ? <p role="alert" className="form-error">{lines.error}</p> : null}
    {refunds.items.map((f) => <RefundCard key={f.id} refund={f} lines={lines.items} ctx={ctx} />)}
    {refunds.loaded && !refunds.items.length ? <p className="aw2-hint">{t('لا توجد ردود بهذه الحالة.', 'No refunds with this status.')}</p> : null}
    {refunds.cursor ? <button type="button" className="btn-light" data-action="more-refunds" disabled={refunds.loading} onClick={refunds.more}>{t('تحميل المزيد من الردود', 'Load more refunds')}</button> : null}
    {!readOnly && lines.cursor ? <button type="button" className="btn-light" data-action="more-refund-lines" disabled={lines.loading} onClick={lines.more}>
      {t('تحميل المزيد من حركات الرد البنكية', 'Load more refund bank lines')}</button> : null}
  </div>;
}

function RefundCard({ refund: f, lines, ctx }) {
  const { lang, canWrite, readOnly, bump } = ctx;
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const root = useRef(null);
  const [lineId, setLineId] = useState('');
  const [lineError, setLineError] = useState('');
  const executeCmd = useFinanceCommand(ctx, `execute-${f.id}`, {
    onApplied: () => { ctx.setNotice(t(`نُفّذ الرد ${formatSar(f.amount, lang)}.`, `Refund of ${formatSar(f.amount, lang)} executed.`)); setLineId(''); bump(); },
    onConflict: bump,
  });
  const verifyCmd = useFinanceCommand(ctx, `verify-${f.id}`, {
    onApplied: () => { ctx.setNotice(t('تم التحقق من رد المقاول.', 'Contractor refund verified.')); bump(); },
    onConflict: bump,
  });
  const approvedDay = riyadhDate(f.approvedAt);
  const options = lines.filter((l) => l.direction === 'out' && l.purpose === 'customer_refund' && sameMoney(l.amount, f.amount)
    && (l.available == null || sameMoney(l.available, l.amount)) && (!approvedDay || l.valueDate >= approvedDay));
  const busy = executeCmd.busy || verifyCmd.busy;
  const execute = () => {
    if (!lineId || !options.some((l) => String(l.id) === lineId)) {
      setLineError(t('اختر حركة الرد البنكية بالمبلغ نفسه تمامًا وبتاريخ لا يسبق اعتماد الرد.', 'Choose the refund bank line with exactly this amount, dated on or after the approval.'));
      root.current?.querySelector('[name="refundLine"]')?.focus();
      return;
    }
    const body = { expectedVersion: f.version, bankTransactionId: Number(lineId) };
    executeCmd.run(() => body, (b, key) => finance.executeRefund(f.id, b, key));
  };
  const verify = () => { const body = { expectedVersion: f.version }; verifyCmd.run(() => body, (b, key) => finance.verifyRefund(f.id, b, key)); };
  const idFor = (n) => `refund-${f.id}-${n}`;

  return <section ref={root} className="aw2-card" data-refund={f.id} aria-labelledby={idFor('title')}>
    <h3 id={idFor('title')}>{f.requestNumber || word(SCOPE, f.scope, ar)} · <span className="aw2-amount">{formatSar(f.amount, lang)}</span> · <span className={`aw2-badge ${tone(f.status)}`} data-status={f.status}>{word(REFUND_STATUS, f.status, ar)}</span></h3>
    <dl className="finance-totals">
      <dt>{t('نوع الرد', 'Scope')}</dt><dd>{word(SCOPE, f.scope, ar)}</dd>
      <dt>{t('يدفعه', 'Paid by')}</dt><dd>{word(PAYER, f.payer, ar)}</dd>
      <dt>{t('تاريخ الاعتماد', 'Approved on')}</dt><dd>{approvedDay || '—'}</dd>
      {f.reason ? <><dt>{t('السبب', 'Reason')}</dt><dd>{f.reason}</dd></> : null}
    </dl>
    {f.proofFileId ? <EvidenceLink fileId={f.proofFileId} lang={lang} label={t('عرض إثبات الرد', 'View refund proof')} /> : null}

    {f.payer === 'company' && f.status === 'approved' && !readOnly ? <div data-form="execute-refund">
      <label>{t('حركة الرد من كشف البنك', 'Refund bank line')}
        <select name="refundLine" value={lineId} disabled={!canWrite || executeCmd.blocked || busy} aria-invalid={Boolean(lineError)} aria-describedby={idFor('line')}
          onChange={(e) => { executeCmd.touch(); setLineError(''); setLineId(e.target.value); }}>
          <option value="">{t('اختر الحركة', 'Choose the line')}</option>
          {options.map((l) => <option key={l.id} value={l.id}>{l.bankReference} · {l.valueDate} · {formatSar(l.amount, lang)}</option>)}</select></label>
      {lineError ? <span id={idFor('line')} className="form-error">{lineError}</span> : null}
      {!options.length ? <p className="aw2-hint" data-hint="no-refund-line">{t('لا توجد حركة رد مفتوحة بالمبلغ نفسه. سجّلها من «البنك والمطابقة» أو حمّل المزيد.',
        'No open refund line with this amount. Record it under Bank, or load more.')}</p> : null}
      <button type="button" className="btn-primary" data-action="execute-refund" disabled={!canWrite || executeCmd.blocked || busy} onClick={execute}>
        {t('تأكيد تنفيذ الرد', 'Confirm refund execution')}</button>
    </div> : null}
    {f.payer === 'contractor' && f.status === 'approved' ? <p className="aw2-hint">{t('بانتظار إثبات الرد من المقاول.', 'Awaiting the contractor\'s refund proof.')}</p> : null}
    {f.payer === 'contractor' && f.status === 'executed_pending_verification' && !readOnly ? <button type="button" className="btn-primary" data-action="verify-refund"
      disabled={!canWrite || verifyCmd.blocked || busy} onClick={verify}>{t('تأكيد التحقق من إثبات رد المقاول', 'Confirm the contractor refund proof')}</button> : null}
  </section>;
}
