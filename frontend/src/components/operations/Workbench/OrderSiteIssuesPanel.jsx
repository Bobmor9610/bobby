import React, { useCallback, useEffect, useState } from 'react';
import { FiAlertTriangle } from 'react-icons/fi';

import { siteIssueCategoryLabel, siteIssueErrorMessage, siteIssuesApi } from '../../../services/siteIssuesApi';

// Owner decision 2026-11-12: technicians report site problems; operations and customer service
// see them on the order and resolve them (and may then reschedule from the panel above).
const copy = {
  ar: {
    title: 'مشاكل الموقع المبلغ عنها',
    open: 'مفتوحة',
    resolved: 'تمت معالجتها',
    by: 'أبلغ',
    resolve: 'معالجة',
    resolutionNote: 'ما الذي تم؟',
    confirm: 'تأكيد المعالجة',
    saving: 'جارٍ الحفظ...',
    cancel: 'إلغاء',
    noteRequired: 'اكتب ما تم لمعالجة المشكلة.',
    resolvedBy: 'عالجها',
    loadFailed: 'تعذر تحميل مشاكل الموقع.',
  },
  en: {
    title: 'Reported site problems',
    open: 'Open',
    resolved: 'Resolved',
    by: 'Reported by',
    resolve: 'Resolve',
    resolutionNote: 'What was done?',
    confirm: 'Confirm resolution',
    saving: 'Saving...',
    cancel: 'Cancel',
    noteRequired: 'Write what was done to resolve it.',
    resolvedBy: 'Resolved by',
    loadFailed: 'Unable to load site problems.',
  },
};

const when = (value, lang) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(lang === 'ar' ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh' });
};

export default function OrderSiteIssuesPanel({ lang = 'ar', order, api = siteIssuesApi }) {
  const t = copy[lang === 'ar' ? 'ar' : 'en'];
  const [issues, setIssues] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [resolvingId, setResolvingId] = useState(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const orderId = order?.id;

  const load = useCallback(async (signal) => {
    if (!orderId) return;
    try {
      setLoadError('');
      const next = await api.listForOrder(orderId, { signal });
      if (!signal?.aborted) setIssues(Array.isArray(next) ? next : []);
    } catch (failure) {
      if (!signal?.aborted && failure?.name !== 'CanceledError') setLoadError(t.loadFailed);
    }
  }, [api, orderId, t.loadFailed]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const openIssues = issues.filter((issue) => issue.status === 'open');
  const resolvedIssues = issues.filter((issue) => issue.status !== 'open');
  if (!issues.length && !loadError) return null;

  const resolve = async (issueId) => {
    setError('');
    if (!note.trim()) { setError(t.noteRequired); return; }
    try {
      setSaving(true);
      await api.resolve(issueId, note.trim());
      setResolvingId(null);
      setNote('');
      await load();
    } catch (failure) {
      setError(siteIssueErrorMessage(failure, lang));
      if (failure?.response?.data?.code === 'SITE_ISSUE_ALREADY_RESOLVED') await load();
    } finally {
      setSaving(false);
    }
  };

  const describe = (issue) => (
    <>
      <strong>{siteIssueCategoryLabel(issue.category, lang)}</strong>
      {issue.note ? <p style={{ whiteSpace: 'pre-wrap' }}>{issue.note}</p> : null}
      <small className="muted">{t.by}: {issue.reportedByName || '—'} · {when(issue.createdAt, lang)}</small>
    </>
  );

  return (
    <article className="detail-card order-site-issues-panel" data-order-site-issues>
      <h4><FiAlertTriangle aria-hidden="true" /> {t.title}</h4>
      {loadError ? <p className="form-error" role="alert">{loadError}</p> : null}
      {openIssues.length ? (
        <ul className="order-site-issues-open" aria-label={t.open}>
          {openIssues.map((issue) => (
            <li key={issue.id} data-site-issue-open={issue.id}>
              {describe(issue)}
              {resolvingId === issue.id ? (
                <div className="order-site-issue-resolve">
                  <label className="field">
                    <span className="field-label">{t.resolutionNote}</span>
                    <textarea className="input" disabled={saving} maxLength={1000} name="resolutionNote" onChange={(event) => setNote(event.target.value)} rows="2" value={note} />
                  </label>
                  <div className="order-site-issue-actions">
                    <button className="btn-primary" disabled={saving} onClick={() => resolve(issue.id)} type="button">{saving ? t.saving : t.confirm}</button>
                    <button className="btn-light" disabled={saving} onClick={() => { setResolvingId(null); setNote(''); setError(''); }} type="button">{t.cancel}</button>
                  </div>
                </div>
              ) : (
                <button className="btn-light" onClick={() => { setResolvingId(issue.id); setNote(''); setError(''); }} type="button">{t.resolve}</button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {resolvedIssues.length ? (
        <details>
          <summary>{t.resolved} ({resolvedIssues.length})</summary>
          <ul>
            {resolvedIssues.map((issue) => (
              <li key={issue.id}>
                {describe(issue)}
                <p className="muted">{t.resolvedBy}: {issue.resolvedByName || '—'} · {when(issue.resolvedAt, lang)} — {issue.resolutionNote}</p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </article>
  );
}
