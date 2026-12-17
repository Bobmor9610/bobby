import React, { useCallback, useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import ClaimStatement from './ClaimStatement';
import { CYCLE_WORDS, money, num, useSectionCtx, word } from './shared';

// One row per customer account: cycle, the open draft, what is still unbilled, and pending corrections. A statement opens in ClaimStatement.
export default function ClaimsSection({ lang = 'ar', readOnly = false, lookups }) {
  const ar = lang === 'ar';
  const [state, setState] = useState({ loading: true, error: false, rows: [] });
  const [statementId, setStatementId] = useState(null);
  const load = useCallback(() => repository.claims().then(
    (r) => setState({ loading: false, error: false, rows: r || [] }), () => setState({ loading: false, error: true, rows: [] })), []);
  useEffect(() => { load(); }, [load]);
  const { ctx, message } = useSectionCtx(lang, load);
  const cycle = useFinanceCommand(ctx, 'claim-cycle', { onApplied: load });
  if (statementId) return <ClaimStatement lang={lang} readOnly={readOnly} lookups={lookups} statementId={statementId} onBack={() => { setStatementId(null); load(); }} />;
  if (state.loading) return <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>;
  if (state.error) return <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل المطالبات.' : 'The claims could not be loaded.'}</p>;
  const open = (id) => <button type="button" data-action="open" onClick={() => setStatementId(id)}>{ar ? 'فتح' : 'Open'}</button>;
  return (
    <div data-testid="section-claims">
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      <table>
        <thead><tr>{(ar ? ['العميل', 'الدورة', 'المسودة المفتوحة', 'غير مفوتر', 'التصحيحات'] : ['Account', 'Cycle', 'Open draft', 'Unbilled', 'Corrections']).map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{state.rows.map((r) => (
          <tr key={r.customerAccountId} data-testid={`claim-row-${r.customerAccountId}`}>
            <td>{lookups.accountName(r.customerAccountId)}</td>
            <td>{readOnly ? word(CYCLE_WORDS, r.cycle, lang) : (
              <select name="cycle" aria-label={ar ? 'الدورة' : 'Cycle'} value={r.cycle} disabled={cycle.busy}
                onChange={(e) => { cycle.touch(); cycle.run(() => ({ cycle: e.target.value }), (body, key) => repository.claimCycle(r.customerAccountId, body, key)); }}>
                {Object.keys(CYCLE_WORDS).map((k) => <option key={k} value={k}>{word(CYCLE_WORDS, k, lang)}</option>)}</select>)}</td>
            <td data-testid="claim-draft">{r.openDraft ? <>{`${r.openDraft.periodStart} → ${r.openDraft.periodEnd}`} {open(r.openDraft.statementId)}</> : '—'}</td>
            <td data-testid="claim-unbilled">{r.unbilled?.count ? `${num(r.unbilled.count, lang)} · ${money(r.unbilled.netTotal, lang)} · ${r.unbilled.oldestExecutionDate || '—'}` : '—'}</td>
            <td data-testid="claim-correction">{(r.corrections || []).length ? (r.corrections).map((c) => (
              <span key={c.statementId}>{`${c.number} · ${num(c.lineCount, lang)} · ${money(c.grossTotal, lang)}`} {open(c.statementId)} </span>)) : '—'}</td>
          </tr>))}</tbody>
      </table>
    </div>
  );
}
