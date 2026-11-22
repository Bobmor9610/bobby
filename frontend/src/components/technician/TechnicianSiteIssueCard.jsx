import React, { useRef, useState } from 'react';

import {
  newSiteIssueKey, SITE_ISSUE_CATEGORIES, siteIssueCategoryLabel, siteIssueErrorMessage, siteIssuesApi,
} from '../../services/siteIssuesApi';

// Owner decision 2026-11-12: technicians cannot reschedule; they report why the work cannot
// proceed. The report does not change the order's status, date or assignment.
const copy = {
  ar: {
    title: 'الإبلاغ عن مشكلة في الموقع',
    hint: 'أبلغ العمليات وخدمة العملاء إذا تعذر التنفيذ. لا يغيّر البلاغ موعد الطلب أو حالته؛ هم من يعيدون الجدولة.',
    open: 'الإبلاغ عن مشكلة',
    category: 'نوع المشكلة',
    choose: 'اختر نوع المشكلة',
    note: 'تفاصيل',
    noteRequired: 'التفاصيل مطلوبة لسبب «آخر».',
    send: 'إرسال البلاغ',
    sending: 'جارٍ الإرسال...',
    cancel: 'إلغاء',
    sent: 'أُرسل البلاغ إلى العمليات وخدمة العملاء.',
  },
  en: {
    title: 'Report a problem on site',
    hint: 'Tell operations and customer service when the work cannot proceed. A report does not change the appointment or status; they reschedule.',
    open: 'Report a problem',
    category: 'Problem type',
    choose: 'Choose the problem type',
    note: 'Details',
    noteRequired: 'Details are required for "Other".',
    send: 'Send report',
    sending: 'Sending...',
    cancel: 'Cancel',
    sent: 'The report was sent to operations and customer service.',
  },
};

export default function TechnicianSiteIssueCard({ lang = 'ar', order, api = siteIssuesApi }) {
  const t = copy[lang === 'ar' ? 'ar' : 'en'];
  const [expanded, setExpanded] = useState(false);
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  // One key per opened form: a retry after a network error reuses it, so it never duplicates.
  const key = useRef('');

  const status = String(order?.status || '').trim();
  if (!order?.id || ['completed', 'canceled'].includes(status)) return null;

  const open = () => {
    key.current = newSiteIssueKey();
    setCategory(''); setNote(''); setError(''); setSent('');
    setExpanded(true);
  };

  const submit = async () => {
    setError('');
    if (!category) { setError(siteIssueErrorMessage({ response: { data: { code: 'SITE_ISSUE_CATEGORY_INVALID' } } }, lang)); return; }
    if (category === 'other' && !note.trim()) { setError(t.noteRequired); return; }
    try {
      setSending(true);
      await api.report(order.id, { category, note: note.trim() }, key.current);
      setSent(t.sent);
      setExpanded(false);
    } catch (submitError) {
      setError(siteIssueErrorMessage(submitError, lang));
    } finally {
      setSending(false);
    }
  };

  return (
    <article className="detail-card technician-site-issue-card" data-site-issue-card>
      <div className="task-detail-head compact">
        <div>
          <h4>{t.title}</h4>
          <p className="muted">{t.hint}</p>
        </div>
      </div>
      {!expanded ? (
        <button className="btn-secondary" onClick={open} type="button">{t.open}</button>
      ) : (
        <div className="technician-site-issue-form">
          <label className="field">
            <span className="field-label">{t.category}</span>
            <select className="input" disabled={sending} name="siteIssueCategory" onChange={(event) => setCategory(event.target.value)} value={category}>
              <option value="">{t.choose}</option>
              {SITE_ISSUE_CATEGORIES.map((value) => <option key={value} value={value}>{siteIssueCategoryLabel(value, lang)}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field-label">{t.note}</span>
            <textarea className="input" disabled={sending} maxLength={1000} name="siteIssueNote" onChange={(event) => setNote(event.target.value)} rows="3" value={note} />
          </label>
          <div className="technician-site-issue-actions">
            <button className="btn-primary" disabled={sending} onClick={submit} type="button">{sending ? t.sending : t.send}</button>
            <button className="btn-light" disabled={sending} onClick={() => setExpanded(false)} type="button">{t.cancel}</button>
          </div>
        </div>
      )}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {sent && !error ? <p className="muted" role="status">{sent}</p> : null}
    </article>
  );
}
