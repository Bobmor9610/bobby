import React from 'react';
import { FiAlertCircle, FiMessageCircle, FiRefreshCw } from 'react-icons/fi';
import { useLang } from '../context/LangContext';
import customerEngagementRepository from '../repositories/customerEngagementRepository';
import '../styles/customer-service-workspace.css';

const labels = {
  ar: { eyebrow: 'مركز علاقات العملاء', title: 'سجل التواصل', subtitle: 'سجل غير قابل للتعديل لنتائج التواصل المحفوظة فعليًا.', empty: 'لم تسجل نتائج تواصل بعد.', more: 'تحميل المزيد', refresh: 'تحديث', by: 'سجله', phone: 'الجوال المستخدم ينتهي بـ' },
  en: { eyebrow: 'Customer relationship center', title: 'Communication log', subtitle: 'An immutable timeline of explicitly recorded contact outcomes.', empty: 'No contact outcomes have been recorded.', more: 'Load more', refresh: 'Refresh', by: 'Recorded by', phone: 'Contact ending' },
};

export default function CustomerEngagementTimeline() {
  const { lang } = useLang();
  const t = labels[lang] || labels.en;
  const [rows, setRows] = React.useState([]);
  const [cursor, setCursor] = React.useState('');
  const [hasMore, setHasMore] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState('');

  const load = React.useCallback(async ({ append = false } = {}) => {
    setLoading(true); setError('');
    try {
      const page = await customerEngagementRepository.listTimeline({ limit: 40, ...(append && cursor ? { cursor } : {}) });
      const next = Array.isArray(page.results) ? page.results : [];
      setRows((current) => append ? [...current, ...next] : next);
      setCursor(page.nextCursor || ''); setHasMore(Boolean(page.hasMore));
    } catch (loadError) {
      setError(loadError?.response?.data?.message || loadError.message || t.empty);
    } finally { setLoading(false); }
  }, [cursor, t.empty]);

  React.useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main className="customer-service-shell ces-timeline-shell">
      <header className="ces-hero"><div><p className="ces-eyebrow">{t.eyebrow}</p><h1>{t.title}</h1><p>{t.subtitle}</p></div><div className="ces-hero-status"><button onClick={() => load()} disabled={loading} type="button"><FiRefreshCw /> {t.refresh}</button></div></header>
      <section className="ces-timeline-panel">
        {error ? <div className="ces-state is-error"><FiAlertCircle /><p>{error}</p></div> : null}
        {!error && !loading && !rows.length ? <div className="ces-state"><FiMessageCircle /><p>{t.empty}</p></div> : null}
        <div className="ces-timeline-list">
          {rows.map((row) => (
            <article key={row.id}>
              <span className="ces-timeline-dot" aria-hidden="true" />
              <div><header><strong>{row.subjectReference}</strong><time>{formatTime(row.occurredAt, lang)}</time></header><h2>{row.subjectName}</h2><p>{row.publicNote || row.outcome}</p><footer><span>{row.channel} · {row.outcome}</span><span>{t.by}: {row.actorName}</span>{row.contactPhoneLast4 ? <span>{t.phone} {row.contactPhoneLast4}</span> : null}</footer></div>
            </article>
          ))}
        </div>
        {loading ? <div className="ces-state"><span className="ces-loader" /></div> : null}
        {!loading && hasMore ? <button className="ces-load-more" onClick={() => load({ append: true })} type="button">{t.more}</button> : null}
      </section>
    </main>
  );
}

function formatTime(value, lang) { return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' }).format(new Date(value)); }
