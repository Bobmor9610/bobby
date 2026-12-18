import React, { useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { money, num } from './shared';

const FOUR_EYES = new Set(['FIN_SECOND_CONFIRMATION_REQUIRED', 'FIN_OWNER_CONFIRMATION_REQUIRED']);
// The two four-eyes refusals read the same here: another accountant, or the owner, confirms the transfer.
const sendConfirm = (settlementId, body, key) => repository.settlementConfirm(settlementId, body, key).catch((e) => {
  if (FOUR_EYES.has(e?.response?.data?.code)) throw Object.assign(new Error('INST_FOUR_EYES'), { response: { status: 409, data: { code: 'INST_FOUR_EYES' } } });
  throw e;
});

// Reserve (draft), confirm the transfer (reserved) and cancel (either). Each sends the version it saw; the server refuses a moved file.
// confirmOnly: the system owner acting as admin may confirm the transfer and nothing else.
export default function SettlementActions({ lang, ctx, file, confirmOnly = false, onDone }) {
  const ar = lang === 'ar';
  const [panel, setPanel] = useState(null); // 'reserve' | 'confirm' | 'cancel'
  const [pick, setPick] = useState('');
  const [reason, setReason] = useState('');
  const done = () => { setPanel(null); setPick(''); setReason(''); onDone(); };
  const reserve = useFinanceCommand(ctx, 'settlement-reserve', { onApplied: done });
  const confirm = useFinanceCommand(ctx, 'settlement-confirm', { onApplied: done });
  const cancel = useFinanceCommand(ctx, 'settlement-cancel', { onApplied: done });
  const draft = file.status === 'draft';
  const reserved = file.status === 'reserved';
  const additionCount = (file.additions || []).filter((a) => a.active !== false).length;
  // Copper additions alone make a settlement (expectedLineCount 0); only a file with neither is empty.
  const empty = file.lineCount === 0 && additionCount === 0;
  const candidates = [...(file.transferCandidates || [])].sort((a, b) => Number(Boolean(b.numberHit)) - Number(Boolean(a.numberHit)));
  const close = () => { reserve.touch(); confirm.touch(); cancel.touch(); setPanel(null); };
  const open = (name) => () => { reserve.touch(); confirm.touch(); cancel.touch(); setPanel(name); };
  if (!draft && !reserved) return null;
  return (
    <div data-testid="settlement-actions">
      <div className="aw2-actions">
        {draft && !confirmOnly ? <button type="button" data-action="reserve" disabled={file.periodOpen || empty} onClick={open('reserve')}>{ar ? 'حجز' : 'Reserve'}</button> : null}
        {reserved ? <button type="button" data-action="confirm" onClick={open('confirm')}>{ar ? 'تأكيد الحوالة' : 'Confirm transfer'}</button> : null}
        {!confirmOnly ? <button type="button" data-action="cancel" onClick={open('cancel')}>{ar ? 'إلغاء' : 'Cancel'}</button> : null}
      </div>
      {draft && file.periodOpen ? <p>{ar ? 'الفترة ما زالت مفتوحة.' : 'The period is still open.'}</p> : null}
      {panel === 'reserve' && draft && !confirmOnly ? (
        <div className="panel" data-testid="reserve-confirm">
          <p>{ar ? `سيُحجز ${num(file.lineCount, lang)} بند${additionCount ? ` و${num(additionCount, lang)} إضافة` : ''} بصافي ${money(file.netTotal, lang)}.`
            : `This reserves ${file.lineCount} line(s)${additionCount ? ` and ${additionCount} addition(s)` : ''} with a net of ${money(file.netTotal, lang)}.`}</p>
          <button type="button" data-action="reserve-submit" disabled={reserve.busy}
            onClick={() => reserve.run(() => ({ expectedVersion: file.version, expectedLineCount: file.lineCount, expectedNet: file.netTotal }), (body, key) => repository.settlementReserve(file.settlementId, body, key))}>
            {ar ? 'تأكيد الحجز' : 'Confirm reserve'}</button>
          <button type="button" onClick={close}>{ar ? 'إغلاق' : 'Close'}</button>
        </div>) : null}
      {panel === 'confirm' && reserved ? (
        <div className="panel" data-testid="confirm-transfer">
          <p>{ar ? 'اختر الحوالة الصادرة المطابقة:' : 'Choose the matching outgoing transfer:'}</p>
          {candidates.length === 0 ? <p>{ar ? 'لا توجد حوالة مطابقة بالمبلغ.' : 'No transfer matches the amount.'}</p> : null}
          {candidates.map((c) => (
            <label key={c.bankTransactionId} data-testid={`candidate-${c.bankTransactionId}`} className="aw2-field">
              <input type="radio" name="candidate" checked={pick === String(c.bankTransactionId)} onChange={() => { confirm.touch(); setPick(String(c.bankTransactionId)); }} />
              <span>{`${c.valueDate} · ${c.bankReference || '—'}`}{c.numberHit ? ` · ${ar ? 'يطابق رقم التسوية' : 'matches the settlement number'}` : ''}</span>
            </label>))}
          <button type="button" data-action="confirm-submit" disabled={!pick || confirm.busy}
            onClick={() => confirm.run(() => ({ expectedVersion: file.version, bankTransactionId: Number(pick) }), (body, key) => sendConfirm(file.settlementId, body, key))}>
            {ar ? 'تأكيد التحويل المحدد' : 'Confirm selected transfer'}</button>
          <button type="button" onClick={close}>{ar ? 'إغلاق' : 'Close'}</button>
        </div>) : null}
      {panel === 'cancel' && !confirmOnly ? (
        <div className="panel" data-testid="cancel-panel">
          <label className="aw2-field"><span>{ar ? 'السبب' : 'Reason'}</span>
            <textarea name="reason" value={reason} onChange={(e) => { cancel.touch(); setReason(e.target.value); }} /></label>
          <button type="button" data-action="cancel-submit" disabled={reason.trim().length < 3 || cancel.busy}
            onClick={() => cancel.run(() => ({ expectedVersion: file.version, reason: reason.trim() }), (body, key) => repository.settlementCancel(file.settlementId, body, key))}>
            {ar ? 'إلغاء التسوية' : 'Cancel settlement'}</button>
          <button type="button" onClick={close}>{ar ? 'إغلاق' : 'Close'}</button>
        </div>) : null}
    </div>
  );
}
