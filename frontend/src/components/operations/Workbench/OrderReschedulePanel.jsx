import React, { useEffect, useState } from 'react';
import { FiCalendar } from 'react-icons/fi';

import coreRepository from '../../../repositories/coreRepository';
import { isOrderTerminalStatus } from '../../../utils/internalOrders';
import { createOperationsEventOrigin } from '../../../utils/operations/events';

// Owner decision 2026-11-12: operations and customer service reschedule orders. A Zamil order's
// date is owned by Zamil and reaches RentIT through the sync, so only its time slot and
// coordination note can be changed here. Same rule as the server (ZAMIL_DATE_SOURCE_OWNED).
export const isZamilOwnedSchedule = (order = {}) =>
  String(order?.closurePolicy || '').trim() === 'provider_otp' && !Number(order?.projectId || 0);

const dateOnly = (value) => String(value || '').trim().slice(0, 10);

const copy = {
  ar: {
    title: 'إعادة الجدولة',
    date: 'تاريخ الموعد',
    time: 'وقت الموعد',
    note: 'ملاحظة التنسيق',
    reason: 'سبب التغيير',
    open: 'تغيير الموعد',
    save: 'حفظ الموعد',
    saving: 'جارٍ الحفظ...',
    cancel: 'إلغاء',
    dateRequired: 'اختر تاريخ الموعد.',
    unchanged: 'لم يتغير الموعد.',
    saved: 'حُفظ الموعد.',
    failed: 'تعذر حفظ الموعد.',
    zamilOwned: 'طلب زامل: تاريخ الموعد يحدده الزامل ويصل بالمزامنة؛ يمكن تعديل الوقت والملاحظة فقط.',
    current: 'الموعد الحالي',
    none: 'غير محدد',
  },
  en: {
    title: 'Reschedule',
    date: 'Appointment date',
    time: 'Appointment time',
    note: 'Coordination note',
    reason: 'Reason for change',
    open: 'Change appointment',
    save: 'Save appointment',
    saving: 'Saving...',
    cancel: 'Cancel',
    dateRequired: 'Choose the appointment date.',
    unchanged: 'The appointment did not change.',
    saved: 'Appointment saved.',
    failed: 'Unable to save the appointment.',
    zamilOwned: "Zamil order: the date is set in Zamil and arrives through the sync; only the time and note can be changed.",
    current: 'Current appointment',
    none: 'Not set',
  },
};

export default function OrderReschedulePanel({ lang = 'ar', onLocalOrderChange, onMutationOrigin, onOrderUpdated, order }) {
  const t = copy[lang === 'ar' ? 'ar' : 'en'];
  const zamilOwned = isZamilOwnedSchedule(order);
  const initial = () => ({
    date: dateOnly(order?.scheduledDate),
    time: String(order?.scheduledTime || '').trim(),
    note: String(order?.coordinationNote || '').trim(),
    reason: '',
  });
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setDraft(initial());
    setError('');
    // The order identity and its stored schedule define the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.id, order?.scheduledDate, order?.scheduledTime, order?.coordinationNote]);

  if (!order || isOrderTerminalStatus(order.status)) return null;

  const update = (field) => (event) => setDraft((current) => ({ ...current, [field]: event.target.value }));

  const save = async () => {
    setError('');
    setNotice('');
    const date = zamilOwned ? dateOnly(order.scheduledDate) : draft.date;
    if (!date) {
      setError(t.dateRequired);
      return;
    }
    const before = initial();
    if (date === before.date && draft.time === before.time && draft.note === before.note) {
      setNotice(t.unchanged);
      return;
    }
    const appointmentChanged = date !== before.date || draft.time !== before.time;
    const reason = draft.reason.trim().slice(0, 500);
    try {
      setSaving(true);
      const eventOriginToken = createOperationsEventOrigin();
      onMutationOrigin?.(eventOriginToken);
      const data = await coreRepository.orders.update(
        order.id,
        {
          scheduledDate: date,
          scheduledTime: draft.time,
          coordinationNote: draft.note,
          ...(appointmentChanged && reason ? { rescheduleReason: reason } : {}),
          ...(String(order.status || '').trim() === 'pending' ? { status: 'scheduled' } : {}),
          customerAction: 'none',
        },
        { eventOriginToken }
      );
      if (data?.order) {
        onLocalOrderChange?.(data.order);
        onOrderUpdated?.(data.order, order, eventOriginToken);
      }
      setNotice(t.saved);
      setExpanded(false);
    } catch (saveError) {
      setError(saveError?.response?.data?.message || saveError?.message || t.failed);
    } finally {
      setSaving(false);
    }
  };

  const current = [dateOnly(order.scheduledDate), String(order.scheduledTime || '').trim()].filter(Boolean).join(' ');

  return (
    <article className="detail-card ops-order-reschedule-panel" data-order-reschedule>
      <div className="task-detail-head compact">
        <div>
          <h4><FiCalendar aria-hidden="true" /> {t.title}</h4>
          <p className="muted">{t.current}: {current || t.none}</p>
        </div>
        {!expanded ? (
          <button className="btn-light" onClick={() => setExpanded(true)} type="button">{t.open}</button>
        ) : null}
      </div>
      {zamilOwned ? <p className="muted" data-zamil-schedule-owned>{t.zamilOwned}</p> : null}
      {expanded ? (
        <div className="ops-order-reschedule-form">
          <label className="field">
            <span className="field-label">{t.date}</span>
            <input className="input" disabled={saving || zamilOwned} name="scheduledDate" onChange={update('date')} type="date" value={zamilOwned ? dateOnly(order.scheduledDate) : draft.date} />
          </label>
          <label className="field">
            <span className="field-label">{t.time}</span>
            <input className="input" disabled={saving} name="scheduledTime" onChange={update('time')} type="time" value={draft.time} />
          </label>
          <label className="field">
            <span className="field-label">{t.note}</span>
            <textarea className="input" disabled={saving} maxLength={1000} name="coordinationNote" onChange={update('note')} rows="2" value={draft.note} />
          </label>
          <label className="field">
            <span className="field-label">{t.reason}</span>
            <textarea className="input" disabled={saving} maxLength={500} name="rescheduleReason" onChange={update('reason')} rows="2" value={draft.reason} />
          </label>
          <div className="ops-order-reschedule-actions">
            <button className="btn-primary" disabled={saving} onClick={save} type="button">{saving ? t.saving : t.save}</button>
            <button className="btn-light" disabled={saving} onClick={() => { setExpanded(false); setDraft(initial()); setError(''); }} type="button">{t.cancel}</button>
          </div>
        </div>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {notice && !error ? <p className="muted" role="status">{notice}</p> : null}
    </article>
  );
}
