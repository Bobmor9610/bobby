import React, { useCallback, useEffect, useRef, useState } from 'react';
import repository from '../../repositories/copperClaimsRepository';
import instRepository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { fromHalalas, money, num, toHalalas, useSectionCtx, word } from './shared';
import { riyadhDateTime } from '../../utils/riyadhDate';

const PAGE = 50;
// inst_create_copper_invoice takes 1 to 200 claims of one customer account.
export const MAX_INVOICE_CLAIMS = 200;
export const INVOICE_STATUS_WORDS = { draft: ['مسودة', 'Draft'], issued: ['صادرة', 'Issued'], cancelled: ['ملغاة', 'Cancelled'] };

// installation_settings.vat_rate (numeric(5,4), 0 <= rate < 1) as an integer count of ten-thousandths, by string work. Not a rate -> null.
export function rateUnits(value) {
  const match = /^0?(?:\.(\d{1,4}))?$/.exec(String(value ?? '').trim());
  if (!match || String(value).trim() === '' || String(value).trim() === '.') return null;
  return Number((match[1] || '').padEnd(4, '0'));
}

// The invoice inst_create_copper_invoice would write (ruling C16): each line's net is the claim's approved amount, each line's VAT is
// round(net x rate, 2) (Postgres rounds half away from zero; every amount here is positive, so half up), and the totals are the sums
// of the lines. All in integer halalas. Without a rate the VAT and gross are null (the server computes them).
export function invoicePreview(claims, rate) {
  const units = rate === null || rate === undefined ? null : rateUnits(rate);
  let net = 0; let vat = 0;
  claims.forEach((c) => {
    const line = toHalalas(c.approvedAmount);
    net += line;
    if (units !== null) vat += Math.floor((line * units + 5000) / 10000);
  });
  return { count: claims.length, net: fromHalalas(net), vat: units === null ? null : fromHalalas(vat), gross: units === null ? null : fromHalalas(net + vat) };
}

function CreateBox({ lang, ctx, selected, selectionVersion, accountName, rate, onCreated, onDone }) {
  const ar = lang === 'ar';
  // onCreated (the section clears its selection) runs before onDone reloads, so the reload has nothing to drop.
  const cmd = useFinanceCommand(ctx, 'copper-invoice-create', { onApplied: () => { onCreated?.(); onDone(); } });
  // A new selection is a new intent: drop any frozen {key, body} from an earlier failed try. Reloads do not bump the version.
  const seen = useRef(selectionVersion);
  useEffect(() => { if (seen.current !== selectionVersion) { seen.current = selectionVersion; cmd.touch(); } }, [selectionVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!selected.length) return null;
  const p = invoicePreview(selected, rate);
  const accounts = [...new Set(selected.map((c) => String(c.customerAccountId)))];
  const oneAccount = accounts.length === 1;
  const tooMany = selected.length > MAX_INVOICE_CLAIMS;
  const later = ar ? 'تُحسب عند الإنشاء' : 'Computed on create';
  const build = () => ({ claimIds: selected.map((c) => c.claimId), expectedNet: p.net });
  return (
    <section className="panel" data-testid="copper-invoice-preview">
      <h3>{ar ? 'فاتورة نحاس جديدة' : 'New copper invoice'}{oneAccount ? ` · ${accountName(accounts[0])}` : ''}</h3>
      <p>
        {ar ? 'عدد المطالبات' : 'Claims'}: <span data-testid="preview-count">{num(p.count, lang)}</span>
        {' · '}{ar ? 'الصافي' : 'Net'}: <span data-testid="preview-net">{money(p.net, lang)}</span>
        {' · '}{ar ? 'الضريبة' : 'VAT'}: <span data-testid="preview-vat">{p.vat === null ? later : money(p.vat, lang)}</span>
        {' · '}{ar ? 'الإجمالي' : 'Gross'}: <span data-testid="preview-gross">{p.gross === null ? later : money(p.gross, lang)}</span>
      </p>
      {!oneAccount ? <p className="aw2-hint" role="status" data-testid="copper-invoice-hint">{ar ? 'اختر مطالبات حساب واحد' : 'Select the claims of one account'}</p> : null}
      {tooMany ? <p className="aw2-hint" role="status">{ar ? `الحد ${MAX_INVOICE_CLAIMS} مطالبة في الفاتورة` : `At most ${MAX_INVOICE_CLAIMS} claims per invoice`}</p> : null}
      <button type="button" data-action="invoice-create" disabled={!oneAccount || tooMany || cmd.busy || cmd.blocked}
        onClick={() => cmd.run(build, (body, key) => repository.invoiceCreate(body, key))}>{ar ? 'إنشاء فاتورة' : 'Create invoice'}</button>
    </section>
  );
}

function NumberForm({ lang, ctx, invoice, onDone }) {
  const ar = lang === 'ar';
  const [number, setNumber] = useState('');
  const cmd = useFinanceCommand(ctx, `copper-invoice-number-${invoice.invoiceId}`, { onApplied: onDone });
  return (
    <span data-form="copper-invoice-number">
      <input name="invoiceNumber" maxLength={60} aria-label={ar ? 'رقم فاتورة دفترة' : 'Daftra invoice number'} value={number}
        onChange={(e) => { cmd.touch(); setNumber(e.target.value); }} />
      <button type="button" data-action="invoice-number" disabled={!number.trim() || cmd.busy || cmd.blocked}
        onClick={() => cmd.run(() => ({ expectedVersion: invoice.version, invoiceNumber: number.trim() }),
          (body, key) => repository.invoiceNumber(invoice.invoiceId, body, key))}>{ar ? 'رقم فاتورة دفترة' : 'Daftra invoice number'}</button>
    </span>
  );
}

function CancelForm({ lang, ctx, invoice, onDone }) {
  const ar = lang === 'ar';
  const [reason, setReason] = useState('');
  const cmd = useFinanceCommand(ctx, `copper-invoice-cancel-${invoice.invoiceId}`, { onApplied: onDone });
  return (
    <span data-form="copper-invoice-cancel">
      <input name="invoiceCancelReason" maxLength={500} aria-label={ar ? 'سبب الإلغاء (3 أحرف على الأقل)' : 'Cancel reason (at least 3 characters)'}
        placeholder={ar ? 'سبب الإلغاء' : 'Cancel reason'} value={reason} onChange={(e) => { cmd.touch(); setReason(e.target.value); }} />
      <button type="button" data-action="invoice-cancel" disabled={reason.trim().length < 3 || cmd.busy || cmd.blocked}
        onClick={() => cmd.run(() => ({ expectedVersion: invoice.version, reason: reason.trim() }),
          (body, key) => repository.invoiceCancel(invoice.invoiceId, body, key))}>{ar ? 'إلغاء' : 'Cancel'}</button>
    </span>
  );
}

// Copper invoices (copper B, task 9): the preview and create for the claims selected in the billable tab, and the invoices list.
// A draft takes the number of the invoice issued in Daftra (draft -> issued) or a cancel with a reason; an issued invoice cannot be
// cancelled in RentIT and shows only its number. Every 409 reloads the invoices and tells the section to reload its claims.
export default function CopperInvoicePanel({ lang = 'ar', readOnly = false, selected = [], selectionVersion = 0, accountName = (id) => `#${id}`, onChanged, onCreated }) {
  const ar = lang === 'ar';
  const [rate, setRate] = useState(null);
  const [state, setState] = useState({ loading: true, error: false, rows: [], nextCursor: null });
  const [loadingMore, setLoadingMore] = useState(false);
  const ask = useRef(0);
  const moreInFlight = useRef(false);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => {
    let active = true;
    // GET /settings returns vatRate (installation_settings.vat_rate, read-only, e.g. '0.1500'; ruling C20). Absent or unreadable: no VAT preview.
    instRepository.settings().then((s) => { if (active) setRate(s?.vatRate ?? null); }, () => {});
    return () => { active = false; };
  }, []);
  const load = useCallback(() => {
    const n = ++ask.current;
    return repository.invoices({ limit: PAGE }).then(
      (r) => { if (n === ask.current) setState({ loading: false, error: false, rows: r?.items || [], nextCursor: r?.nextCursor ?? null }); },
      () => { if (n === ask.current) setState({ loading: false, error: true, rows: [], nextCursor: null }); });
  }, []);
  useEffect(() => { load(); }, [load]);
  const reloadAll = useCallback(() => { load(); changed.current?.(); }, [load]);
  const { ctx, message } = useSectionCtx(lang, reloadAll);
  const more = () => {
    if (moreInFlight.current) return undefined;
    moreInFlight.current = true; setLoadingMore(true);
    const n = ask.current;
    return repository.invoices({ limit: PAGE, cursor: state.nextCursor }).then(
      (r) => { if (n === ask.current) setState((s) => ({ ...s, rows: [...s.rows, ...(r?.items || [])], nextCursor: r?.nextCursor ?? null })); },
      () => { if (n === ask.current) setState((s) => ({ ...s, error: true })); })
      .finally(() => { moreInFlight.current = false; setLoadingMore(false); });
  };
  return (
    <div data-testid="copper-invoices">
      {message ? <p role="alert" className="aw2-error" data-testid="copper-invoice-message">{message}</p> : null}
      {!readOnly ? <CreateBox lang={lang} ctx={ctx} selected={selected} selectionVersion={selectionVersion} accountName={accountName} rate={rate} onCreated={onCreated} onDone={reloadAll} /> : null}
      <h3>{ar ? 'فواتير النحاس' : 'Copper invoices'}</h3>
      {state.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : null}
      {state.error ? <p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل فواتير النحاس.' : 'The copper invoices could not be loaded.'}</p> : null}
      {!state.loading && !state.error && state.rows.length === 0 ? <p role="status">{ar ? 'لا توجد فواتير نحاس.' : 'No copper invoices.'}</p> : null}
      {state.rows.length ? (
        <table>
          <thead><tr>{(ar ? ['الفاتورة', 'الحساب', 'المطالبات', 'الصافي', 'الضريبة', 'الإجمالي', 'الحالة', 'أُنشئت', 'رقم دفترة', '']
            : ['Invoice', 'Account', 'Claims', 'Net', 'VAT', 'Gross', 'Status', 'Created', 'Daftra no.', '']).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>{state.rows.map((inv) => (
            <tr key={inv.invoiceId} data-testid={`copper-invoice-${inv.invoiceId}`} data-invoice={inv.invoiceId}>
              <td>#{inv.invoiceId}</td>
              <td>{accountName(inv.customerAccountId)}</td>
              <td>{num(inv.lineCount, lang)}</td>
              <td>{money(inv.netTotal, lang)}</td>
              <td>{money(inv.vatTotal, lang)}</td>
              <td>{money(inv.grossTotal, lang)}</td>
              <td>{word(INVOICE_STATUS_WORDS, inv.status, lang)}</td>
              <td>{riyadhDateTime(inv.createdAt)}</td>
              <td>{inv.status === 'issued' ? inv.invoiceNumber : inv.status === 'cancelled' ? `${ar ? 'السبب' : 'Reason'}: ${inv.cancelReason}` : '—'}</td>
              <td>{inv.status === 'draft' && !readOnly ? (<>
                <NumberForm key={`n-${inv.version}`} lang={lang} ctx={ctx} invoice={inv} onDone={load} />
                <CancelForm key={`c-${inv.version}`} lang={lang} ctx={ctx} invoice={inv} onDone={reloadAll} />
              </>) : null}</td>
            </tr>))}</tbody>
        </table>) : null}
      {state.nextCursor ? <button type="button" data-action="invoices-more" disabled={loadingMore} onClick={more}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
    </div>
  );
}
