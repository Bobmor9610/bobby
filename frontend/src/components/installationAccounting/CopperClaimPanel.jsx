import React, { useCallback, useEffect, useRef, useState } from 'react';
import repository from '../../repositories/copperClaimsRepository';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { moneyField } from '../awFinance/settlementShared';
import { awV2Message, AW_READ_FAILED_TEXT } from '../../utils/awV2';
import { fromHalalas, money, toHalalas, useSectionCtx, word } from './shared';
import { riyadhDateTime } from '../../utils/riyadhDate';

// The accountant's words for a copper claim (copper B, design §6), Arabic first.
export const COPPER_STATUS_WORDS = {
  recorded: ['جديدة', 'New'], submitted: ['مرفوعة للزامل', 'Submitted to Zamil'], zamil_approved: ['موافقة الزامل – بانتظار القرار النهائي', 'Zamil approved, awaiting final'],
  zamil_partial: ['موافقة جزئية', 'Partly approved'], zamil_rejected: ['رفض الزامل', 'Rejected by Zamil'], final: ['نهائية', 'Final'], cancelled: ['ملغاة', 'Cancelled'],
};
const EVENT_WORDS = {
  recorded: ['تسجيل', 'Recorded'], submitted: ['رفع للزامل', 'Submitted'], resubmitted: ['إعادة رفع', 'Resubmitted'],
  decision: ['قرار الزامل', 'Zamil decision'], final: ['القرار النهائي', 'Final decision'], cancelled: ['إلغاء', 'Cancelled'],
};
const OUTCOME_WORDS = { approved: ['موافقة', 'Approved'], partial: ['جزئية', 'Partial'], rejected: ['مرفوضة', 'Rejected'] };
export const BEARER_WORDS = { none: ['لا أحد', 'No one'], company: ['الشركة', 'The company'], technician: ['الفني', 'The technician'] };
const DECISION_WORDS = { approved: ['موافقة كاملة', 'Approved'], partial: ['موافقة جزئية بمبلغ', 'Partial, with an amount'], rejected: ['رفض', 'Rejected'] };

// inst_finalize_copper_claim: the choices each status takes, and what each one pays the technician (halalas) and who bears the rest.
export function finalChoices(claim) {
  const receipt = toHalalas(claim.receiptAmount);
  const approved = toHalalas(claim.approvedAmount);
  switch (claim.status) {
    case 'zamil_approved':
      return [{ choice: 'receipt', reimbursement: receipt, bearer: 'none', text: ['يُعوَّض الفني بمبلغ الإيصال – لا فرق يتحمّله أحد', 'The technician is reimbursed the receipt; no gap'] }];
    case 'zamil_partial':
      return [
        { choice: 'receipt', reimbursement: receipt, bearer: 'company', text: ['الشركة تتحمّل الفرق – يُعوَّض الفني بمبلغ الإيصال', 'The company bears the gap; the technician is reimbursed the receipt'] },
        { choice: 'approved', reimbursement: Math.min(approved, receipt), bearer: 'technician', text: ['الفني يتحمّل الفرق – يُعوَّض بالمبلغ المعتمد', 'The technician bears the gap; reimbursed the approved amount'] },
      ];
    case 'zamil_rejected':
      return [
        { choice: 'company', reimbursement: receipt, bearer: 'company', text: ['الشركة تتحمّل التكلفة – يُعوَّض الفني بمبلغ الإيصال', 'The company bears the cost; the technician is reimbursed the receipt'] },
        { choice: 'technician', reimbursement: 0, bearer: 'technician', text: ['الفني يتحمّل التكلفة – لا تعويض', 'The technician bears the cost; no reimbursement'] },
      ];
    default: return [];
  }
}
const RESUBMIT = new Set(['zamil_partial', 'zamil_rejected']);
const DECIDED = new Set(['zamil_approved', 'zamil_partial', 'zamil_rejected']);

// The approved amount is parsed by aw_parse_money(p_approved_amount, 100000) in inst_record_copper_decision.
export const MAX_APPROVED_AMOUNT = '100000.00';
// A rejected claim (or a final rejected one) carries 0 as its approved amount; it is shown as «—», not as an approval of 0.
export const shownApproved = (claim) => (claim.status === 'zamil_rejected' || claim.outcome === 'rejected' || !claim.approvedAmount ? null : claim.approvedAmount);

// inst_record_copper_decision (ruling C3): approved needs an amount >= the receipt, partial 0 < amount < the receipt, rejected no amount.
export function decisionError(decision, amountText, receiptAmount, ar) {
  if (decision === 'rejected') return '';
  const amount = moneyField(amountText, { ar, max: MAX_APPROVED_AMOUNT, maxLabel: ['الحد الأعلى', 'the maximum'] });
  if (amount.error) return amount.error;
  const value = toHalalas(amount.value);
  const receipt = toHalalas(receiptAmount);
  if (decision === 'approved' && value < receipt) return ar ? 'يجب ألا يقل مبلغ الموافقة الكاملة عن مبلغ الإيصال.' : 'Enter a full approval of at least the receipt amount.';
  if (decision === 'partial' && value >= receipt) return ar ? 'يجب أن يكون مبلغ الموافقة الجزئية أقل من مبلغ الإيصال.' : 'Enter a partial approval below the receipt amount.';
  return '';
}

// Opens the receipt through an authenticated blob URL (the route needs the session header); revoked when the panel goes away.
function ReceiptButton({ claimId, lang }) {
  const ar = lang === 'ar';
  const url = useRef(null);
  const mounted = useRef(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (url.current) URL.revokeObjectURL(url.current); }; }, []);
  const open = async () => {
    setBusy(true); setError('');
    try {
      const next = await repository.receiptUrl(claimId);
      if (!mounted.current) { URL.revokeObjectURL(next); return; }
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = next;
      window.open(next, '_blank', 'noopener');
    } catch (e) { if (mounted.current) setError(awV2Message(e, lang, { fallback: AW_READ_FAILED_TEXT })); } finally { if (mounted.current) setBusy(false); }
  };
  return <span><button type="button" data-action="receipt" disabled={busy} onClick={open}>{ar ? 'عرض الإيصال' : 'View receipt'}</button>
    {error ? <span role="alert" className="aw2-error"> {error}</span> : null}</span>;
}

function SubmitForm({ lang, ctx, claim, onDone }) {
  const ar = lang === 'ar';
  const [number, setNumber] = useState('');
  const cmd = useFinanceCommand(ctx, 'copper-submit', { onApplied: () => { setNumber(''); onDone(); } });
  const again = RESUBMIT.has(claim.status);
  return (
    <form className="panel" data-form="copper-submit" onSubmit={(e) => e.preventDefault()}>
      <h3>{again ? (ar ? 'إعادة الرفع للزامل' : 'Resubmit to Zamil') : (ar ? 'الرفع للزامل' : 'Submit to Zamil')}</h3>
      <label className="aw2-field"><span>{ar ? 'رقم طلب الزامل' : 'Zamil request number'}</span>
        <input name="zamilRequestNumber" maxLength={60} value={number} onChange={(e) => { cmd.touch(); setNumber(e.target.value); }} /></label>
      <button type="button" data-action="submit" disabled={!number.trim() || cmd.busy || cmd.blocked}
        onClick={() => cmd.run(() => ({ expectedVersion: claim.version, zamilRequestNumber: number.trim() }), (body, key) => repository.submit(claim.claimId, body, key))}>
        {again ? (ar ? 'إعادة الرفع' : 'Resubmit') : (ar ? 'رفع' : 'Submit')}</button>
    </form>
  );
}

function DecisionForm({ lang, ctx, claim, onDone }) {
  const ar = lang === 'ar';
  const [form, setForm] = useState({ decision: 'approved', amount: '', note: '' });
  const cmd = useFinanceCommand(ctx, 'copper-decision', { onApplied: () => { setForm({ decision: 'approved', amount: '', note: '' }); onDone(); } });
  const edit = (name) => (e) => { cmd.touch(); setForm((f) => ({ ...f, [name]: e.target.value })); };
  const needsAmount = form.decision !== 'rejected';
  const error = decisionError(form.decision, form.amount, claim.receiptAmount, ar);
  const build = () => ({ expectedVersion: claim.version, decision: form.decision,
    ...(needsAmount ? { approvedAmount: moneyField(form.amount, { ar }).value } : {}), note: form.note.trim() });
  return (
    <form className="panel" data-form="copper-decision" onSubmit={(e) => e.preventDefault()}>
      <h3>{ar ? 'قرار الزامل' : 'Zamil decision'}</h3>
      <label className="aw2-field"><span>{ar ? 'القرار' : 'Decision'}</span><select name="decision" value={form.decision} onChange={edit('decision')}>
        {Object.keys(DECISION_WORDS).map((k) => <option key={k} value={k}>{word(DECISION_WORDS, k, lang)}</option>)}</select></label>
      {needsAmount ? (
        <label className="aw2-field"><span>{ar ? 'المبلغ المعتمد' : 'Approved amount'} ({ar ? 'الإيصال' : 'receipt'} {money(claim.receiptAmount, lang)})</span>
          <input name="approvedAmount" inputMode="decimal" value={form.amount} onChange={edit('amount')} /></label>) : null}
      <label className="aw2-field"><span>{ar ? 'ملاحظة' : 'Note'}</span><input name="decisionNote" maxLength={500} value={form.note} onChange={edit('note')} /></label>
      {needsAmount && form.amount && error ? <p role="alert" className="aw2-error" data-testid="decision-error">{error}</p> : null}
      <button type="button" data-action="decision" disabled={Boolean(error) || cmd.busy || cmd.blocked}
        onClick={() => cmd.run(build, (body, key) => repository.decision(claim.claimId, body, key))}>{ar ? 'تسجيل القرار' : 'Record decision'}</button>
    </form>
  );
}

function FinalForm({ lang, ctx, claim, onDone }) {
  const ar = lang === 'ar';
  const choices = finalChoices(claim);
  const [choice, setChoice] = useState(choices.length === 1 ? choices[0].choice : '');
  const [reason, setReason] = useState('');
  const cmd = useFinanceCommand(ctx, 'copper-final', { onApplied: () => { setReason(''); onDone(); } });
  const needsReason = claim.status !== 'zamil_approved';
  const valid = choices.some((c) => c.choice === choice) && (!needsReason || reason.trim().length >= 3);
  const build = () => ({ expectedVersion: claim.version, choice, ...(needsReason ? { reason: reason.trim() } : {}) });
  return (
    <form className="panel" data-form="copper-final" onSubmit={(e) => e.preventDefault()}>
      <h3>{ar ? 'القرار النهائي' : 'Final decision'}</h3>
      <fieldset data-testid="copper-final-choices" style={{ border: 0, padding: 0, margin: 0, display: "grid", gap: 8 }}>
      <legend>{ar ? 'التعويض ومن يتحمّل الفرق' : 'Reimbursement and who bears the gap'}</legend>
      {choices.map((c) => (
        <label key={c.choice} className="aw2-field" data-choice={c.choice}>
          <input type="radio" name="choice" value={c.choice} checked={choice === c.choice} onChange={() => { cmd.touch(); setChoice(c.choice); }} />
          <span>{c.text[ar ? 0 : 1]}</span>
          <span data-testid={`choice-effect-${c.choice}`}>{`${ar ? 'التعويض' : 'Reimbursement'}: ${money(fromHalalas(c.reimbursement), lang)} · ${ar ? 'المتحمّل' : 'Bearer'}: ${word(BEARER_WORDS, c.bearer, lang)}`}</span>
        </label>))}
      </fieldset>
      {needsReason ? (
        <label className="aw2-field"><span>{ar ? 'السبب (3 أحرف على الأقل)' : 'Reason (at least 3 characters)'}</span>
          <textarea name="finalReason" maxLength={500} value={reason} onChange={(e) => { cmd.touch(); setReason(e.target.value); }} /></label>) : null}
      <button type="button" data-action="finalize" disabled={!valid || cmd.busy || cmd.blocked}
        onClick={() => cmd.run(build, (body, key) => repository.finalize(claim.claimId, body, key))}>{ar ? 'اعتماد القرار النهائي' : 'Finalize'}</button>
    </form>
  );
}

function CancelForm({ lang, ctx, claim, onDone }) {
  const ar = lang === 'ar';
  const [reason, setReason] = useState('');
  const cmd = useFinanceCommand(ctx, 'copper-cancel', { onApplied: () => { setReason(''); onDone(); } });
  return (
    <form className="panel" data-form="copper-cancel" onSubmit={(e) => e.preventDefault()}>
      <h3>{ar ? 'إلغاء المطالبة' : 'Cancel the claim'}</h3>
      <label className="aw2-field"><span>{ar ? 'السبب (3 أحرف على الأقل)' : 'Reason (at least 3 characters)'}</span>
        <input name="cancelReason" maxLength={500} value={reason} onChange={(e) => { cmd.touch(); setReason(e.target.value); }} /></label>
      <button type="button" data-action="cancel" disabled={reason.trim().length < 3 || cmd.busy || cmd.blocked}
        onClick={() => cmd.run(() => ({ expectedVersion: claim.version, reason: reason.trim() }), (body, key) => repository.cancel(claim.claimId, body, key))}>
        {ar ? 'إلغاء المطالبة' : 'Cancel claim'}</button>
    </form>
  );
}

// One copper claim: its figures, the receipt, the event history and, for the accountant with writes on, the action its status allows.
// A 409 (or any reload-kind failure) re-reads the claim and shows the shared conflict text.
export default function CopperClaimPanel({ lang = 'ar', readOnly = false, contractorName, claimId, onBack }) {
  const ar = lang === 'ar';
  const [claim, setClaim] = useState(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => repository.claim(claimId).then((r) => { setClaim(r); setFailed(false); }, () => setFailed(true)), [claimId]);
  useEffect(() => { load(); }, [load]);
  const { ctx, message } = useSectionCtx(lang, load);
  const back = <button type="button" onClick={onBack}>{ar ? 'رجوع' : 'Back'}</button>;
  if (failed && !claim) return <article className="panel">{back}<p role="alert" className="aw2-error">{ar ? 'تعذّر تحميل مطالبة النحاس.' : 'The copper claim could not be loaded.'}</p></article>;
  if (!claim) return <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>;
  const s = claim.status;
  const canSubmit = (s === 'recorded' || RESUBMIT.has(s)) && !claim.invoiceId;
  const name = contractorName ? contractorName(claim) : claim.contractorName;
  return (
    <article className="panel" data-testid="copper-claim">
      {back}
      <header data-testid="copper-claim-header">
        <h2>{claim.orderReference || `#${claim.serviceOrderId}`} · {name} · {word(COPPER_STATUS_WORDS, s, lang)}</h2>
        <p>{ar ? 'الأمتار' : 'Metres'}: {money(claim.meters, lang)} · {ar ? 'الإيصال' : 'Receipt'}: {money(claim.receiptAmount, lang)}
          {claim.zamilRequestNumber ? ` · ${ar ? 'رقم الزامل' : 'Zamil no.'}: ${claim.zamilRequestNumber}` : ''}
          {` · ${ar ? 'المعتمد' : 'Approved'}: ${shownApproved(claim) ? money(claim.approvedAmount, lang) : '—'}`}</p>
        {s === 'final' ? (
          <p data-testid="copper-final">{`${ar ? 'النتيجة' : 'Outcome'}: ${word(OUTCOME_WORDS, claim.outcome, lang)} · ${ar ? 'التعويض' : 'Reimbursement'}: ${money(claim.reimbursementAmount, lang)} · ${ar ? 'المتحمّل' : 'Bearer'}: ${word(BEARER_WORDS, claim.bearer, lang)}`}
            {claim.finalReason ? ` · ${claim.finalReason}` : ''}</p>) : null}
        {claim.note ? <p>{ar ? 'ملاحظة الفني' : 'Technician note'}: {claim.note}</p> : null}
        {claim.invoiceId ? <p>{ar ? 'مدرجة في فاتورة نحاس' : 'On copper invoice'} #{claim.invoiceId}</p> : null}
        <ReceiptButton claimId={claim.claimId} lang={lang} />
      </header>
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      {!readOnly ? (
        <div data-testid="copper-actions">
          {canSubmit ? <SubmitForm key={`s-${claim.version}`} lang={lang} ctx={ctx} claim={claim} onDone={load} /> : null}
          {s === 'submitted' ? <DecisionForm key={`d-${claim.version}`} lang={lang} ctx={ctx} claim={claim} onDone={load} /> : null}
          {DECIDED.has(s) ? <FinalForm key={`f-${claim.version}`} lang={lang} ctx={ctx} claim={claim} onDone={load} /> : null}
          {s === 'recorded' ? <CancelForm key={`c-${claim.version}`} lang={lang} ctx={ctx} claim={claim} onDone={load} /> : null}
        </div>) : null}
      <h3>{ar ? 'السجل' : 'History'}</h3>
      <ul data-testid="copper-events">{(claim.events || []).map((e) => (
        <li key={e.eventId}>{[word(EVENT_WORDS, e.kind, lang), riyadhDateTime(e.createdAt),
          e.zamilRequestNumber, e.amount ? money(e.amount, lang) : '', e.note].filter(Boolean).join(' · ')}</li>))}</ul>
    </article>
  );
}
