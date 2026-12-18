import React, { useCallback, useEffect, useRef, useState } from 'react';
import repository from '../../repositories/copperClaimsRepository';
import useAwStatus from '../../hooks/useAwStatus';
import useFinanceCommand from '../awFinance/useFinanceCommand';
import { moneyField, proofError } from '../awFinance/settlementShared';
import { copperEnabled, fromHalalas, money, toHalalas, useSectionCtx } from '../installationAccounting/shared';
import { normalizeDecimalInput } from '../../utils/awMoneyText';
import { AW_WRITES_OFF_TEXT, awV2Message } from '../../utils/awV2';
import '../installationAccounting/InstallationAccounting.css';

// Zamil copper claims, technician side (copper B, design §6): record extra copper metres with the receipt on one of the
// technician's own Zamil orders, see the claims of this order, and cancel one while it is still `recorded`.

// The SQL rule (inst_copper_record_preflight): provider_id or order_source_code is 'zamil'. The order payload carries both.
export const isZamilOrder = (order) => [order?.providerId, order?.orderSourceCode]
  .some((value) => String(value ?? '').trim().toLowerCase() === 'zamil');

// «مطالبة» is feminine: the same forms as the accountant's words (CopperClaimPanel). Until the claim is final the technician is told
// it waits for the decision (design §6): no reimbursement exists before the accountant's final decision.
export const COPPER_STATUS = Object.freeze({
  recorded: ['مسجّلة', 'Recorded'], submitted: ['مرفوعة للزامل – بانتظار القرار', 'Submitted to Zamil, awaiting decision'],
  zamil_approved: ['موافقة الزامل – بانتظار القرار النهائي', 'Zamil approved, awaiting final decision'],
  zamil_partial: ['موافقة جزئية – بانتظار القرار النهائي', 'Partly approved, awaiting final decision'],
  zamil_rejected: ['مرفوضة – بانتظار القرار النهائي', 'Rejected, awaiting final decision'],
  final: ['نهائية', 'Final'], cancelled: ['ملغاة', 'Cancelled'],
});
// inst_record_copper_claim parses the receipt with aw_parse_money(p_receipt_amount, 100000).
export const MAX_RECEIPT_AMOUNT = '100000.00';
const MAX_METER_HUNDREDTHS = 50000; // 500.00 m, the Worker and SQL limit
const MAX_NOTE = 500;

// Metres as the Worker wants them, NNN.NN (/^(0|[1-9]\d{0,2})\.\d{2}$/), above 0 and at most 500. Never rounded.
export function metersField(text, ar) {
  const normalized = normalizeDecimalInput(text);
  const hundredths = /^\d{1,3}(\.\d{1,2})?$/.test(normalized) ? toHalalas(normalized) : NaN;
  if (!(hundredths > 0 && hundredths <= MAX_METER_HUNDREDTHS)) {
    return { value: '', error: ar ? 'اكتب الأمتار من 0.01 إلى 500 بمنزلتين عشريتين على الأكثر.' : 'Enter the metres from 0.01 to 500, with at most two decimals.' };
  }
  return { value: fromHalalas(hundredths), error: '' };
}

const EMPTY = { meters: '', amount: '', note: '', file: null };

function RecordForm({ order, lang, ctx, writes, onRecorded }) {
  const ar = lang === 'ar';
  const [form, setForm] = useState(EMPTY);
  const [formKey, setFormKey] = useState(0);
  const cmd = useFinanceCommand(ctx, 'copper-record', { onApplied: () => { setForm(EMPTY); setFormKey((k) => k + 1); onRecorded(); } });
  const edit = (name) => (e) => { cmd.touch(); const value = name === 'file' ? e.target.files?.[0] || null : e.target.value; setForm((f) => ({ ...f, [name]: value })); };
  const meters = metersField(form.meters, ar);
  const amount = moneyField(form.amount, { ar, max: MAX_RECEIPT_AMOUNT, maxLabel: ['الحد الأعلى', 'the maximum'] });
  const fileError = proofError(form.file, ar);
  const noteError = form.note.length > MAX_NOTE ? (ar ? 'الملاحظة أطول من 500 حرف.' : 'The note is longer than 500 characters.') : '';
  const invalid = Boolean(meters.error || amount.error || !form.file || fileError || noteError);
  const send = () => cmd.run(() => ({ file: form.file, meters: meters.value, receiptAmount: amount.value, note: form.note.trim() }),
    (body, key) => repository.techRecord(order.id, body, key));
  return (
    <form key={formKey} data-form="copper-record" onSubmit={(e) => e.preventDefault()}>
      <label className="aw2-field"><span>{ar ? 'الأمتار الإضافية' : 'Extra metres'}</span>
        <input name="copperMeters" inputMode="decimal" value={form.meters} onChange={edit('meters')} /></label>
      {form.meters && meters.error ? <p role="alert" className="aw2-error" data-field-error>{meters.error}</p> : null}
      <label className="aw2-field"><span>{ar ? 'مبلغ الفاتورة (ر.س)' : 'Receipt amount (SAR)'}</span>
        <input name="copperAmount" inputMode="decimal" value={form.amount} onChange={edit('amount')} /></label>
      {form.amount && amount.error ? <p role="alert" className="aw2-error" data-field-error>{amount.error}</p> : null}
      <label className="aw2-field"><span>{ar ? 'صورة الفاتورة أو PDF (حتى 10 ميغابايت)' : 'Receipt image or PDF (up to 10 MB)'}</span>
        <input name="copperFile" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={edit('file')} /></label>
      {fileError ? <p role="alert" className="aw2-error" data-field-error>{fileError}</p> : null}
      <label className="aw2-field"><span>{ar ? 'ملاحظة (اختيارية)' : 'Note (optional)'}</span>
        <textarea name="copperNote" value={form.note} onChange={edit('note')} /></label>
      {noteError ? <p role="alert" className="aw2-error" data-field-error>{noteError}</p> : null}
      {!writes ? <p className="muted">{AW_WRITES_OFF_TEXT[ar ? 0 : 1]}</p> : null}
      <button type="button" className="btn-primary" data-action="copper-record" disabled={!writes || invalid || cmd.busy} onClick={send}>
        {ar ? 'تسجيل مطالبة النحاس' : 'Record copper claim'}</button>
    </form>
  );
}

function CancelControl({ claim, lang, ctx, writes, onDone }) {
  const ar = lang === 'ar';
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const cmd = useFinanceCommand(ctx, `copper-cancel-${claim.claimId}`, { onApplied: () => { setOpen(false); onDone(); }, onConflict: onDone });
  if (!open) return <button type="button" className="btn-light" disabled={!writes} onClick={() => setOpen(true)}>{ar ? 'إلغاء' : 'Cancel'}</button>;
  return (
    <div data-form="copper-cancel">
      <label className="aw2-field"><span>{ar ? 'سبب الإلغاء' : 'Cancellation reason'}</span>
        <textarea name="copperCancelReason" value={reason} onChange={(e) => { cmd.touch(); setReason(e.target.value); }} /></label>
      <button type="button" className="btn-primary" data-action="copper-cancel-confirm" disabled={!writes || reason.trim().length < 3 || cmd.busy}
        onClick={() => cmd.run(() => ({ expectedVersion: claim.version, reason: reason.trim() }), (body, key) => repository.techCancel(claim.claimId, body, key))}>
        {ar ? 'تأكيد الإلغاء' : 'Confirm cancellation'}</button>
      <button type="button" className="btn-light" onClick={() => { cmd.touch(); setOpen(false); }}>{ar ? 'تراجع' : 'Back'}</button>
    </div>
  );
}

function CopperPanel({ order, lang, writes }) {
  const ar = lang === 'ar';
  const [list, setList] = useState({ items: [], error: '', loaded: false });
  const seq = useRef(0);
  const load = useCallback(() => {
    seq.current += 1;
    const n = seq.current;
    return Promise.resolve().then(() => repository.techList(order.id)).then(
      (d) => { if (n === seq.current) setList({ items: d?.items || [], error: '', loaded: true }); },
      (e) => { if (n === seq.current) setList((old) => ({ ...old, error: awV2Message(e, lang), loaded: true })); },
    );
  }, [order.id, lang]);
  useEffect(() => { load(); return () => { seq.current += 1; }; }, [load]);
  const { ctx, message } = useSectionCtx(lang, load);
  const word = (status) => (COPPER_STATUS[status] ? COPPER_STATUS[status][ar ? 0 : 1] : status);
  return (
    <article className="detail-card" data-section="copper">
      <div className="task-detail-head compact"><div>
        <h4>{ar ? 'نحاس على حسابي' : 'Copper I paid for'}</h4>
        <p className="muted">{ar ? 'سجّل أمتار النحاس الإضافية مع فاتورة الشراء لتعويضك بعد مراجعة المحاسبة.' : 'Record the extra copper metres with the purchase receipt to be reimbursed after accounting review.'}</p>
      </div></div>
      <RecordForm order={order} lang={lang} ctx={ctx} writes={writes} onRecorded={load} />
      {message ? <p role="alert" className="aw2-error">{message}</p> : null}
      {list.error ? <p role="alert" className="aw2-error">{list.error}</p> : null}
      {list.loaded && !list.items.length && !list.error ? <p role="status">{ar ? 'لا توجد مطالبات نحاس على هذا الطلب.' : 'No copper claims on this order.'}</p> : null}
      {list.items.map((claim) => (
        <div className="aw2-row" key={claim.claimId} data-claim={claim.claimId}>
          <div>
            <strong data-status>{word(claim.status)}</strong>
            <p>{ar ? 'الأمتار' : 'Metres'}: <span data-meters>{money(claim.meters, lang)} {ar ? 'م' : 'm'}</span> · {ar ? 'الفاتورة' : 'Receipt'}: {money(claim.receiptAmount, lang)} {ar ? 'ر.س' : 'SAR'}</p>
            {claim.status === 'final' ? <p data-reimbursement>{ar ? 'التعويض' : 'Reimbursement'}: {money(claim.reimbursementAmount, lang)} {ar ? 'ر.س' : 'SAR'}</p> : null}
          </div>
          {claim.status === 'recorded' ? <CancelControl claim={claim} lang={lang} ctx={ctx} writes={writes} onDone={load} /> : null}
        </div>
      ))}
    </article>
  );
}

// Renders nothing while the status loads, when the Worker's copper area is off (copperEnabled: AW, finance and installation HTTP
// plus INSTALLATION_COPPER_ENABLED, so never a form the Worker would refuse with 503), or when the order is not Zamil. Writes follow
// financeWrites only (ruling C23); AW writes play no part.
export default function TechnicianCopperSection({ order, lang }) {
  const status = useAwStatus();
  if (status.loading || !copperEnabled(status) || !order?.id || !isZamilOrder(order)) return null;
  return <CopperPanel order={order} lang={lang} writes={Boolean(status.financeWrites)} />;
}
