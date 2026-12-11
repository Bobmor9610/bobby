/* global BigInt */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import finance from '../../repositories/financeRepository';
import { formatSar, fromHalalas, positiveMoney, sumMoneyText, toHalalas } from '../../utils/awMoneyText';
import { MAX_BATCH_OFFSETS, MAX_BATCH_PAYABLES, OFF_TEXT, REASON_KIND, RULES, moneyField, usePagedList, word } from './settlementShared';
import useFinanceCommand from './useFinanceCommand';

// «جاهز للصرف»: ready payables grouped by contractor. Ticking a payable fixes the contractor; only that contractor's open receivables
// (receivables?contractorId=&open=1) can be offset. The transfer is Σ payables − Σ offsets, in halalas, and must stay above zero
// (FIN_BATCH_TOTAL_INVALID). Body: {contractorTechnicianId, payableIds, offsets[{receivableId, amount}]}.
export default function SettlementReady({ ctx }) {
  const { lang, canWrite, readOnly, tick, bump } = ctx;
  const ar = lang === 'ar';
  const t = (a, e) => (ar ? a : e);
  const fetchReady = useCallback((cursor) => finance.payables({ status: 'ready', ...(cursor ? { cursor } : {}) }), []);
  const payables = usePagedList(fetchReady, lang, tick);
  const [selected, setSelected] = useState([]);
  const [contractor, setContractor] = useState(null);
  // receivableId -> { amount, touched }. An untouched amount follows the fresh remaining balance; a typed one is kept.
  const [offsets, setOffsets] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const root = useRef(null);
  const { setNotice } = ctx;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const contractorId = contractor?.id ?? null;
  const fetchReceivables = useCallback((cursor) => finance.receivables({ contractorId, open: '1', ...(cursor ? { cursor } : {}) }), [contractorId]);
  const receivables = usePagedList(contractorId ? fetchReceivables : null, lang, tick);
  const open = receivables.items.filter((r) => positiveMoney(r.remaining));

  const cmd = useFinanceCommand(ctx, 'create-batch', {
    onApplied: (batch) => {
      ctx.setNotice(t(`أُنشئت دفعة الصرف #${batch?.id ?? ''} بمبلغ تحويل ${formatSar(batch?.transferAmount, lang)}. أكّد التحويل من «دفعات الصرف».`,
        `Payout batch #${batch?.id ?? ''} created for ${formatSar(batch?.transferAmount, lang)}. Confirm the transfer under Batches.`));
      setSelected([]); setContractor(null); setOffsets({}); setSubmitted(false); bump();
    },
    onConflict: bump,
  });

  // Rebuild after a fresh read: keep only payables that are still ready and receivables that are still open for this contractor.
  useEffect(() => {
    if (!payables.loaded || cmd.locked) return;
    const old = selectedRef.current;
    const next = old.filter((id) => payables.items.some((p) => p.id === id));
    if (next.length === old.length) return;
    setSelected(next);
    // A reload reads page 1 only: say how many ticked payables (from later pages, or no longer ready) left the selection.
    const gone = old.length - next.length;
    setNotice(ar ? `أُزيل ${gone} من المستحقات المختارة بعد إعادة التحميل؛ حمّل المزيد لإعادتها إن كانت ما تزال جاهزة.`
      : `${gone} selected payable(s) left the selection after the reload; load more to tick them again if they are still ready.`);
  }, [payables.items, payables.loaded, cmd.locked, setNotice, ar]);
  useEffect(() => { if (!selected.length && !cmd.locked) { setContractor(null); setOffsets({}); } }, [selected.length, cmd.locked]);
  useEffect(() => {
    if (!receivables.loaded || cmd.locked) return;
    setOffsets((old) => {
      const next = {};
      Object.entries(old).forEach(([id, o]) => {
        const fresh = receivables.items.find((r) => String(r.id) === id);
        if (fresh && positiveMoney(fresh.remaining)) next[id] = o.touched ? o : { amount: fresh.remaining, touched: false };
      });
      return next;
    });
  }, [receivables.items, receivables.loaded, cmd.locked]);

  const togglePayable = (p) => {
    cmd.touch(); ctx.setNotice('');
    const on = selected.includes(p.id);
    const next = on ? selected.filter((x) => x !== p.id) : [...selected, p.id];
    setSelected(next);
    if (!next.length) { setContractor(null); setOffsets({}); } else if (!contractor) { setContractor({ id: p.contractorTechnicianId, name: p.contractorName }); setOffsets({}); }
  };
  const toggleOffset = (r) => {
    cmd.touch();
    setOffsets((old) => {
      const next = { ...old };
      if (next[r.id]) delete next[r.id]; else next[r.id] = { amount: r.remaining, touched: false };
      return next;
    });
  };
  const typeOffset = (id, amount) => { cmd.touch(); setOffsets((old) => ({ ...old, [id]: { amount, touched: true } })); };

  const chosen = payables.items.filter((p) => selected.includes(p.id));
  const itemsTotal = sumMoneyText(chosen.map((p) => p.amount));
  const offsetRows = open.filter((r) => offsets[r.id]);
  const checks = offsetRows.map((r) => ({ r, ...moneyField(offsets[r.id].amount, { ar, max: r.remaining }) }));
  const offsetsTotal = sumMoneyText(checks.filter((c) => !c.error).map((c) => c.value));
  const transfer = toHalalas(itemsTotal) - toHalalas(offsetsTotal);
  const errors = {};
  checks.forEach((c) => { if (c.error) errors[`offset-${c.r.id}`] = c.error; });
  if (chosen.length > MAX_BATCH_PAYABLES) errors.payables = t(`الحد الأعلى ${MAX_BATCH_PAYABLES} مستحقًا في الدفعة الواحدة.`, `At most ${MAX_BATCH_PAYABLES} payables per batch.`);
  if (offsetRows.length > MAX_BATCH_OFFSETS) errors.offsets = t(`الحد الأعلى ${MAX_BATCH_OFFSETS} ذمة في الدفعة الواحدة.`, `At most ${MAX_BATCH_OFFSETS} offsets per batch.`);
  if (chosen.length && transfer <= BigInt(0)) errors.transfer = t('مجموع الخصم يجب أن يكون أقل من مجموع المستحقات المختارة.', 'The offsets must be less than the selected payables.');
  const shown = (key) => (submitted || (key.startsWith('offset-') && offsets[key.slice(7)]?.touched) ? errors[key] : '');

  const create = () => {
    if (Object.keys(errors).length) {
      setSubmitted(true);
      const first = checks.find((c) => c.error);
      const target = first ? root.current?.querySelector(`[name="offset-amount-${first.r.id}"]`)
        : root.current?.querySelector(errors.payables ? 'input[data-payable]:checked' : '[name^="offset-amount-"], input[data-offset]');
      target?.focus();
      return;
    }
    const body = { contractorTechnicianId: contractorId, payableIds: chosen.map((p) => p.id),
      offsets: checks.map((c) => ({ receivableId: c.r.id, amount: c.value })) };
    cmd.run(() => body, (b, key) => finance.createBatch(b, key));
  };

  // Group the page by contractor, in the order contractors first appear.
  const groups = [];
  payables.items.forEach((p) => {
    let g = groups.find((x) => x.id === p.contractorTechnicianId);
    if (!g) { g = { id: p.contractorTechnicianId, name: p.contractorName, rows: [] }; groups.push(g); }
    g.rows.push(p);
  });
  const locked = cmd.blocked || cmd.busy;
  const err = (key) => (shown(key) ? <span id={`settle-${key}`} className="form-error">{shown(key)}</span> : null);

  return <div ref={root} data-panel="ready">
    <p className="aw2-hint">{t('مستحق المقاول = المحصّل من العميل بعد استبعاد الضريبة. تُصرف مستحقات الأعمال الإضافية بتحويل مستقل عن مستحقات التركيب.',
      'Payable = collected amount net of VAT. Additional works are paid in a transfer separate from installation pay.')}</p>
    {payables.error ? <p role="alert" className="form-error">{payables.error}</p> : null}
    <table className="aw2-table"><caption>{t('المستحقات الجاهزة للصرف حسب المقاول', 'Ready payables by contractor')}</caption>
      <thead><tr>{!readOnly ? <th scope="col">{t('اختيار', 'Pick')}</th> : null}<th scope="col">{t('الطلب', 'Request')}</th>
        <th scope="col">{t('الإجمالي المحصّل', 'Collected gross')}</th><th scope="col">{t('الضريبة', 'VAT')}</th>
        <th scope="col">{t('المستحق', 'Payable')}</th><th scope="col">{t('القاعدة', 'Rule')}</th></tr></thead>
      {groups.map((g) => <tbody key={g.id} data-contractor={g.id}>
        <tr><th scope="rowgroup" colSpan={readOnly ? 5 : 6}>{g.name || `${t('مقاول', 'Contractor')} #${g.id}`}</th></tr>
        {g.rows.map((p) => <tr key={p.id}>
          {!readOnly ? <td><input type="checkbox" data-payable={p.id} aria-label={`${t('اختيار', 'Pick')} ${p.requestNumber}`} checked={selected.includes(p.id)}
            disabled={!canWrite || locked || (contractorId !== null && p.contractorTechnicianId !== contractorId)} onChange={() => togglePayable(p)} /></td> : null}
          <td>{p.requestNumber}</td><td>{formatSar(p.basisGross, lang)}</td><td>{formatSar(p.basisVat, lang)}</td><td>{formatSar(p.amount, lang)}</td>
          <td>{word(RULES, p.rule, ar)} <small dir="ltr">({p.rule})</small></td></tr>)}
      </tbody>)}
    </table>
    {payables.loaded && !payables.items.length ? <p className="aw2-hint">{t('لا توجد مستحقات جاهزة للصرف.', 'No ready payables.')}</p> : null}
    {payables.cursor ? <button type="button" className="btn-light" data-action="more-payables" disabled={payables.loading} onClick={payables.more}>{t('تحميل المزيد', 'Load more')}</button> : null}
    {err('payables')}
    {!readOnly && !canWrite ? <p className="aw2-hint" role="status">{OFF_TEXT[ar ? 0 : 1]}</p> : null}

    {!readOnly && contractor ? <section aria-label={t('دفعة الصرف', 'Payout batch')}>
      <h3>{t('دفعة صرف للمقاول', 'Payout batch for')} {contractor.name || `#${contractor.id}`}</h3>
      {receivables.error ? <p role="alert" className="form-error">{receivables.error}</p> : null}
      {open.length ? <fieldset><legend>{t('خصم ذمم هذا المقاول من الدفعة (اختياري)', 'Offset this contractor\'s receivables (optional)')}</legend>
        {open.map((r) => <div key={r.id}>
          <label><input type="checkbox" data-offset={r.id} checked={Boolean(offsets[r.id])} disabled={!canWrite || locked} onChange={() => toggleOffset(r)} />
            {r.requestNumber} · {word(REASON_KIND, r.reasonKind, ar)} · {t('المتبقي', 'remaining')} {formatSar(r.remaining, lang)}</label>
          {offsets[r.id] ? <label>{t('مبلغ الخصم (ر.س)', 'Offset amount (SAR)')}
            <input name={`offset-amount-${r.id}`} inputMode="decimal" dir="ltr" value={offsets[r.id].amount} disabled={!canWrite || locked}
              aria-invalid={Boolean(shown(`offset-${r.id}`))} aria-describedby={`settle-offset-${r.id}`} onChange={(e) => typeOffset(r.id, e.target.value)} /></label> : null}
          {err(`offset-${r.id}`)}
        </div>)}</fieldset>
        : (receivables.loaded ? <p className="aw2-hint" data-hint="no-receivables">{t('لا توجد ذمم مفتوحة على هذا المقاول.', 'This contractor has no open receivables.')}</p> : null)}
      {receivables.cursor ? <button type="button" className="btn-light" data-action="more-ready-receivables" disabled={receivables.loading} onClick={receivables.more}>
        {t('تحميل المزيد من الذمم', 'Load more receivables')}</button> : null}
      {err('offsets')}
      <dl className="finance-totals">
        <dt>{t('مجموع المستحقات المختارة', 'Selected payables')}</dt><dd className="aw2-amount" data-items-total>{formatSar(itemsTotal, lang)}</dd>
        <dt>{t('مجموع الخصم', 'Offsets')}</dt><dd className="aw2-amount" data-offsets-total>{formatSar(offsetsTotal, lang)}</dd>
        <dt>{t('مبلغ التحويل', 'Transfer')}</dt><dd className="aw2-amount" data-batch-total>{formatSar(fromHalalas(transfer), lang)}</dd>
      </dl>
      {err('transfer')}
      <button type="button" className="btn-primary" data-action="create-batch" disabled={!canWrite || !chosen.length || locked} onClick={create}>
        {t('إنشاء دفعة صرف', 'Create payout batch')}</button>
    </section> : null}
  </div>;
}
