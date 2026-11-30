import React, { useState } from 'react';
import coreRepository from '../../repositories/coreRepository';

// Records why an open order is still awaiting a reason in the end-of-day report, through the
// existing order update route (coreRepository.orders.update, which also broadcasts
// operations-updated so the report reloads and the row leaves the list).
//
// Mapping to the fields the server accepts and the report's recordedReason reads:
//  - unreachable: delayReason starting with the [unreachable] marker -> customer_unreachable
//    (contactOutcome is not stored on the order, so the marker carries the meaning).
//  - defer: customerAction "defer_requested" -> customer_deferred (no status, schedule or
//    notification side effects on the update route).
//  - operational: delayReason = the typed text -> operational_reason.
// The optional note goes to delayNote, which never counts as a reason on its own.
export const UNREACHABLE_REASON_MARKER = '[unreachable]';
export const REASON_TEXT_MAX = 500;

const COPY = {
  ar: {
    add: 'أضف سبباً', title: 'سبب بقاء الطلب مفتوحاً', choice: 'السبب', choose: 'اختر السبب',
    unreachable: 'تعذّر الوصول للعميل', defer: 'العميل طلب التأجيل', operational: 'سبب تشغيلي',
    text: 'وصف السبب التشغيلي', note: 'ملاحظة (اختيارية)', save: 'حفظ السبب', saving: 'جارٍ الحفظ...', cancel: 'إلغاء',
    choiceRequired: 'اختر السبب.', textRequired: 'اكتب السبب التشغيلي.', saved: 'تم حفظ السبب.', failed: 'تعذر حفظ السبب.',
  },
  en: {
    add: 'Add reason', title: 'Why the order is still open', choice: 'Reason', choose: 'Choose a reason',
    unreachable: 'Customer unreachable', defer: 'Customer asked to defer', operational: 'Operational reason',
    text: 'Operational reason details', note: 'Note (optional)', save: 'Save reason', saving: 'Saving...', cancel: 'Cancel',
    choiceRequired: 'Choose a reason.', textRequired: 'Write the operational reason.', saved: 'Reason saved.', failed: 'Unable to save the reason.',
  },
};

const BILINGUAL_UNREACHABLE = 'تعذّر الوصول للعميل / Customer unreachable';

export function buildReasonPayload(kind, text = '', note = '') {
  const cleanNote = String(note || '').trim();
  const payload = {};
  if (kind === 'unreachable') payload.delayReason = `${UNREACHABLE_REASON_MARKER} ${BILINGUAL_UNREACHABLE}`;
  else if (kind === 'defer') payload.customerAction = 'defer_requested';
  else if (kind === 'operational') payload.delayReason = String(text || '').trim();
  if (cleanNote) payload.delayNote = cleanNote;
  return payload;
}

export default function AddReasonAction({ order, lang = 'ar', onSaved }) {
  const t = COPY[lang === 'en' ? 'en' : 'ar'];
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  if (done) return <span role="status">{t.saved}</span>;
  if (!open) return <button type="button" className="r-button" onClick={() => setOpen(true)}>{t.add}</button>;

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    if (!kind) { setError(t.choiceRequired); return; }
    if (kind === 'operational' && !text.trim()) { setError(t.textRequired); return; }
    setError('');
    setSaving(true);
    try {
      const data = await coreRepository.orders.update(order.id, buildReasonPayload(kind, text, note));
      setDone(true);
      onSaved?.(data?.order || null);
    } catch (saveError) {
      // The typed text stays so the manager can retry.
      setError(saveError?.response?.data?.message || saveError?.message || t.failed);
      setSaving(false);
    }
  };

  const idBase = `add-reason-${String(order.id).replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <form className="add-reason-form" onSubmit={submit} aria-label={`${t.title} ${order.requestNumber || order.id}`}>
      <label htmlFor={`${idBase}-kind`}>{t.choice}</label>
      <select id={`${idBase}-kind`} name="reasonKind" value={kind} disabled={saving} onChange={(event) => { setKind(event.target.value); setError(''); }}>
        <option value="">{t.choose}</option>
        <option value="unreachable">{`${COPY.ar.unreachable} / ${COPY.en.unreachable}`}</option>
        <option value="defer">{`${COPY.ar.defer} / ${COPY.en.defer}`}</option>
        <option value="operational">{`${COPY.ar.operational} / ${COPY.en.operational}`}</option>
      </select>
      {kind === 'operational' ? (
        <>
          <label htmlFor={`${idBase}-text`}>{t.text}</label>
          <textarea id={`${idBase}-text`} name="reasonText" rows="2" maxLength={REASON_TEXT_MAX} value={text} disabled={saving} onChange={(event) => setText(event.target.value)} />
        </>
      ) : null}
      <label htmlFor={`${idBase}-note`}>{t.note}</label>
      <textarea id={`${idBase}-note`} name="reasonNote" rows="2" maxLength={REASON_TEXT_MAX} value={note} disabled={saving} onChange={(event) => setNote(event.target.value)} />
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="add-reason-actions">
        <button type="submit" className="r-button" disabled={saving}>{saving ? t.saving : t.save}</button>
        <button type="button" className="btn-light" disabled={saving} onClick={() => { setOpen(false); setError(''); }}>{t.cancel}</button>
      </div>
    </form>
  );
}
