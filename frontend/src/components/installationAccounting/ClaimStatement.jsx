import React, { useCallback, useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import ClaimActions, { CHANNEL_WORDS, OUTCOME_WORDS } from './ClaimActions';
import LineAdjustmentForm from './LineAdjustmentForm';
import { WORK_WORDS, money, num, useSectionCtx, word } from './shared';

const PAGE = 50;
const STATUS_WORDS = { draft: ['مسودة', 'Draft'], issued: ['صادر', 'Issued'] };
const LINE_STATUS = { open: ['مفتوح', 'Open'], partial: ['محصّل جزئيًا', 'Partly collected'], collected: ['محصّل', 'Collected'], written_off: ['معدوم', 'Written off'], reversed: ['معكوس', 'Reversed'] };

// One claim statement: header totals, paged lines, issuing (with a confirmation), and for an issued statement the invoice, delivery,
// correction, line adjustments and the collection panel. Every issue/correction sends the counts it showed (the server refuses if they moved).
export default function ClaimStatement({ lang = 'ar', readOnly = false, lookups, statementId, onBack }) {
  const ar = lang === 'ar';
  const [stmt, setStmt] = useState(null);
  const [lines, setLines] = useState([]);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [adjusting, setAdjusting] = useState(null);
  const [collection, setCollection] = useState(null);
  const applyFirst = (r) => { setStmt(r); setLines(r.lines || []); setFailed(false); };
  const load = useCallback(() => repository.claim(statementId, { limit: PAGE }).then(applyFirst, () => setFailed(true)), [statementId]);
  useEffect(() => { load(); }, [load]);
  const issued = stmt?.status === 'issued';
  useEffect(() => {
    if (!issued) { setCollection(null); return undefined; }
    let active = true;
    repository.claimCollection(statementId).then((r) => { if (active) setCollection(r); }, () => { if (active) setCollection(null); });
    return () => { active = false; };
  }, [statementId, issued, stmt?.version, stmt?.pendingCorrection?.lineCount]);
  const { ctx, message } = useSectionCtx(lang, load);
  const done = () => { setConfirming(false); setAdjusting(null); load(); };
  const issue = useFinanceCommand(ctx, 'claim-issue', { onApplied: done });
  const more = () => repository.claim(statementId, { limit: PAGE, cursor: lines[lines.length - 1].accrualId }).then((r) => { setLines((l) => [...l, ...(r.lines || [])]); setStmt(r); }, () => setFailed(true));
  if (failed && !stmt) return <article className="panel"><button type="button" onClick={onBack}>{ar ? 'رجوع' : 'Back'}</button><p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل المطالبة.' : 'The statement could not be loaded.'}</p></article>;
  if (!stmt) return <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>;
  const t = stmt.totals;
  const hasMore = (stmt.lines || []).length >= PAGE && lines.length > 0 && lines.length % PAGE === 0;
  const adjustable = issued && !readOnly && stmt.kind === 'regular';
  return (
    <article className="panel" data-testid="claim-statement">
      <button type="button" onClick={onBack}>{ar ? 'رجوع' : 'Back'}</button>
      <header data-testid="stmt-header">
        <h2>{stmt.buyer?.legalName || lookups.accountName(stmt.customerAccountId)} {stmt.number ? `· ${stmt.number}` : ''} · {word(STATUS_WORDS, stmt.status, lang)}</h2>
        {stmt.buyer?.vatNumber ? <p className="aw2-hint">{ar ? 'الرقم الضريبي' : 'VAT'}: {stmt.buyer.vatNumber}{stmt.buyer.crNumber ? ` · ${ar ? 'السجل التجاري' : 'CR'}: ${stmt.buyer.crNumber}` : ''}</p> : null}
        <p>{`${stmt.periodStart} → ${stmt.periodEnd}`}</p>
        <p>{ar ? 'عدد البنود' : 'Lines'}: {num(t.lineCount, lang)} · {ar ? 'الصافي' : 'Net'}: {money(t.netTotal, lang)} · {ar ? 'الضريبة' : 'VAT'}: {money(t.vatTotal, lang)} · {ar ? 'الإجمالي' : 'Gross'}: {money(t.grossTotal, lang)}</p>
        {stmt.invoiceNumber ? <p>{ar ? 'رقم الفاتورة' : 'Invoice'}: {stmt.invoiceNumber}</p> : null}
      </header>
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      {stmt.status === 'draft' && !readOnly && t.lineCount > 0 ? (
        confirming ? (
          <div data-testid="issue-confirm" className="panel">
            <p>{ar ? `سيتم إصدار ${num(t.lineCount, lang)} بند بإجمالي ${money(t.grossTotal, lang)}.` : `This issues ${t.lineCount} line(s) with a gross of ${money(t.grossTotal, lang)}.`}</p>
            <button type="button" data-action="issue-confirm" disabled={issue.busy}
              onClick={() => issue.run(() => ({ expectedVersion: stmt.version, expectedLineCount: t.lineCount, expectedGross: t.grossTotal }), (body, key) => repository.claimIssue(stmt.statementId, body, key))}>
              {ar ? 'تأكيد الإصدار' : 'Confirm issue'}</button>
            <button type="button" onClick={() => { issue.touch(); setConfirming(false); }}>{ar ? 'إلغاء' : 'Cancel'}</button>
          </div>) : <button type="button" onClick={() => setConfirming(true)}>{ar ? 'إصدار' : 'Issue'}</button>) : null}
      <table>
        <thead><tr>{(ar ? ['الطلب', 'العمل', 'التاريخ', 'الكمية', 'الصافي', 'الضريبة', 'الإجمالي', ''] : ['Order', 'Work', 'Date', 'Qty', 'Net', 'VAT', 'Gross', '']).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={`${l.accrualId}-${l.lineId || i}`} data-testid={`stmt-line-${l.accrualId}`}>
            <td>{l.orderReference}</td><td>{word(WORK_WORDS, l.workType, lang)}</td><td>{l.executionDate}</td><td>{num(l.quantity, lang)}</td>
            <td>{money(l.netAmount, lang)}</td><td>{money(l.vatAmount, lang)}</td><td>{money(l.grossAmount, lang)}</td>
            <td>{adjustable && l.kind === 'charge' && l.lineId ? <button type="button" data-action="adjust" onClick={() => setAdjusting(l)}>{ar ? 'تسوية' : 'Adjust'}</button> : null}</td>
          </tr>))}</tbody>
      </table>
      {hasMore ? <button type="button" onClick={more}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
      {adjusting ? <LineAdjustmentForm lang={lang} ctx={ctx} line={adjusting} onDone={done} onCancel={() => setAdjusting(null)} /> : null}
      {adjustable ? <ClaimActions lang={lang} ctx={ctx} stmt={stmt} onDone={done} /> : null}
      {(stmt.deliveries || []).length ? (
        <ul data-testid="stmt-deliveries">{stmt.deliveries.map((d) => (
          <li key={d.deliveryId}>{`${word(CHANNEL_WORDS, d.channel, lang)} · ${d.recipient} · ${word(OUTCOME_WORDS, d.outcome, lang)}${d.note ? ` · ${d.note}` : ''}`}</li>))}</ul>) : null}
      {collection ? (
        <section data-testid="stmt-collection">
          <h3>{ar ? 'التحصيل' : 'Collection'}: {money(collection.due, lang)}</h3>
          <ul>{collection.lines.map((l) => (
            <li key={l.claimLineId}>{`${l.orderReference} · ${money(l.due, lang)} / ${money(l.gross, lang)} · ${word(LINE_STATUS, l.status, lang)}`}</li>))}</ul>
        </section>) : null}
    </article>
  );
}
