import React, { useCallback, useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import ContractorPay from './ContractorPay';
import DeductionsPanel from './DeductionsPanel';
import SettlementFile from './SettlementFile';
import { CYCLE_WORDS, money, num, useSectionCtx, word } from './shared';

const STATUS_WORDS = { draft: ['مسودة', 'Draft'], reserved: ['محجوزة', 'Reserved'] };

// One row per contractor: cycle, awaiting and ready counts (with the ready copper reimbursements beside them), and the open drafts and reservations (each opens its file).
// The badge opens the deductions panel; "المستحقات" opens the contractor's pay tab.
export default function SettlementsSection({ lang = 'ar', readOnly = false, canConfirm = false, lookups }) {
  const ar = lang === 'ar';
  const [state, setState] = useState({ loading: true, error: false, data: null });
  const [view, setView] = useState({ kind: 'overview' });
  const load = useCallback(() => repository.settlements().then(
    (r) => setState({ loading: false, error: false, data: r }), () => setState({ loading: false, error: true, data: null })), []);
  useEffect(() => { load(); }, [load]);
  const { ctx, message } = useSectionCtx(lang, load);
  const cycle = useFinanceCommand(ctx, 'settlement-cycle', { onApplied: load });
  const back = () => { setView({ kind: 'overview' }); load(); };
  if (view.kind === 'file') return <SettlementFile lang={lang} readOnly={readOnly} canConfirm={canConfirm} lookups={lookups} settlementId={view.id} onBack={back} />;
  if (view.kind === 'pay') return <ContractorPay lang={lang} readOnly={readOnly} lookups={lookups} contractorId={view.id} onBack={back} />;
  if (view.kind === 'deductions') return <DeductionsPanel lang={lang} readOnly={readOnly} lookups={lookups} contractorId={view.id} onBack={back} />;
  if (state.loading) return <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>;
  if (state.error) return <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل التسويات.' : 'The settlements could not be loaded.'}</p>;
  const { settlements = [], contractors = [], suggestedDeductions = 0 } = state.data || {};
  const ids = [...new Set([...contractors.map((c) => c.contractorTechnicianId), ...settlements.map((s) => s.contractorTechnicianId)])].sort((a, b) => a - b);
  const firstContractor = ids[0] ?? lookups.contractors?.[0]?.id;
  return (
    <div data-testid="section-settlements">
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      <div className="aw2-actions">
        <button type="button" data-testid="suggested-badge" className="aw2-badge aw2-state-info" disabled={!firstContractor} onClick={() => setView({ kind: 'deductions', id: firstContractor })}>
          {ar ? `خصومات مقترحة: ${num(suggestedDeductions, lang)}` : `Suggested deductions: ${suggestedDeductions}`}</button>
      </div>
      <table>
        <thead><tr>{(ar ? ['المقاول', 'الدورة', 'بانتظار التحصيل', 'جاهز', 'المسودات والحجوزات', ''] : ['Contractor', 'Cycle', 'Awaiting collection', 'Ready', 'Drafts and reservations', '']).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{ids.map((id) => {
          const c = contractors.find((x) => x.contractorTechnicianId === id) || {};
          const mine = settlements.filter((s) => s.contractorTechnicianId === id);
          return (
            <tr key={id} data-testid={`settlement-row-${id}`}>
              <td>{lookups.contractorName(id)}</td>
              <td>{readOnly || !c.cycle ? word(CYCLE_WORDS, c.cycle, lang) : (
                <select name="cycle" aria-label={ar ? 'الدورة' : 'Cycle'} value={c.cycle} disabled={cycle.busy}
                  onChange={(e) => { cycle.touch(); cycle.run(() => ({ cycle: e.target.value }), (body, key) => repository.settlementCycle(id, body, key)); }}>
                  {Object.keys(CYCLE_WORDS).map((k) => <option key={k} value={k}>{word(CYCLE_WORDS, k, lang)}</option>)}</select>)}</td>
              <td data-testid="awaiting">{num(c.awaitingCount ?? 0, lang)}</td>
              <td><span data-testid="ready">{num(c.readyCount ?? 0, lang)}</span>{c.copperReadyCount ? (<>{' '}
                <span data-testid="copper-ready" className="aw2-badge">{`${ar ? 'نحاس' : 'Copper'}: ${num(c.copperReadyCount, lang)} · ${money(c.copperReadyTotal, lang)}`}</span></>) : null}</td>
              <td data-testid="open-files">{mine.length ? mine.map((s) => (
                <span key={s.settlementId}>{`${s.number} · ${word(STATUS_WORDS, s.status, lang)} · ${money(s.netTotal, lang)}`}{' '}
                  <button type="button" data-action="open" onClick={() => setView({ kind: 'file', id: s.settlementId })}>{ar ? 'فتح' : 'Open'}</button> </span>)) : '—'}</td>
              <td><button type="button" data-action="open-pay" onClick={() => setView({ kind: 'pay', id })}>{ar ? 'المستحقات' : 'Pay'}</button></td>
            </tr>);
        })}</tbody>
      </table>
    </div>
  );
}
