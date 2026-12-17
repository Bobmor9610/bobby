import React, { useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { moneyField } from '../awFinance/settlementShared';

const KINDS = { dispute: ['نزاع', 'Dispute'], dispute_cleared: ['إنهاء النزاع', 'Dispute cleared'], write_off: ['إعدام جزء من المطالبة', 'Write-off'] };

// Adjusts one issued claim line: a dispute or write-off with an amount, or clearing an open dispute (no amount). Reason is at least 3 characters.
export default function LineAdjustmentForm({ lang, ctx, line, onDone, onCancel }) {
  const ar = lang === 'ar';
  const [form, setForm] = useState({ kind: 'dispute', amount: '', reason: '' });
  const cmd = useFinanceCommand(ctx, 'line-adjustment', { onApplied: onDone });
  const edit = (name) => (e) => { cmd.touch(); setForm((f) => ({ ...f, [name]: e.target.value })); };
  const needsAmount = form.kind !== 'dispute_cleared';
  const amount = moneyField(form.amount, { ar });
  const invalid = (needsAmount && Boolean(amount.error)) || form.reason.trim().length < 3;
  return (
    <form className="panel" data-form="line-adjustment" onSubmit={(e) => e.preventDefault()}>
      <h3>{ar ? 'تسوية بند' : 'Adjust line'} {line.orderReference}</h3>
      <label className="aw2-field"><span>{ar ? 'النوع' : 'Kind'}</span><select name="adjKind" value={form.kind} onChange={edit('kind')}>
        {Object.keys(KINDS).map((k) => <option key={k} value={k}>{KINDS[k][ar ? 0 : 1]}</option>)}</select></label>
      {needsAmount ? (
        <label className="aw2-field"><span>{ar ? 'المبلغ' : 'Amount'}</span><input name="adjAmount" inputMode="decimal" value={form.amount} onChange={edit('amount')} /></label>) : null}
      <label className="aw2-field"><span>{ar ? 'السبب' : 'Reason'}</span><textarea name="adjReason" value={form.reason} onChange={edit('reason')} /></label>
      {needsAmount && form.amount && amount.error ? <p role="alert" className="aw2-error">{amount.error}</p> : null}
      <button type="button" data-action="adjust-submit" disabled={invalid || cmd.busy}
        onClick={() => cmd.run(() => ({ kind: form.kind, ...(needsAmount ? { amount: amount.value } : {}), reason: form.reason.trim() }),
          (body, key) => repository.claimLineAdjustment(line.lineId, body, key))}>{ar ? 'حفظ التسوية' : 'Save adjustment'}</button>
      <button type="button" onClick={onCancel}>{ar ? 'إغلاق' : 'Close'}</button>
    </form>
  );
}
