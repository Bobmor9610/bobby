import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { siteIssueCategoryLabel, siteIssuesApi } from '../../../services/siteIssuesApi';

// Owner decision 2026-11-12: open technician site problems, newest first, next to the
// assignment attention list. Resolution happens on the order (OrderSiteIssuesPanel).
const copy = {
  ar: { title: 'مشاكل مواقع مفتوحة', empty: 'لا توجد مشاكل مواقع مفتوحة.', refresh: 'تحديث', failed: 'تعذر تحميل مشاكل المواقع.', by: 'أبلغ' },
  en: { title: 'Open site problems', empty: 'No open site problems.', refresh: 'Refresh', failed: 'Unable to load site problems.', by: 'Reported by' },
};

export default function OpenSiteIssuesPanel({ lang = 'ar', ordersPath = '', api = siteIssuesApi }) {
  const t = copy[lang === 'ar' ? 'ar' : 'en'];
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (signal) => {
    setLoading(true);
    try {
      setError('');
      const next = await api.listOpen({ limit: 50, signal });
      if (!signal?.aborted) setIssues(Array.isArray(next) ? next : []);
    } catch (failure) {
      if (!signal?.aborted && failure?.name !== 'CanceledError') setError(t.failed);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [api, t.failed]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <section className="ops-open-site-issues" data-open-site-issues aria-label={t.title}>
      <div className="ops-open-site-issues-head">
        <h3>{t.title} ({issues.length})</h3>
        <button className="btn-light" disabled={loading} onClick={() => load()} type="button">{t.refresh}</button>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {!loading && !error && !issues.length ? <p className="muted">{t.empty}</p> : null}
      {issues.length ? (
        <ul>
          {issues.map((issue) => (
            <li key={issue.id}>
              <Link to={`${ordersPath}/${encodeURIComponent(issue.serviceOrderId)}`}>{issue.orderReference || issue.serviceOrderId}</Link>
              {' · '}<strong>{siteIssueCategoryLabel(issue.category, lang)}</strong>
              {issue.city ? ` · ${issue.city}` : ''}
              {issue.note ? <p>{issue.note}</p> : null}
              <small className="muted">{t.by}: {issue.reportedByName || '—'}</small>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
