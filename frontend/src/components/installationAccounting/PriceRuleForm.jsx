import React, { useRef, useState } from 'react';
import repository from '../../repositories/installationAccountingRepository';
import { riyadhToday } from '../../utils/riyadhDate';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { moneyField } from '../awFinance/settlementShared';
import { BASIS_WORDS, SIDE_WORDS, WORK_WORDS, money, num, word } from './shared';

const EMPTY = { side: 'claim', workType: 'Installation', customerAccountId: '', contractorTechnicianId: '', cityCode: '', basis: 'per_unit', amount: '', effectiveFrom: '', sourceReference: '' };

// The rule body for the preview and the save; null while a required field is missing. A claim rule names an account, a pay rule may name a contractor.
function ruleOf(f, ar) {
  const amount = moneyField(f.amount, { ar });
  if (amount.error || !f.effectiveFrom || f.sourceReference.trim().length < 2) return null;
  if (f.side === 'claim' && !f.customerAccountId) return null;
  const rule = { side: f.side, workType: f.workType, basis: f.basis, amount: amount.value, effectiveFrom: f.effectiveFrom, sourceReference: f.sourceReference.trim() };
  if (f.side === 'claim') rule.customerAccountId = Number(f.customerAccountId);
  else if (f.contractorTechnicianId) rule.contractorTechnicianId = Number(f.contractorTechnicianId);
  if (f.cityCode.trim()) rule.cityCode = f.cityCode.trim();
  return rule;
}

function PreviewPanel({ preview, lang }) {
  const ar = lang === 'ar';
  if (preview.duplicate) return <p role="status" data-testid="rule-preview-duplicate">{ar ? 'توجد قاعدة بنفس النطاق والتاريخ' : 'A rule with the same scope and date already exists'}</p>;
  const r = preview.resolves || {}; const c = preview.changes || {};
  return (
    <div data-testid="rule-preview">
      <p>{ar ? 'تُحلّ' : 'Resolves'}: {num(r.count, lang)} — {money(r.total, lang)}</p>
      <p>{ar ? 'تتغيّر' : 'Changes'}: {num(c.count, lang)} ({money(c.oldTotal, lang)} → {money(c.newTotal, lang)})</p>
      <p>{ar ? 'دون تغيير' : 'Unchanged'}: {num(preview.unchanged, lang)}</p>
      <table>
        <thead><tr><th>{ar ? 'الطلب' : 'Order'}</th><th>{ar ? 'الحالة' : 'Status'}</th><th>{ar ? 'قبل' : 'Before'}</th><th>{ar ? 'بعد' : 'After'}</th></tr></thead>
        <tbody>{(preview.sample || []).slice(0, 20).map((s) => (
          <tr key={s.accrualId}><td>{s.orderReference}</td><td>{s.status}</td><td>{s.oldAmount ? money(s.oldAmount, lang) : '—'}</td><td>{money(s.newAmount, lang)}</td></tr>))}</tbody>
      </table>
    </div>
  );
}

// Create a price rule: fill, preview what it would price, then save. Any field change clears the preview.
export default function PriceRuleForm({ lang = 'ar', ctx, lookups, initial = {}, onSaved, onCancel }) {
  const ar = lang === 'ar';
  const [fields, setFields] = useState({ ...EMPTY, effectiveFrom: riyadhToday(), ...initial });
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [previewBusy, setPreviewBusy] = useState(false);
  const edits = useRef(0);
  const cmd = useFinanceCommand(ctx, 'rule-create', { onApplied: (result) => onSaved?.(result) });
  const rule = ruleOf(fields, ar);
  const set = (name) => (event) => {
    const value = event.target.value;
    edits.current += 1; cmd.touch(); setPreview(null); setPreviewError('');
    setFields((old) => ({ ...old, [name]: value, ...(name === 'side' ? { customerAccountId: '', contractorTechnicianId: '' } : {}) }));
  };
  const runPreview = async () => {
    const mark = edits.current;
    setPreviewBusy(true); setPreviewError('');
    try {
      const result = await repository.priceRulePreview(rule);
      if (mark === edits.current) setPreview(result);
    } catch {
      if (mark === edits.current) setPreviewError(ar ? 'تعذّرت المعاينة. تحقّق من القيم وأعد المحاولة.' : 'The preview failed. Check the values and retry.');
    } finally { setPreviewBusy(false); }
  };
  const save = () => cmd.run(() => rule, (body, key) => repository.priceRuleCreate(body, key));
  const opt = (map) => Object.keys(map).map((k) => <option key={k} value={k}>{word(map, k, lang)}</option>);
  const label = (text, input) => <label className="aw2-field"><span>{text}</span>{input}</label>;
  return (
    <form className="panel" data-form="price-rule" onSubmit={(e) => e.preventDefault()}>
      <h3>{ar ? 'قاعدة سعر جديدة' : 'New price rule'}</h3>
      {label(ar ? 'الجهة' : 'Side', <select name="side" value={fields.side} onChange={set('side')}>{opt(SIDE_WORDS)}</select>)}
      {label(ar ? 'نوع العمل' : 'Work type', <select name="workType" value={fields.workType} onChange={set('workType')}>{opt(WORK_WORDS)}</select>)}
      {fields.side === 'claim'
        ? label(ar ? 'العميل' : 'Account', <select name="customerAccountId" value={fields.customerAccountId} onChange={set('customerAccountId')}>
          <option value="">—</option>{(lookups?.accounts || []).map((a) => <option key={a.id} value={String(a.id)}>{a.name}</option>)}</select>)
        : label(ar ? 'المقاول' : 'Contractor', <select name="contractorTechnicianId" value={fields.contractorTechnicianId} onChange={set('contractorTechnicianId')}>
          <option value="">{ar ? 'كل المقاولين' : 'All contractors'}</option>{(lookups?.contractors || []).map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}</select>)}
      {label(ar ? 'المدينة' : 'City', <input name="cityCode" value={fields.cityCode} onChange={set('cityCode')} />)}
      {label(ar ? 'الأساس' : 'Basis', <select name="basis" value={fields.basis} onChange={set('basis')}>{opt(BASIS_WORDS)}</select>)}
      {label(ar ? 'المبلغ' : 'Amount', <input name="amount" inputMode="decimal" value={fields.amount} onChange={set('amount')} />)}
      {label(ar ? 'ساري من' : 'Effective from', <input name="effectiveFrom" type="date" value={fields.effectiveFrom} onChange={set('effectiveFrom')} />)}
      {label(ar ? 'مرجع الاتفاق' : 'Source reference', <input name="sourceReference" value={fields.sourceReference} onChange={set('sourceReference')} />)}
      {previewError ? <p role="alert" className="aw2-error">{previewError}</p> : null}
      {preview ? <PreviewPanel preview={preview} lang={lang} /> : null}
      <div className="aw2-actions">
        <button type="button" data-action="rule-preview" disabled={!rule || previewBusy} onClick={runPreview}>{ar ? 'معاينة' : 'Preview'}</button>
        <button type="button" data-action="rule-save" disabled={!rule || !preview || preview.duplicate || cmd.busy} onClick={save}>{ar ? 'حفظ' : 'Save'}</button>
        {onCancel ? <button type="button" onClick={onCancel}>{ar ? 'إغلاق' : 'Close'}</button> : null}
      </div>
    </form>
  );
}
