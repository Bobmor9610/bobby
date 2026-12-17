import React, { useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { moneyField } from '../awFinance/settlementShared';
import { fromHalalas, money, num, toHalalas } from './shared';

const MAX_LINES = 500; // the Worker allocation limit

// Allocates one open receipt to selected lines of ONE statement. Suggestions come from the server; the amount defaults to the smaller of
// the receipt's available amount and the selected remaining, computed in integer halalas (never floats).
export default function AllocatePanel({ lang, ctx, receipt, onClose, onDone }) {
  const ar = lang === 'ar';
  const [suggest, setSuggest] = useState({ loading: true, error: false, data: null });
  const [statement, setStatement] = useState(null);
  const [selected, setSelected] = useState([]);
  const [typed, setTyped] = useState(null);
  const cmd = useFinanceCommand(ctx, 'allocate', { onApplied: onDone });
  useEffect(() => {
    let active = true;
    repository.bankReceiptSuggestions(receipt.bankTransactionId).then((data) => { if (active) setSuggest({ loading: false, error: false, data }); },
      () => { if (active) setSuggest({ loading: false, error: true, data: null }); });
    return () => { active = false; };
  }, [receipt.bankTransactionId]);
  const pick = (id) => repository.claimCollection(id).then((r) => { setStatement(r); setSelected([]); setTyped(null); }, () => setSuggest((s) => ({ ...s, error: true })));
  const open = (statement?.lines || []).filter((l) => toHalalas(l.due) > 0);
  const chosen = open.filter((l) => selected.includes(l.claimLineId));
  const remaining = chosen.reduce((sum, l) => sum + toHalalas(l.due), 0);
  const limit = Math.min(toHalalas(receipt.available), remaining);
  const amountText = typed === null ? (chosen.length ? fromHalalas(limit) : '') : typed;
  const field = moneyField(amountText, { ar });
  // The bound itself is moneyField's; the message below prints it in the page money format.
  const tooMuch = !field.error && Boolean(moneyField(amountText, { ar, max: fromHalalas(limit) }).error);
  const overLines = selected.length > MAX_LINES;
  const toggle = (id) => { cmd.touch(); setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id])); setTyped(null); };
  const { data } = suggest;
  return (
    <section className="panel" data-testid="allocate-panel">
      <h3>{ar ? 'مطابقة المقبوض' : 'Match receipt'} {receipt.reference || `#${receipt.bankTransactionId}`} · {money(receipt.available, lang)}</h3>
      {suggest.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : null}
      {suggest.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل المقترحات.' : 'The suggestions could not be loaded.'}</p> : null}
      {data?.ambiguous ? <p role="alert">{ar ? 'عدة مطالبات بنفس المبلغ ولا يوجد رقم مرجعي؛ تأكد قبل المطابقة.' : 'Several statements match the amount and none by number; check before matching.'}</p> : null}
      {data ? (
        <ul>{(data.candidates || []).map((c) => (
          <li key={c.statementId} data-testid={`suggestion-${c.statementId}`}>
            {`${c.number} · ${money(c.due, lang)}${c.numberHit ? (ar ? ' · الرقم مطابق' : ' · number matches') : ''}${c.amountHit ? (ar ? ' · المبلغ مطابق' : ' · amount matches') : ''}`}
            <button type="button" onClick={() => pick(c.statementId)}>{ar ? 'اختيار' : 'Choose'}</button>
          </li>))}</ul>) : null}
      {statement ? (
        <div>
          <ul>{open.map((l) => (
            <li key={l.claimLineId} data-testid={`alloc-line-${l.claimLineId}`}>
              <label><input type="checkbox" checked={selected.includes(l.claimLineId)} onChange={() => toggle(l.claimLineId)} /> {`${l.orderReference} · ${money(l.due, lang)}`}</label>
            </li>))}</ul>
          <label className="aw2-field"><span>{ar ? 'المبلغ' : 'Amount'}</span>
            <input name="allocAmount" inputMode="decimal" value={amountText} onChange={(e) => { cmd.touch(); setTyped(e.target.value); }} /></label>
          {amountText && field.error ? <p role="alert" className="aw2-error">{field.error}</p> : null}
          {tooMuch ? <p role="alert" className="aw2-error">{ar ? `المبلغ أكبر من المتاح أو المتبقي (${money(fromHalalas(limit), lang)}).` : `The amount is above what is available or remaining (${money(fromHalalas(limit), lang)}).`}</p> : null}
          {overLines ? <p role="alert" className="aw2-error" data-testid="alloc-limit-hint">{ar ? `الحد الأقصى ${num(MAX_LINES, lang)} بندًا في المطابقة الواحدة. ألغِ تحديد بعضها.` : `At most ${MAX_LINES} lines per match. Unselect some.`}</p> : null}
          <button type="button" data-action="allocate-submit" disabled={!chosen.length || overLines || Boolean(field.error) || tooMuch || cmd.busy}
            onClick={() => cmd.run(() => ({ statementId: statement.statementId, lineIds: chosen.map((l) => l.claimLineId), amount: field.value }),
              (body, key) => repository.bankAllocate(receipt.bankTransactionId, body, key))}>{ar ? 'تخصيص' : 'Allocate'}</button>
        </div>) : null}
      <button type="button" onClick={onClose}>{ar ? 'إغلاق' : 'Close'}</button>
    </section>
  );
}
