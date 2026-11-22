import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  FiAlertCircle,
  FiCalendar,
  FiCheckCircle,
  FiClock,
  FiMessageCircle,
  FiPlusCircle,
  FiRefreshCw,
  FiSearch,
  FiUsers,
} from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import CustomerInteractionDialog from '../components/customerService/CustomerInteractionDialog';
import customerEngagementRepository from '../repositories/customerEngagementRepository';
import '../styles/customer-service-workspace.css';

const copy = {
  ar: {
    eyebrow: 'مركز علاقات العملاء', title: 'متابعة اليوم', subtitle: 'قائمة عمل حقيقية مبنية على المواعيد ونتائج التواصل المسجلة.',
    ready: 'متصل بسجل المتابعة', refresh: 'تحديث', myWork: 'متابعاتي', workspace: 'فريق خدمة العملاء',
    overdue: 'متأخرة', today: 'اليوم', tomorrow: 'غدًا', upcoming: 'قادمة', urgent: 'عاجلة', total: 'الإجمالي',
    queueTitle: 'قائمة التواصل', queueHint: 'رتبت حسب أقرب موعد. لا يعد فتح الاتصال أو واتساب نتيجة مسجلة.',
    empty: 'لا توجد متابعات ضمن هذا النطاق.', error: 'تعذر تحميل مركز التواصل.', retry: 'إعادة المحاولة',
    filters: 'تصفية المتابعات', all: 'الكل', phone: 'آخر أرقام الجوال', assignee: 'المسؤول',
    customerFile: 'فتح ملف العميل', newOrder: 'طلب خدمة عملاء', newComplaint: 'تسجيل شكوى', communicationLog: 'سجل التواصل',
    quickActions: 'إجراءات سريعة', dueAt: 'موعد المتابعة', scopeMine: 'المسندة لي', scopeWorkspace: 'مساحة الفريق', contact: 'بدء التواصل',
    saved: 'تم حفظ نتيجة التواصل وتحديث قائمة المتابعة.',
    refreshed: (count) => count ? `تم إنشاء ${count} متابعة جديدة من المواعيد والشكاوى والمدارس.` : 'قائمة المتابعة محدثة ولا توجد مهام جديدة.',
    automatic: 'تلقائية', more: 'تحميل المزيد',
    zamilTitle: 'متابعة عملاء زامل', zamilSubtitle: 'طلبات زامل التي تحتاج تواصلًا أو تأكيد موعد أو متابعة نتيجة.',
    schoolTitle: 'تنسيق المدارس', schoolSubtitle: 'متابعات المدارس ومواعيد التنسيق المرتبطة بمشروع المدارس.',
    search: 'بحث', searchPlaceholder: 'SO ID أو الجوال أو اسم العميل أو المدرسة', clearSearch: 'مسح البحث',
  },
  en: {
    eyebrow: 'Customer relationship center', title: 'Today follow-up', subtitle: 'A real work queue driven by due dates and recorded contact outcomes.',
    ready: 'Connected to follow-up records', refresh: 'Refresh', myWork: 'My follow-ups', workspace: 'Customer service team',
    overdue: 'Overdue', today: 'Today', tomorrow: 'Tomorrow', upcoming: 'Upcoming', urgent: 'Urgent', total: 'Total',
    queueTitle: 'Contact queue', queueHint: 'Sorted by next due time. Opening call or WhatsApp is not a recorded outcome.',
    empty: 'No follow-ups in this scope.', error: 'Unable to load the engagement center.', retry: 'Retry',
    filters: 'Follow-up filters', all: 'All', phone: 'Phone ending', assignee: 'Owner',
    customerFile: 'Open customer file', newOrder: 'Customer service order', newComplaint: 'New complaint', communicationLog: 'Communication log',
    quickActions: 'Quick actions', dueAt: 'Follow-up due', scopeMine: 'Assigned to me', scopeWorkspace: 'Team workspace', contact: 'Start contact',
    saved: 'The contact outcome was saved and the follow-up queue was refreshed.',
    refreshed: (count) => count ? `${count} new follow-ups were created from appointments, complaints, and schools.` : 'The queue is current; no new follow-ups were needed.',
    automatic: 'Automatic', more: 'Load more',
    zamilTitle: 'Zamil customer follow-up', zamilSubtitle: 'Zamil orders that need contact, appointment confirmation, or an outcome follow-up.',
    schoolTitle: 'School coordination', schoolSubtitle: 'School contacts and coordination dates linked to the school project.',
    search: 'Search', searchPlaceholder: 'SO ID, phone, customer, or school', clearSearch: 'Clear search',
  },
};
const dueFilters = new Set(['all', 'overdue', 'today', 'tomorrow', 'upcoming']);

export default function CustomerEngagementWorkspace({ view = 'all' }) {
  const { user } = useAuth();
  const { lang } = useLang();
  const location = useLocation();
  const t = copy[lang] || copy.en;
  const basePath = user?.role === 'admin' ? '/admin/customer-service' : '/customer-service';
  const [scope, setScope] = React.useState('mine');
  const [due, setDue] = React.useState(() => {
    const requested = new URLSearchParams(location.search).get('due') || 'today';
    return dueFilters.has(requested) ? requested : 'today';
  });
  const [summary, setSummary] = React.useState(null);
  const [followUps, setFollowUps] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [cursor, setCursor] = React.useState('');
  const [hasMore, setHasMore] = React.useState(false);
  const generationRef = React.useRef(0);
  const pageRef = React.useRef({ cursor: '', hasMore: false });
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [activeFollowUp, setActiveFollowUp] = React.useState(null);
  const [searchDraft, setSearchDraft] = React.useState('');
  const [search, setSearch] = React.useState('');
  const subjectType = view === 'zamil' || view === 'school' ? view : 'all';
  const heading = view === 'zamil'
    ? { title: t.zamilTitle, subtitle: t.zamilSubtitle }
    : view === 'school'
      ? { title: t.schoolTitle, subtitle: t.schoolSubtitle }
      : { title: t.title, subtitle: t.subtitle };

  const load = React.useCallback(async ({ append = false } = {}) => {
    const pageCursor = append ? pageRef.current.cursor : '';
    if (append && (!pageRef.current.hasMore || !pageCursor)) return;
    const generation = ++generationRef.current;
    setLoading(true);
    setError('');
    if (!append) {
      pageRef.current = { cursor: '', hasMore: false };
      setCursor(''); setHasMore(false);
    }
    try {
      const [summaryResult, followUpResult] = await Promise.all([
        append ? Promise.resolve(null) : customerEngagementRepository.getSummary(),
        customerEngagementRepository.listFollowUps({ scope, due, subjectType, search, limit: 50, ...(pageCursor ? { cursor: pageCursor } : {}) }),
      ]);
      if (generation !== generationRef.current) return;
      if (summaryResult) setSummary(summaryResult);
      const rows = Array.isArray(followUpResult.results) ? followUpResult.results : [];
      setFollowUps(current => append ? [...new Map([...current, ...rows].map(row => [row.id, row])).values()] : rows);
      const nextCursor = followUpResult.nextCursor || '';
      const more = Boolean(followUpResult.hasMore && nextCursor);
      pageRef.current = { cursor: nextCursor, hasMore: more };
      setCursor(nextCursor); setHasMore(more);
    } catch (loadError) {
      if (generation === generationRef.current) setError(loadError?.response?.data?.message || loadError.message || t.error);
    } finally {
      if (generation === generationRef.current) setLoading(false);
    }
  }, [due, scope, search, subjectType, t.error]);

  const submitSearch = React.useCallback((event) => {
    event.preventDefault();
    setSearch(searchDraft.trim());
  }, [searchDraft]);

  const clearSearch = React.useCallback(() => {
    setSearchDraft('');
    setSearch('');
  }, []);

  const interactionSaved = React.useCallback(async () => {
    setActiveFollowUp(null);
    setNotice(t.saved);
    await load();
  }, [load, t.saved]);

  const refreshFromSources = React.useCallback(async () => {
    const generation = ++generationRef.current;
    setLoading(true);
    setError('');
    try {
      const result = await customerEngagementRepository.materializeFollowUps();
      if (generation !== generationRef.current) return;
      setNotice(t.refreshed(Number(result.createdCount || 0)));
      await load();
    } catch (refreshError) {
      if (generation !== generationRef.current) return;
      setError(refreshError?.response?.data?.message || refreshError.message || t.error);
      setLoading(false);
    }
  }, [load, t]);

  React.useEffect(() => { load(); return () => { generationRef.current += 1; }; }, [load]);

  const counts = summary?.[scope] || { overdue: 0, today: 0, tomorrow: 0, upcoming: 0, urgent: 0, total: 0 };
  const metricKeys = ['overdue', 'today', 'tomorrow', 'upcoming', 'urgent', 'total'];
  const quickActions = [
    { label: t.customerFile, to: `${basePath}/customer-file`, icon: FiSearch },
    { label: t.newOrder, to: user?.role === 'admin' ? '/admin/new-order' : `${basePath}/new-order`, icon: FiPlusCircle },
    { label: t.newComplaint, to: user?.role === 'admin' ? '/admin/complaints/new' : `${basePath}/complaints/new`, icon: FiAlertCircle },
    { label: t.communicationLog, to: `${basePath}/interactions`, icon: FiMessageCircle },
  ];

  return (
    <main className="customer-service-shell" data-testid="customer-engagement-workspace">
      <header className="ces-hero">
        <div>
          <p className="ces-eyebrow">{t.eyebrow}</p>
          <h1>{heading.title}</h1>
          <p>{heading.subtitle}</p>
        </div>
        <div className="ces-hero-status">
          <span><FiCheckCircle aria-hidden="true" /> {t.ready}</span>
          <button type="button" onClick={refreshFromSources} disabled={loading}><FiRefreshCw aria-hidden="true" /> {t.refresh}</button>
        </div>
      </header>

      <section className="ces-scope-bar" aria-label={t.filters}>
        <div className="ces-segmented">
          <button className={scope === 'mine' ? 'is-active' : ''} onClick={() => setScope('mine')} type="button"><FiClock aria-hidden="true" /> {t.scopeMine}</button>
          <button className={scope === 'workspace' ? 'is-active' : ''} onClick={() => setScope('workspace')} type="button"><FiUsers aria-hidden="true" /> {t.scopeWorkspace}</button>
        </div>
        <div className="ces-date-note"><FiCalendar aria-hidden="true" /> {summary?.operationalDate || '—'}</div>
      </section>

      <form className="ces-search-bar" onSubmit={submitSearch} role="search">
        <label htmlFor="customer-engagement-search">{t.search}</label>
        <div>
          <FiSearch aria-hidden="true" />
          <input id="customer-engagement-search" type="search" value={searchDraft} placeholder={t.searchPlaceholder} maxLength={120} onChange={(event) => setSearchDraft(event.target.value)} />
        </div>
        <button type="submit">{t.search}</button>
        {search ? <button className="is-secondary" type="button" onClick={clearSearch}>{t.clearSearch}</button> : null}
      </form>

      {notice ? <div className="ces-success-notice" role="status"><FiCheckCircle aria-hidden="true" /> {notice}<button aria-label="Dismiss" onClick={() => setNotice('')} type="button">×</button></div> : null}

      {subjectType === 'all' && !loading && !error && summary ? (
        <section className="ces-metrics" aria-label={scope === 'mine' ? t.myWork : t.workspace}>
          {metricKeys.map((key) => {
            const className = `${due === key ? 'is-selected' : ''}${key === 'overdue' || key === 'urgent' ? ' is-risk' : ''}`;
            const content = <><span>{t[key]}</span><strong>{counts[key] || 0}</strong></>;
            if (['overdue', 'today', 'tomorrow', 'upcoming'].includes(key)) {
              return <button className={className} key={key} onClick={() => setDue(key)} type="button">{content}</button>;
            }
            return <article className={className} key={key}>{content}</article>;
          })}
        </section>
      ) : null}

      {subjectType === 'all' && !loading && !error && summary ? <section className="ces-kpi-panel">
        <h2>{lang === 'ar' ? 'مؤشرات أداء المتابعة' : 'Follow-up KPI dashboard'}</h2>
        <p>{lang === 'ar' ? 'توزيع المتابعات المفتوحة في النطاق المختار، وليس تقييمًا لرضا العملاء أو نسبة إنجاز.' : 'Open follow-ups in the selected scope. These are workload indicators, not satisfaction or completion rates.'}</p>
        {['overdue', 'today', 'tomorrow', 'upcoming'].map((key) => {
          const total = Number(counts.total) || 0;
          const value = Number(counts[key]) || 0;
          const rate = total > 0 ? Math.min(100, Math.max(0, value / total * 100)) : null;
          return <article key={key}><span>{t[key]}</span><progress aria-label={t[key]} value={rate || 0} max="100" /><strong>{rate === null ? '—' : `${new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en', { maximumFractionDigits: 1 }).format(rate)}%`}</strong><small>{value} / {total}</small></article>;
        })}
      </section> : null}

      <div className="ces-work-grid">
        <section className="ces-queue-panel">
          <div className="ces-section-heading">
            <div><h2>{t.queueTitle}</h2><p>{t.queueHint}</p></div>
            <select aria-label={t.filters} value={due} onChange={(event) => setDue(event.target.value)}>
              <option value="all">{t.all}</option><option value="overdue">{t.overdue}</option><option value="today">{t.today}</option>
              <option value="tomorrow">{t.tomorrow}</option><option value="upcoming">{t.upcoming}</option>
            </select>
          </div>
          {error ? <div className="ces-state is-error"><FiAlertCircle /><p>{error}</p><button onClick={load} type="button">{t.retry}</button></div> : null}
          {!error && loading ? <div className="ces-state"><span className="ces-loader" /> <p>{t.refresh}...</p></div> : null}
          {!error && !loading && !followUps.length ? <div className="ces-state"><FiCheckCircle /><p>{t.empty}</p></div> : null}
          {!error && !loading && followUps.length ? (
            <div className="ces-followup-list">
              {followUps.map((item) => <FollowUpCard item={item} key={item.id} lang={lang} onContact={() => setActiveFollowUp(item)} t={t} />)}
            </div>
          ) : null}
          {!error && !loading && hasMore && cursor ? <button className="ces-load-more" onClick={() => load({ append: true })} type="button">{t.more}</button> : null}
        </section>

        <aside className="ces-actions-panel">
          <div className="ces-section-heading"><div><h2>{t.quickActions}</h2><p>{t.subtitle}</p></div></div>
          <nav>{quickActions.map(({ icon: Icon, label, to }) => <Link key={to} to={to}><Icon aria-hidden="true" /><span>{label}</span></Link>)}</nav>
        </aside>
      </div>
      {activeFollowUp ? <CustomerInteractionDialog followUp={activeFollowUp} lang={lang} onClose={() => setActiveFollowUp(null)} onSaved={interactionSaved} /> : null}
    </main>
  );
}

function FollowUpCard({ item, lang, onContact, t }) {
  const dueLabel = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' }).format(new Date(item.dueAt));
  return (
    <article className={`ces-followup-card${item.priority === 'urgent' ? ' is-urgent' : ''}`}>
      <div className="ces-card-main">
        <div className="ces-card-title"><span>{item.subjectReference}</span>{item.automationRule ? <b className="is-automatic">{t.automatic}</b> : null}{item.priority === 'urgent' ? <b>{t.urgent}</b> : null}</div>
        <h3>{item.subjectName}</h3><p>{item.reason}</p>
      </div>
      <div className="ces-card-side"><dl><div><dt>{t.dueAt}</dt><dd>{dueLabel}</dd></div><div><dt>{t.assignee}</dt><dd>{item.assigneeName}</dd></div><div><dt>{t.phone}</dt><dd>{item.contactPhoneLast4 ? `•••• ${item.contactPhoneLast4}` : '—'}</dd></div></dl><button className="ces-contact-button" onClick={onContact} type="button"><FiMessageCircle aria-hidden="true" /> {t.contact}</button></div>
    </article>
  );
}
