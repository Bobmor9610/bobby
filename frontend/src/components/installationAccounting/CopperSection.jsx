import React, { useCallback, useEffect, useRef, useState } from 'react';
import repository from '../../repositories/copperClaimsRepository';
import CopperClaimPanel, { COPPER_STATUS_WORDS, shownApproved } from './CopperClaimPanel';
import { money, word } from './shared';

const PAGE = 50;
// Status tabs (design §6). "decided" holds the claims Zamil answered that still need the final decision; the Worker filters one
// status at a time, so it has its own status chips. "billable" is the Worker's billable=true (ruling C13: zamil_approved, or final with
// an approved amount above 0, and not billed; a partial claim is not billable). Copper invoices come with task 9.
export const COPPER_TABS = {
  recorded: { title: ['جديدة', 'New'], query: () => ({ status: 'recorded' }) },
  submitted: { title: COPPER_STATUS_WORDS.submitted, query: () => ({ status: 'submitted' }) },
  decided: { title: ['مفتوحة بعد القرار', 'Open after a decision'], query: (status) => ({ status }) },
  final: { title: ['نهائية', 'Final'], query: () => ({ status: 'final' }) },
  billable: { title: ['قابلة للفوترة', 'Billable'], query: () => ({ billable: true }) },
};
const DECIDED_STATUSES = ['zamil_partial', 'zamil_rejected', 'zamil_approved'];

// The accountant's «النحاس» section: claims by status tab, paged by nextCursor; a row opens CopperClaimPanel.
export default function CopperSection({ lang = 'ar', readOnly = false, lookups }) {
  const ar = lang === 'ar';
  const [tab, setTab] = useState('recorded');
  const [decided, setDecided] = useState(DECIDED_STATUSES[0]);
  const [state, setState] = useState({ loading: true, error: false, rows: [], nextCursor: null });
  const [openId, setOpenId] = useState(null);
  const ask = useRef(0);
  const moreInFlight = useRef(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const query = COPPER_TABS[tab].query(decided);
  const queryKey = JSON.stringify(query);
  const load = useCallback(() => {
    const n = ++ask.current;
    setState({ loading: true, error: false, rows: [], nextCursor: null });
    return repository.claims({ ...JSON.parse(queryKey), limit: PAGE }).then(
      (r) => { if (n === ask.current) setState({ loading: false, error: false, rows: r?.items || [], nextCursor: r?.nextCursor ?? null }); },
      () => { if (n === ask.current) setState({ loading: false, error: true, rows: [], nextCursor: null }); });
  }, [queryKey]);
  useEffect(() => { load(); }, [load]);
  // One page request at a time: a second click while one is in flight does nothing, so no page is appended twice.
  const more = () => {
    if (moreInFlight.current) return undefined;
    moreInFlight.current = true; setLoadingMore(true);
    const n = ask.current;
    const done = () => { moreInFlight.current = false; setLoadingMore(false); };
    return repository.claims({ ...query, limit: PAGE, cursor: state.nextCursor }).then(
      (r) => { if (n === ask.current) setState((s) => ({ ...s, rows: [...s.rows, ...(r?.items || [])], nextCursor: r?.nextCursor ?? null })); },
      () => { if (n === ask.current) setState((s) => ({ ...s, error: true })); }).finally(done);
  };
  // The page lookups first (one call per page); the row's own name if the contractor is not in them.
  const contractorName = (r) => (lookups?.contractors?.some((c) => String(c.id) === String(r.contractorTechnicianId))
    ? lookups.contractorName(r.contractorTechnicianId) : (r.contractorName || `#${r.contractorTechnicianId}`));
  if (openId) {
    return <CopperClaimPanel lang={lang} readOnly={readOnly} claimId={openId} contractorName={contractorName}
      onBack={() => { setOpenId(null); load(); }} />;
  }
  return (
    <div data-testid="section-copper">
      <nav className="aw2-tabs" aria-label={ar ? 'حالات مطالبات النحاس' : 'Copper claim statuses'}>
        {Object.keys(COPPER_TABS).map((t) => (
          <button key={t} type="button" data-tab={t} aria-pressed={t === tab} className={t === tab ? 'is-active' : undefined} onClick={() => setTab(t)}>
            {COPPER_TABS[t].title[ar ? 0 : 1]}</button>))}
      </nav>
      {tab === 'decided' ? (
        <div className="aw2-tabs" data-testid="copper-decided">
          {DECIDED_STATUSES.map((s) => (
            <button key={s} type="button" data-status={s} aria-pressed={s === decided} className={s === decided ? 'is-active' : undefined} onClick={() => setDecided(s)}>
              {word(COPPER_STATUS_WORDS, s, lang)}</button>))}
        </div>) : null}
      {state.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : null}
      {state.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل مطالبات النحاس.' : 'The copper claims could not be loaded.'}</p> : null}
      {!state.loading && !state.error && state.rows.length === 0 ? <p role="status">{ar ? 'لا توجد مطالبات.' : 'No claims.'}</p> : null}
      {state.rows.length ? (
        <table>
          <thead><tr>{(ar ? ['الطلب', 'المقاول', 'الأمتار', 'الإيصال', 'رقم الزامل', 'المعتمد', 'الحالة', '']
            : ['Order', 'Contractor', 'Metres', 'Receipt', 'Zamil no.', 'Approved', 'Status', '']).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>{state.rows.map((r) => (
            <tr key={r.claimId} data-testid={`copper-row-${r.claimId}`}>
              <td>{r.orderReference || `#${r.serviceOrderId}`}</td>
              <td>{contractorName(r)}</td>
              <td>{money(r.meters, lang)}</td>
              <td>{money(r.receiptAmount, lang)}</td>
              <td>{r.zamilRequestNumber || '—'}</td>
              <td>{shownApproved(r) ? money(r.approvedAmount, lang) : '—'}</td>
              <td>{word(COPPER_STATUS_WORDS, r.status, lang)}</td>
              <td><button type="button" data-action="open" onClick={() => setOpenId(r.claimId)}>{ar ? 'فتح' : 'Open'}</button></td>
            </tr>))}</tbody>
        </table>) : null}
      {state.nextCursor ? <button type="button" data-action="more" disabled={loadingMore} onClick={more}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
    </div>
  );
}
