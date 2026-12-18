import React, { useCallback, useEffect, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import SettlementActions from './SettlementActions';
import { WORK_WORDS, fromHalalas, money, num, toHalalas, useSectionCtx, word } from './shared';

const STATUS_WORDS = { draft: ['مسودة', 'Draft'], reserved: ['محجوزة', 'Reserved'], paid: ['مدفوعة', 'Paid'], canceled: ['ملغاة', 'Canceled'], offset_settled: ['مسوّاة بالمقاصة', 'Settled by offset'] };
const PRICE_WORDS = { rule: ['قاعدة', 'Rule'], manual: ['يدوي', 'Manual'] };
const RECEIVABLE_REASONS = { line_cancel: ['إلغاء بند', 'Line canceled'], full_cancel: ['إلغاء كامل', 'Full cancellation'], quantity_correction: ['تصحيح كمية', 'Quantity correction'] };
const SOURCE_WORDS = { deduction: ['خصم', 'Deduction'], aw_receivable: ['مستحق عهدة', 'AW receivable'] };

// One settlement file: header, lines grouped by work type with the deductions applied to each, the copper additions («إضافات»), the footer
// (pay + additions - deductions = net, summed from the active lines and additions in halalas), and the reserve / confirm / cancel actions.
export default function SettlementFile({ lang = 'ar', readOnly = false, canConfirm = false, lookups, settlementId, onBack }) {
  const ar = lang === 'ar';
  const [file, setFile] = useState(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => repository.settlement(settlementId).then((r) => { setFile(r); setFailed(false); }, () => setFailed(true)), [settlementId]);
  useEffect(() => { load(); }, [load]);
  const { ctx, message } = useSectionCtx(lang, load);
  if (failed && !file) return <article className="panel"><button type="button" onClick={onBack}>{ar ? 'رجوع' : 'Back'}</button><p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل التسوية.' : 'The settlement could not be loaded.'}</p></article>;
  if (!file) return <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>;
  const lines = (file.lines || []).filter((l) => l.active !== false);
  const sharesOf = (l) => (file.deductions || []).filter((s) => s.active !== false && (l.lineId !== undefined ? s.lineId === l.lineId : s.accrualId === l.accrualId));
  const groups = [...new Set(lines.map((l) => l.workType))];
  const sum = (key) => lines.reduce((total, l) => total + toHalalas(l[key]), 0);
  const additions = (file.additions || []).filter((a) => a.active !== false);
  const add = additions.reduce((total, a) => total + toHalalas(a.amount), 0);
  const pay = sum('payAmount'); const ded = sum('deductionAmount'); const net = sum('netAmount') + add;
  return (
    <article className="panel" data-testid="settlement-file">
      <button type="button" onClick={onBack}>{ar ? 'رجوع' : 'Back'}</button>
      <header>
        <h2>{lookups.contractorName(file.contractorTechnicianId)} · {file.number} · {word(STATUS_WORDS, file.status, lang)}</h2>
        <p>{`${file.periodStart} → ${file.periodEnd}`} · {ar ? 'عدد البنود' : 'Lines'}: {num(lines.length, lang)}</p>
        {file.cancelReason ? <p>{ar ? 'سبب الإلغاء' : 'Cancel reason'}: {file.cancelReason}</p> : null}
      </header>
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      {groups.map((workType) => (
        <section key={workType} data-testid={`worktype-${workType}`}>
          <h3>{word(WORK_WORDS, workType, lang)}</h3>
          <table>
            <thead><tr>{(ar ? ['الطلب', 'التاريخ', 'الدفع', 'مصدر السعر', 'التحصيل', 'الخصومات', 'الصافي'] : ['Order', 'Date', 'Pay', 'Price source', 'Collection', 'Deductions', 'Net']).map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{lines.filter((l) => l.workType === workType).map((l) => (
              <tr key={l.lineId ?? l.accrualId} data-testid={`line-${l.accrualId}`}>
                <td>{l.orderReference || `#${l.serviceOrderId}`}</td>
                <td>{l.executionDate}</td>
                <td>{money(l.payAmount, lang)}</td>
                <td data-testid="price-source">{l.pricingSource ? `${word(PRICE_WORDS, l.pricingSource, lang)}${l.pricingSource === 'manual' && l.manualReason ? ` · ${l.manualReason}` : ''}` : '—'}</td>
                <td>{l.released ? (ar ? 'أُفرج قبل التحصيل' : 'Released before collection') : (ar ? 'محصّل' : 'Collected')}</td>
                <td>{sharesOf(l).map((s, i) => <div key={i}>{`${word(SOURCE_WORDS, s.sourceKind, lang)} #${num(s.sourceId, lang)} · ${money(s.amount, lang)}${s.reason ? ` · ${s.sourceKind === 'aw_receivable' ? word(RECEIVABLE_REASONS, s.reason, lang) : s.reason}` : ''}`}</div>)}</td>
                <td data-testid="line-net">{money(l.netAmount, lang)}</td>
              </tr>))}</tbody>
          </table>
        </section>))}
      {additions.length ? (
        <section data-testid="additions">
          <h3>{ar ? 'إضافات' : 'Additions'}</h3>
          <table>
            <thead><tr>{(ar ? ['البند', 'الطلب', 'المبلغ'] : ['Item', 'Order', 'Amount']).map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{additions.map((a) => (
              <tr key={a.additionId ?? `c${a.claimId}`} data-testid={`addition-${a.claimId}`}>
                <td>{ar ? `تعويض نحاس – طلب الزامل رقم ${a.zamilRequestNumber || '—'}` : `Copper reimbursement – Zamil request ${a.zamilRequestNumber || '—'}`}</td>
                <td>{a.orderReference || `#${num(a.serviceOrderId, lang)}`}</td>
                <td>{money(a.amount, lang)}</td>
              </tr>))}</tbody>
          </table>
        </section>) : null}
      <footer data-testid="footer">
        {ar ? 'إجمالي الدفع' : 'Pay total'}: <span data-testid="footer-pay">{money(fromHalalas(pay), lang)}</span>
        {' + '}{ar ? 'الإضافات' : 'Additions'}: <span data-testid="footer-additions">{money(fromHalalas(add), lang)}</span>
        {' − '}{ar ? 'الخصومات' : 'Deductions'}: <span data-testid="footer-deductions">{money(fromHalalas(ded), lang)}</span>
        {' = '}{ar ? 'الصافي' : 'Net'}: <strong data-testid="footer-net">{money(fromHalalas(net), lang)}</strong>
      </footer>
      {!readOnly || (canConfirm && file.status === 'reserved') ? <SettlementActions lang={lang} ctx={ctx} file={file} confirmOnly={readOnly} onDone={load} /> : null}
    </article>
  );
}
