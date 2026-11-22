import React from 'react';
import {
  FiAlertCircle,
  FiCalendar,
  FiCheckCircle,
  FiMessageCircle,
  FiPhone,
  FiX,
} from 'react-icons/fi';
import customerEngagementRepository from '../../repositories/customerEngagementRepository';

const copy = {
  ar: {
    eyebrow: 'تسجيل نتيجة التواصل', title: 'تواصل موثق', close: 'إغلاق', loading: 'جارٍ تحميل وسيلة التواصل...',
    contactMissing: 'لا يوجد رقم تواصل صالح لهذا السجل. يمكنك تسجيل تواصل ميداني أو تحديث ملف العميل أولًا.',
    call: 'فتح الاتصال', whatsapp: 'فتح واتساب', openingWarning: 'فتح الاتصال أو واتساب لا يسجل نتيجة تلقائيًا.',
    channel: 'قناة التواصل', outcome: 'النتيجة', contactName: 'الشخص الذي تم التواصل معه', publicNote: 'ملخص التواصل',
    internalNote: 'ملاحظة داخلية', nextFollowUp: 'إنشاء متابعة جديدة بعد حفظ النتيجة', dueAt: 'موعد المتابعة التالية',
    reason: 'سبب المتابعة', priority: 'الأولوية', normal: 'عادية', urgent: 'عاجلة', save: 'حفظ النتيجة وإكمال المتابعة',
    saving: 'جارٍ الحفظ...', error: 'تعذر حفظ نتيجة التواصل.', conflict: 'تم تعديل المتابعة من مستخدم آخر. أغلق النافذة وحدّث القائمة ثم حاول مجددًا.',
    phone: 'اتصال', other: 'أخرى', answered: 'تم الرد', noAnswer: 'لم يرد', busy: 'مشغول', wrongNumber: 'رقم خاطئ',
    confirmed: 'تم التأكيد', reschedule: 'طلب إعادة جدولة', information: 'تم تقديم المعلومات', escalated: 'تم التصعيد', outcomeOther: 'نتيجة أخرى',
    nextReasonPlaceholder: 'مثال: إعادة الاتصال لتأكيد الموعد', publicPlaceholder: 'اكتب النتيجة المختصرة التي تفيد المتابعة...',
    internalPlaceholder: 'تفاصيل داخلية لا تظهر للعميل...', requiredNext: 'حدد موعدًا مستقبليًا وسببًا للمتابعة التالية.',
  },
  en: {
    eyebrow: 'Record contact outcome', title: 'Documented contact', close: 'Close', loading: 'Loading contact details...',
    contactMissing: 'No valid contact number is available. Record an onsite outcome or update the customer file first.',
    call: 'Open call', whatsapp: 'Open WhatsApp', openingWarning: 'Opening call or WhatsApp does not record an outcome automatically.',
    channel: 'Contact channel', outcome: 'Outcome', contactName: 'Contact person', publicNote: 'Contact summary', internalNote: 'Internal note',
    nextFollowUp: 'Create a new follow-up after saving', dueAt: 'Next follow-up due', reason: 'Follow-up reason', priority: 'Priority',
    normal: 'Normal', urgent: 'Urgent', save: 'Save outcome and complete follow-up', saving: 'Saving...', error: 'Unable to save the contact outcome.',
    conflict: 'This follow-up was changed by another user. Close this dialog, refresh the queue, and try again.',
    phone: 'Call', other: 'Other', answered: 'Answered', noAnswer: 'No answer', busy: 'Busy', wrongNumber: 'Wrong number',
    confirmed: 'Confirmed', reschedule: 'Reschedule requested', information: 'Information provided', escalated: 'Escalated', outcomeOther: 'Other outcome',
    nextReasonPlaceholder: 'Example: Call again to confirm the visit', publicPlaceholder: 'Write a concise outcome for the next agent...',
    internalPlaceholder: 'Internal details that are not customer-facing...', requiredNext: 'Choose a future due time and a reason for the next follow-up.',
  },
};

const outcomeKeys = [
  ['answered', 'answered'], ['no_answer', 'noAnswer'], ['busy', 'busy'], ['wrong_number', 'wrongNumber'],
  ['confirmed', 'confirmed'], ['reschedule_requested', 'reschedule'], ['information_provided', 'information'],
  ['escalated', 'escalated'], ['other', 'outcomeOther'],
];

export default function CustomerInteractionDialog({ followUp, lang = 'en', onClose, onSaved }) {
  const t = copy[lang] || copy.en;
  const [contact, setContact] = React.useState(null);
  const [loadingContact, setLoadingContact] = React.useState(true);
  const [channel, setChannel] = React.useState('call');
  const [outcome, setOutcome] = React.useState('answered');
  const [contactName, setContactName] = React.useState('');
  const [publicNote, setPublicNote] = React.useState('');
  const [internalNote, setInternalNote] = React.useState('');
  const [createNext, setCreateNext] = React.useState(false);
  const [nextDueAt, setNextDueAt] = React.useState(() => nextLocalDateTime());
  const [nextReason, setNextReason] = React.useState('');
  const [nextPriority, setNextPriority] = React.useState('normal');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState('');
  const attemptRef = React.useRef(null);
  const titleRef = React.useRef(null);

  React.useEffect(() => {
    const controller = new AbortController();
    setLoadingContact(true);
    customerEngagementRepository.getSubjectContact(followUp.subject, { signal: controller.signal })
      .then((result) => {
        setContact(result);
        setContactName(result.contactName || '');
      })
      .catch((loadError) => {
        if (loadError?.name !== 'AbortError' && loadError?.code !== 'ERR_CANCELED') {
          setError(loadError?.response?.data?.message || loadError.message || t.error);
        }
      })
      .finally(() => setLoadingContact(false));
    titleRef.current?.focus();
    return () => controller.abort();
  }, [followUp.subject, t.error]);

  React.useEffect(() => {
    const handleKey = (event) => { if (event.key === 'Escape' && !submitting) onClose(); };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, submitting]);

  const change = (setter) => (event) => {
    attemptRef.current = null;
    setter(event.target.type === 'checkbox' ? event.target.checked : event.target.value);
  };

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!attemptRef.current) {
      let nextFollowUp = null;
      if (createNext) {
        const due = new Date(nextDueAt);
        if (!nextReason.trim() || Number.isNaN(due.getTime()) || due.getTime() <= Date.now()) {
          setError(t.requiredNext);
          return;
        }
        nextFollowUp = { dueAt: due.toISOString(), reason: nextReason.trim(), priority: nextPriority };
      }
      attemptRef.current = {
        channel,
        direction: 'outbound',
        outcome,
        contactPersonName: contactName.trim(),
        contactPhone: contact?.contactPhone || '',
        publicNote: publicNote.trim(),
        internalNote: internalNote.trim(),
        occurredAt: new Date().toISOString(),
        idempotencyKey: createIdempotencyKey(),
        completeFollowUpId: followUp.id,
        completeFollowUpVersion: followUp.version,
        nextFollowUp,
      };
    }
    setSubmitting(true);
    try {
      await customerEngagementRepository.recordInteraction(followUp.subject.kind, followUp.subject.id, attemptRef.current, followUp.subject.kind === 'project-site' ? { params: { projectId: followUp.subject.projectId } } : {});
      await onSaved({ createNext });
    } catch (saveError) {
      const status = saveError?.response?.status;
      const code = saveError?.response?.data?.code || '';
      setError(status === 409 || code === 'FOLLOW_UP_VERSION_CONFLICT' ? t.conflict : (saveError?.response?.data?.message || t.error));
    } finally {
      setSubmitting(false);
    }
  };

  const callHref = contact?.contactPhone ? `tel:${contact.contactPhone}` : '';
  const whatsappHref = contact?.whatsappPhoneE164 ? `https://wa.me/${contact.whatsappPhoneE164}` : '';

  return (
    <div className="ces-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !submitting) onClose(); }}>
      <section aria-labelledby="customer-interaction-dialog-title" aria-modal="true" className="ces-dialog" role="dialog">
        <header>
          <div><p className="ces-eyebrow">{t.eyebrow}</p><h2 id="customer-interaction-dialog-title" ref={titleRef} tabIndex="-1">{t.title}</h2><span>{followUp.subjectReference} · {followUp.subjectName}</span></div>
          <button aria-label={t.close} className="ces-dialog-close" disabled={submitting} onClick={onClose} type="button"><FiX /></button>
        </header>

        <div className="ces-contact-strip">
          {loadingContact ? <p>{t.loading}</p> : null}
          {!loadingContact && !contact?.contactPhone ? <p className="is-warning"><FiAlertCircle /> {t.contactMissing}</p> : null}
          {!loadingContact && contact?.contactPhone ? <strong>{contact.contactName || followUp.subjectName}<span>{contact.contactPhone}</span></strong> : null}
          <div className="ces-contact-actions">
            {callHref ? <a href={callHref} onClick={() => { if (channel !== 'call') attemptRef.current = null; setChannel('call'); }}><FiPhone /> {t.call}</a> : <span aria-disabled="true"><FiPhone /> {t.call}</span>}
            {whatsappHref ? <a href={whatsappHref} onClick={() => { if (channel !== 'whatsapp') attemptRef.current = null; setChannel('whatsapp'); }} rel="noreferrer" target="_blank"><FiMessageCircle /> {t.whatsapp}</a> : <span aria-disabled="true"><FiMessageCircle /> {t.whatsapp}</span>}
          </div>
          <small>{t.openingWarning}</small>
        </div>

        <form onSubmit={submit}>
          <div className="ces-dialog-grid">
            <label><span>{t.channel}</span><select value={channel} onChange={change(setChannel)}><option value="call">{t.phone}</option><option value="whatsapp">WhatsApp</option><option value="other">{t.other}</option></select></label>
            <label><span>{t.outcome}</span><select value={outcome} onChange={change(setOutcome)}>{outcomeKeys.map(([value, key]) => <option key={value} value={value}>{t[key]}</option>)}</select></label>
            <label className="is-wide"><span>{t.contactName}</span><input maxLength="200" value={contactName} onChange={change(setContactName)} /></label>
            <label className="is-wide"><span>{t.publicNote}</span><textarea maxLength="2000" placeholder={t.publicPlaceholder} rows="3" value={publicNote} onChange={change(setPublicNote)} /></label>
            <label className="is-wide"><span>{t.internalNote}</span><textarea maxLength="4000" placeholder={t.internalPlaceholder} rows="2" value={internalNote} onChange={change(setInternalNote)} /></label>
          </div>

          <label className="ces-next-toggle"><input checked={createNext} onChange={change(setCreateNext)} type="checkbox" /><span><FiCalendar /> {t.nextFollowUp}</span></label>
          {createNext ? <div className="ces-dialog-grid ces-next-fields">
            <label><span>{t.dueAt}</span><input min={nextLocalDateTime(0)} required type="datetime-local" value={nextDueAt} onChange={change(setNextDueAt)} /></label>
            <label><span>{t.priority}</span><select value={nextPriority} onChange={change(setNextPriority)}><option value="normal">{t.normal}</option><option value="urgent">{t.urgent}</option></select></label>
            <label className="is-wide"><span>{t.reason}</span><input maxLength="2000" placeholder={t.nextReasonPlaceholder} required value={nextReason} onChange={change(setNextReason)} /></label>
          </div> : null}

          {error ? <div className="ces-dialog-error" role="alert"><FiAlertCircle /> <span>{error}</span></div> : null}
          <footer><button className="ces-dialog-submit" disabled={submitting || loadingContact} type="submit"><FiCheckCircle /> {submitting ? t.saving : t.save}</button></footer>
        </form>
      </section>
    </div>
  );
}

function nextLocalDateTime(addDays = 1) {
  const date = new Date(Date.now() + addDays * 24 * 60 * 60 * 1000);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function createIdempotencyKey() {
  if (window.crypto?.randomUUID) return `customer-contact-${window.crypto.randomUUID()}`;
  return `customer-contact-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
