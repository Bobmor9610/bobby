import React, { useCallback, useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import AllocatePanel from './AllocatePanel';
import { money, useSectionCtx } from './shared';

const PAGE = 100;

// Open bank receipts (money in, not yet fully allocated): assign one to an account, or match it to a statement's lines.
export default function ReceiptsPanel({ lang = 'ar', readOnly = false, lookups }) {
  const ar = lang === 'ar';
  const [state, setState] = useState({ loading: true, error: false, items: [] });
  const [panel, setPanel] = useState(null); // { kind: 'assign' | 'match', receipt }
  const [account, setAccount] = useState('');
  const load = useCallback(() => repository.bankReceipts({ limit: PAGE }).then(
    (r) => setState({ loading: false, error: false, items: r || [] }), () => setState((s) => ({ ...s, loading: false, error: true }))), []);
  useEffect(() => { load(); }, [load]);
  const { ctx, message } = useSectionCtx(lang, load);
  const done = () => { setPanel(null); load(); };
  const assign = useFinanceCommand(ctx, 'assign', { onApplied: done });
  const more = () => repository.bankReceipts({ limit: PAGE, cursor: state.items[state.items.length - 1].bankTransactionId })
    .then((r) => setState((s) => ({ ...s, items: [...s.items, ...(r || [])] })), () => setState((s) => ({ ...s, error: true })));
  if (state.loading) return <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>;
  return (
    <section data-testid="receipts">
      <h3>{ar ? 'مقبوضات مفتوحة' : 'Open receipts'}</h3>
      {state.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل المقبوضات.' : 'The receipts could not be loaded.'}</p> : null}
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      <table>
        <thead><tr>{(ar ? ['التاريخ', 'المبلغ', 'المتاح', 'المرجع', 'الطرف', 'العميل', ''] : ['Date', 'Amount', 'Available', 'Reference', 'Counterparty', 'Account', '']).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{state.items.map((r) => (
          <tr key={r.bankTransactionId} data-testid={`receipt-${r.bankTransactionId}`}>
            <td>{r.valueDate}</td><td>{money(r.amount, lang)}</td><td>{money(r.available, lang)}</td><td>{r.reference || '—'}</td><td>{r.counterparty || '—'}</td>
            <td>{r.customerAccountId ? lookups.accountName(r.customerAccountId) : '—'}</td>
            <td>{!readOnly ? (
              <>
                <button type="button" data-action="assign" onClick={() => { assign.touch(); setAccount(''); setPanel({ kind: 'assign', receipt: r }); }}>{ar ? 'ربط بعميل' : 'Assign'}</button>
                <button type="button" data-action="match" onClick={() => setPanel({ kind: 'match', receipt: r })}>{ar ? 'مطابقة' : 'Match'}</button>
              </>) : null}</td>
          </tr>))}</tbody>
      </table>
      {state.items.length >= PAGE && state.items.length % PAGE === 0 ? <button type="button" onClick={more}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
      {!readOnly && panel?.kind === 'assign' ? (
        <form className="panel" onSubmit={(e) => e.preventDefault()}>
          <label className="aw2-field"><span>{ar ? 'العميل' : 'Account'}</span>
            <select name="assignAccount" value={account} onChange={(e) => { assign.touch(); setAccount(e.target.value); }}>
              <option value="">—</option>{(lookups.accounts || []).map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}</select></label>
          <button type="button" data-action="assign-submit" disabled={!account || assign.busy}
            onClick={() => assign.run(() => ({ customerAccountId: Number(account) }), (body, key) => repository.bankAssign(panel.receipt.bankTransactionId, body, key))}>{ar ? 'حفظ الربط' : 'Save'}</button>
          <button type="button" onClick={() => setPanel(null)}>{ar ? 'إغلاق' : 'Close'}</button>
        </form>) : null}
      {!readOnly && panel?.kind === 'match' ? <AllocatePanel key={panel.receipt.bankTransactionId} lang={lang} ctx={ctx} receipt={panel.receipt} onClose={() => setPanel(null)} onDone={done} /> : null}
    </section>
  );
}
