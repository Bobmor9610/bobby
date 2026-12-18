import React, { useCallback, useEffect, useRef, useState } from 'react';
import repository from '../../repositories/copperClaimsRepository';
import CopperClaimPanel, { COPPER_STATUS_WORDS, shownApproved } from './CopperClaimPanel';
import CopperInvoicePanel, { MAX_INVOICE_CLAIMS } from './CopperInvoicePanel';
import { money, num, word } from './shared';

const PAGE = 50;
// Status tabs (design §6). "decided" holds the claims Zamil answered that still need the final decision; the Worker filters one
// status at a time, so it has its own status chips. "billable" is the Worker's billable=true (ruling C13: zamil_approved, or final with
// an approved amount above 0, and not billed; a partial claim is not billable). There the accountant selects claims for a copper invoice
// (CopperInvoicePanel, which also lists the invoices).
export const COPPER_TABS = {
  recorded: { title: ['جديدة', 'New'], query: () => ({ status: 'recorded' }) },
  submitted: { title: COPPER_STATUS_WORDS.submitted, query: () => ({ status: 'submitted' }) },
  decided: { title: ['مفتوحة بعد القرار', 'Open after a decision'], query: (status) => ({ status }) },
  final: { title: ['نهائية', 'Final'], query: () => ({ status: 'final' }) },
  billable: { title: ['قابلة للفوترة', 'Billable'], query: () => ({ billable: true }) },
};
const DECIDED_STATUSES = ['zamil_partial', 'zamil_rejected', 'zamil_approved'];
// An invoice takes up to MAX_INVOICE_CLAIMS claims: a picked claim can always be unpicked, a new one only below the limit.
export const canPick = (selected, claimId) => selected.has(claimId) || selected.size < MAX_INVOICE_CLAIMS;
export function toggleSelection(selected, row) {
  if (!canPick(selected, row.claimId)) return selected;
  const next = new Map(selected);
  if (next.has(row.claimId)) next.delete(row.claimId); else next.set(row.claimId, row);
  return next;
}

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
  // The claims picked for an invoice, by id. selectionVersion moves only on the user's own clicks, so a reload does not start a new command.
  const [selected, setSelected] = useState(() => new Map());
  const [selectionVersion, setSelectionVersion] = useState(0);
  // How many picked claims the last reload dropped (no longer in the loaded list); shown until the user picks again or changes tab.
  const [dropped, setDropped] = useState(0);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const query = COPPER_TABS[tab].query(decided);
  const queryKey = JSON.stringify(query);
  const load = useCallback(() => {
    const n = ++ask.current;
    setState({ loading: true, error: false, rows: [], nextCursor: null });
    return repository.claims({ ...JSON.parse(queryKey), limit: PAGE }).then(
      (r) => {
        if (n !== ask.current) return;
        const rows = r?.items || [];
        setState({ loading: false, error: false, rows, nextCursor: r?.nextCursor ?? null });
        // Keep only the picked claims the fresh list still has, with their fresh figures (a billed or changed claim drops or updates).
        // A reload fetches the first page only, so picks from later pages drop too: say how many, never silently.
        const old = selectedRef.current;
        if (old.size) {
          const fresh = new Map(rows.map((x) => [x.claimId, x]));
          const next = new Map([...old.keys()].filter((k) => fresh.has(k)).map((k) => [k, fresh.get(k)]));
          selectedRef.current = next;
          setSelected(next);
          setDropped(old.size - next.size);
        }
      },
      () => { if (n === ask.current) setState({ loading: false, error: true, rows: [], nextCursor: null }); });
  }, [queryKey]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setSelected(new Map()); setDropped(0); }, [tab]);
  const selecting = tab === 'billable' && !readOnly;
  const toggle = (r) => { setSelected((old) => toggleSelection(old, r)); setSelectionVersion((v) => v + 1); setDropped(0); };
  // A created invoice billed every picked claim: the selection is done, not "changed". Clear it before the reload so the reload
  // drops nothing and shows no notice (a 409 keeps the selection and the notice).
  const created = useCallback(() => { const empty = new Map(); selectedRef.current = empty; setSelected(empty); setDropped(0); }, []);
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
        <div className="aw2-tabs" data-testid="copper-decided" role="group" aria-label={ar ? 'حالات ما بعد قرار الزامل' : 'Statuses after the Zamil decision'}>
          {DECIDED_STATUSES.map((s) => (
            <button key={s} type="button" data-status={s} aria-pressed={s === decided} className={s === decided ? 'is-active' : undefined} onClick={() => setDecided(s)}>
              {word(COPPER_STATUS_WORDS, s, lang)}</button>))}
        </div>) : null}
      {selecting && dropped > 0 ? (
        <p className="aw2-hint" role="status" data-testid="copper-selection-notice">
          {ar ? `تغيّرت القائمة – راجع اختيارك (أُزيلت ${num(dropped, lang)} من المطالبات المختارة)`
            : `The list changed; review your selection (${dropped} selected claim(s) removed)`}</p>) : null}
      {state.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : null}
      {state.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل مطالبات النحاس.' : 'The copper claims could not be loaded.'}</p> : null}
      {!state.loading && !state.error && state.rows.length === 0 ? <p role="status">{ar ? 'لا توجد مطالبات.' : 'No claims.'}</p> : null}
      {state.rows.length ? (
        <table>
          <thead><tr>{selecting ? <th>{ar ? 'اختيار' : 'Select'}</th> : null}{(ar ? ['الطلب', 'المقاول', 'الأمتار', 'الإيصال', 'رقم الزامل', 'المعتمد', 'الحالة', '']
            : ['Order', 'Contractor', 'Metres', 'Receipt', 'Zamil no.', 'Approved', 'Status', '']).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>{state.rows.map((r) => (
            <tr key={r.claimId} data-testid={`copper-row-${r.claimId}`}>
              {selecting ? (
                <td><input type="checkbox" name="select" aria-label={`${ar ? 'اختيار للفاتورة' : 'Select for the invoice'}: ${r.orderReference || `#${r.serviceOrderId}`}${r.zamilRequestNumber ? ` · ${r.zamilRequestNumber}` : ''}`} checked={selected.has(r.claimId)}
                  disabled={!canPick(selected, r.claimId)} onChange={() => toggle(r)} /></td>) : null}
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
      {tab === 'billable' ? (
        <CopperInvoicePanel lang={lang} readOnly={readOnly} selected={[...selected.values()]} selectionVersion={selectionVersion}
          accountName={(id) => (lookups?.accountName ? lookups.accountName(id) : `#${id}`)} onChanged={load} onCreated={created} />) : null}
    </div>
  );
}
