import React, { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import finance from '../../repositories/financeRepository';
import { formatSar, fromHalalas, isMoneyText, sumMoneyText, toHalalas } from '../../utils/awMoneyText';
import { contractorName } from './BankPickers';
import { BATCH_STATUS, OFF_TEXT, sameMoney, tone, usePagedList, word } from './settlementShared';
import useFinanceCommand from './useFinanceCommand';

const FILTERS = [['draft', 'المسودات', 'Drafts'], ['transferred', 'المحوّلة', 'Transferred'], ['canceled', 'الملغاة', 'Canceled'], ['', 'الكل', 'All']];

// «دفعات الصرف». Payout bank lines are read by purpose (out / contractor_payout, open only, paged), never picked from a mixed first page.
// Confirm: accountant, or an admin who is the system owner (Worker adminMustBeOwner; SQL Rule 7 decides second confirmation).
export default function SettlementBatches({ ctx }) {
  const { lang, tick, canConfirm, retryPending } = ctx;
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const [status, setStatus] = useState('draft');
  const fetchBatches = useCallback((cursor) => finance.batches(status || null, cursor || null), [status]);
  const batches = usePagedList(fetchBatches, lang, tick);
  const fetchLines = useCallback((cursor) => finance.bankList({ purpose: 'contractor_payout', open: '1', ...(cursor ? { cursor } : {}) }), []);
  const lines = usePagedList(canConfirm ? fetchLines : null, lang, tick);
  return <div data-panel="batches">
    <label>{t('عرض الدفعات', 'Show batches')}
      <select name="batchStatus" value={status} disabled={retryPending} onChange={(e) => setStatus(e.target.value)}>
        {FILTERS.map(([v, a, e]) => <option key={v} value={v}>{ar ? a : e}</option>)}</select></label>
    {batches.error ? <p role="alert" className="form-error">{batches.error}</p> : null}
    {lines.error ? <p role="alert" className="form-error">{lines.error}</p> : null}
    {batches.items.map((b) => <BatchCard key={b.id} batch={b} lines={lines.items} ctx={ctx} />)}
    {batches.loaded && !batches.items.length ? <p className="aw2-hint">{t('لا توجد دفعات بهذه الحالة.', 'No batches with this status.')}</p> : null}
    {batches.cursor ? <button type="button" className="btn-light" data-action="more-batches" disabled={batches.loading} onClick={batches.more}>{t('تحميل المزيد من الدفعات', 'Load more batches')}</button> : null}
    {canConfirm && lines.cursor ? <button type="button" className="btn-light" data-action="more-payout-lines" disabled={lines.loading} onClick={lines.more}>
      {t('تحميل المزيد من حركات الصرف البنكية', 'Load more payout bank lines')}</button> : null}
  </div>;
}

// «خصم ذمة» with its request number, linked to the request file when this screen has a request route (basePath). Replays from before
// PR 6 have no request number: they fall back to the receivable id. While a command is waiting for its retry (`locked`) the number is
// plain text: nothing on the screen may navigate away and lose the frozen key.
function OffsetLabel({ offset, basePath, ar, locked }) {
  const prefix = ar ? 'خصم ذمة' : 'Receivable offset';
  if (!offset.requestNumber) return <>{prefix} #{offset.receivableId}</>;
  return <>{prefix} · {basePath && offset.requestId && !locked ? <Link to={`${basePath}/requests/${offset.requestId}`}>{offset.requestNumber}</Link> : offset.requestNumber}</>;
}

function BatchCard({ batch, lines, ctx }) {
  const { lang, canWrite, canConfirm, writesOn, contractors, bump } = ctx;
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const root = useRef(null);
  const [lineId, setLineId] = useState('');
  const [lineError, setLineError] = useState('');
  const [canceling, setCanceling] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const transferCmd = useFinanceCommand(ctx, `transfer-${batch.id}`, {
    onApplied: () => { ctx.setNotice(t(`أُكّد تحويل الدفعة #${batch.id}.`, `Batch #${batch.id} transfer confirmed.`)); setLineId(''); bump(); },
    onConflict: bump,
  });
  const cancelCmd = useFinanceCommand(ctx, `cancel-${batch.id}`, {
    onApplied: () => { ctx.setNotice(t(`أُلغيت الدفعة #${batch.id} وعادت مستحقاتها جاهزة للصرف.`, `Batch #${batch.id} canceled; its payables are ready again.`));
      setCanceling(false); setReason(''); bump(); },
    onConflict: bump,
  });
  const name = contractorName(contractors.list, batch.contractorTechnicianId, ar);
  const canceled = batch.status === 'canceled';
  // A canceled batch lists every item (each marked as removed by the cancel) and shows its stored totals; nothing is recomputed for it.
  const active = (batch.items || []).filter((i) => i.active !== false);
  const shownItems = canceled ? (batch.items || []) : active;
  const moneyOk = isMoneyText(batch.transferAmount) && active.every((i) => isMoneyText(i.amount)) && (batch.offsets || []).every((o) => isMoneyText(o.amount));
  // The batch total recomputed from its rows; a draft whose rows do not add up to the transfer amount is never confirmed from here.
  const computed = moneyOk ? fromHalalas(toHalalas(sumMoneyText(active.map((i) => i.amount))) - toHalalas(sumMoneyText((batch.offsets || []).map((o) => o.amount)))) : '';
  const consistent = moneyOk && computed === batch.transferAmount;
  const options = lines.filter((l) => l.direction === 'out' && l.purpose === 'contractor_payout' && l.contractorTechnicianId === batch.contractorTechnicianId
    && sameMoney(l.amount, batch.transferAmount) && (l.available == null || sameMoney(l.available, l.amount)));
  const draft = batch.status === 'draft';
  const busy = transferCmd.busy || cancelCmd.busy;

  const confirm = () => {
    if (!lineId || !options.some((l) => String(l.id) === lineId)) {
      setLineError(t('اختر حركة التحويل البنكية للمقاول بالمبلغ نفسه تمامًا.', 'Choose the payout bank line with exactly this amount.'));
      root.current?.querySelector('[name="payoutLine"]')?.focus();
      return;
    }
    const body = { expectedVersion: batch.version, bankTransactionId: Number(lineId) };
    transferCmd.run(() => body, (b, key) => finance.transferBatch(batch.id, b, key));
  };
  const cancel = () => {
    const text = reason.trim();
    if (text.length < 3 || text.length > 1000) {
      setReasonError(t('اكتب سبب الإلغاء (3 إلى 1000 حرف).', 'Give a cancellation reason (3 to 1000 characters).'));
      root.current?.querySelector('[name="cancelReason"]')?.focus();
      return;
    }
    const body = { expectedVersion: batch.version, reason: text };
    cancelCmd.run(() => body, (b, key) => finance.cancelBatch(batch.id, b, key));
  };
  const idFor = (n) => `batch-${batch.id}-${n}`;

  return <section ref={root} className="aw2-card" data-batch={batch.id} aria-labelledby={idFor('title')}>
    <h3 id={idFor('title')}>{t('دفعة', 'Batch')} #{batch.id} · {name} · <span className={`aw2-badge ${tone(batch.status)}`} data-status={batch.status}>{word(BATCH_STATUS, batch.status, ar)}</span></h3>
    <table className="aw2-table"><caption>{t('بنود الدفعة', 'Batch items')}</caption>
      <thead><tr><th scope="col">{t('الطلب', 'Request')}</th><th scope="col">{t('المبلغ', 'Amount')}</th></tr></thead>
      <tbody>{shownItems.map((i) => <tr key={i.payableId}><td>{i.requestNumber}{canceled && i.removedByCancel ? <> <span className="aw2-badge aw2-state-bad">{t('أُزيلت بالإلغاء', 'Removed by the cancellation')}</span></> : null}</td>
        <td>{formatSar(i.amount, lang)}</td></tr>)}
        {(batch.offsets || []).map((o) => <tr key={`o-${o.receivableId}`}><td><OffsetLabel offset={o} basePath={ctx.basePath} ar={ar} locked={ctx.retryPending} />
          {canceled && o.releasedByCancel ? <> <span className="aw2-badge aw2-state-info">{t('أُفرج عنها', 'Released')}</span></> : null}</td><td>− {formatSar(o.amount, lang)}</td></tr>)}</tbody></table>
    <dl className="finance-totals">
      <dt>{t('المستحقات', 'Payables')}</dt><dd>{formatSar(batch.itemsTotal, lang)}</dd>
      <dt>{t('الخصم', 'Offsets')}</dt><dd>{formatSar(batch.offsetsTotal, lang)}</dd>
      <dt>{t('مبلغ التحويل', 'Transfer amount')}</dt><dd className="aw2-amount" data-transfer>{formatSar(batch.transferAmount, lang)}</dd>
    </dl>
    {batch.cancelReason ? <p>{t('سبب الإلغاء', 'Cancellation reason')}: {batch.cancelReason}</p> : null}
    {draft && !consistent ? <p className="aw2-badge aw2-state-bad" data-hint="total-mismatch">{t('مجموع بنود الدفعة لا يساوي مبلغ التحويل؛ لا يمكن تأكيدها. أعد التحميل أو ألغِ الدفعة.',
      'The batch rows do not add up to the transfer amount; it cannot be confirmed. Reload or cancel the batch.')}</p> : null}

    {draft && canConfirm ? <div data-form="transfer">
      <label>{t('حركة التحويل للمقاول من كشف البنك', 'Payout bank line')}
        <select name="payoutLine" value={lineId} disabled={!writesOn || transferCmd.blocked || busy} aria-invalid={Boolean(lineError)} aria-describedby={idFor('line')}
          onChange={(e) => { transferCmd.touch(); setLineError(''); setLineId(e.target.value); }}>
          <option value="">{t('اختر الحركة', 'Choose the line')}</option>
          {options.map((l) => <option key={l.id} value={l.id}>{l.bankReference} · {l.valueDate} · {formatSar(l.amount, lang)}</option>)}</select></label>
      {lineError ? <span id={idFor('line')} className="form-error">{lineError}</span> : null}
      {!options.length ? <p className="aw2-hint" data-hint="no-payout-line">{t('لا توجد حركة صرف مفتوحة لهذا المقاول بالمبلغ نفسه. سجّلها من «البنك والمطابقة» أو حمّل المزيد.',
        'No open payout line for this contractor with this amount. Record it under Bank, or load more.')}</p> : null}
      {!writesOn ? <p className="aw2-hint" role="status">{OFF_TEXT[ar ? 0 : 1]}</p> : null}
      <button type="button" className="btn-primary" data-action="confirm-transfer" disabled={!writesOn || !consistent || transferCmd.blocked || busy} onClick={confirm}>
        {t('تأكيد التحويل', 'Confirm transfer')}</button>
    </div> : null}

    {draft && !ctx.readOnly ? (canceling ? <div data-form="cancel-batch">
      <label>{t('سبب إلغاء الدفعة', 'Cancellation reason')}
        <input name="cancelReason" maxLength={1000} value={reason} disabled={cancelCmd.blocked || busy} aria-invalid={Boolean(reasonError)} aria-describedby={idFor('reason')}
          onChange={(e) => { cancelCmd.touch(); setReasonError(''); setReason(e.target.value); }} /></label>
      {reasonError ? <span id={idFor('reason')} className="form-error">{reasonError}</span> : null}
      <button type="button" className="btn-primary" data-action="confirm-cancel" disabled={!canWrite || cancelCmd.blocked || busy} onClick={cancel}>{t('تأكيد الإلغاء', 'Confirm cancellation')}</button>
      <button type="button" className="btn-light" data-action="cancel-back" disabled={cancelCmd.locked || busy} onClick={() => setCanceling(false)}>{t('رجوع', 'Back')}</button>
    </div> : <button type="button" className="btn-light" data-action="cancel-batch" disabled={!canWrite || cancelCmd.blocked || busy} onClick={() => setCanceling(true)}>{t('إلغاء الدفعة', 'Cancel batch')}</button>) : null}
  </section>;
}
