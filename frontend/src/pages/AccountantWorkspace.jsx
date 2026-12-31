import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiCheckCircle, FiClock, FiFileText, FiRotateCcw, FiXCircle } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import repository from '../repositories/additionalWorksRepository';
import { awMessage, awMoney, awStatus } from '../utils/additionalWorks';
import AdditionalWorkReview from '../components/additionalWorks/AdditionalWorkReview';
import AdditionalWorkCatalog from '../components/additionalWorks/AdditionalWorkCatalog';
import AccountantDashboard from '../components/awFinance/AccountantDashboard';
import '../components/additionalWorks/AdditionalWorks.css';

export const ADDITIONAL_WORK_QUEUE_TABS = Object.freeze([
  { key: 'submitted', icon: FiClock },
  { key: 'returned_for_correction', icon: FiRotateCcw },
  { key: 'approved', icon: FiCheckCircle },
  { key: 'rejected', icon: FiXCircle },
  { key: 'voided', icon: FiXCircle },
]);

function AccountingQueue({ lang, role, readOnly }) {
  const ar = lang === 'ar';
  const [section, setSection] = useState('queue');
  const [status, setStatus] = useState('submitted');
  const [draftFilters, setDraftFilters] = useState({ from: '', to: '', technicianId: '', city: '' });
  const [filters, setFilters] = useState({});
  const [items, setItems] = useState([]); const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(false); const [exporting, setExporting] = useState(false);
  const [error, setError] = useState(''); const [selectedId, setSelectedId] = useState(null);
  const generation = useRef(0);
  const query = { ...filters, status, limit: 50 };
  const fetchPage = useCallback(async nextCursor => {
    const current = ++generation.current; setLoading(true); setError('');
    try {
      const data = await repository.listAccounting({ ...filters, status, limit: 50, ...(nextCursor ? { cursorSubmittedAt: nextCursor.submittedAt, cursorId: nextCursor.id } : {}) });
      if (current !== generation.current) return;
      setItems(previous => nextCursor ? [...previous, ...(data.items || []).filter(item => !previous.some(old => String(old.id) === String(item.id)))] : (data.items || []));
      setCursor(data.nextCursor || null);
    } catch (loadError) { if (current === generation.current) { setError(awMessage(loadError, lang)); if (!nextCursor) { setItems([]); setCursor(null); } } }
    finally { if (current === generation.current) setLoading(false); }
  }, [filters, lang, status]);
  useEffect(() => {
    if (section === 'queue') { setItems([]); setCursor(null); fetchPage(); }
    return () => { generation.current += 1; };
  }, [fetchPage, section]);
  const applyFilters = event => {
    event.preventDefault();
    if (draftFilters.from && draftFilters.to && draftFilters.from > draftFilters.to) { setError(ar ? 'تاريخ البداية بعد تاريخ النهاية.' : 'The start date must not follow the end date.'); return; }
    if (draftFilters.technicianId && !/^[1-9]\d*$/.test(draftFilters.technicianId.trim())) { setError(ar ? 'معرف الفني غير صالح.' : 'Invalid technician ID.'); return; }
    setFilters(Object.fromEntries(Object.entries(draftFilters).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value)));
  };
  const exportQueue = async () => { if (exporting) return; setExporting(true); setError(''); try { await repository.exportAccounting(query); } catch (exportError) { setError(awMessage(exportError, lang)); } finally { setExporting(false); } };
  const totalCents = items.reduce((sum, item) => sum + Math.round(Number(item.approvedTotal ?? item.proposedTotal ?? 0) * 100), 0);
  return <>
    <div className="aw-actions" role="tablist" aria-label={ar ? 'أقسام المحاسبة' : 'Accounting sections'}><button className="btn-light" type="button" role="tab" aria-selected={section === 'queue'} onClick={() => setSection('queue')}>{ar ? 'طلبات الأعمال الإضافية' : 'Additional works requests'}</button>{!readOnly && ['accountant', 'admin'].includes(role) ? <button className="btn-light" type="button" role="tab" aria-selected={section === 'catalog'} onClick={() => setSection('catalog')}>{ar ? 'قائمة الأسعار' : 'Price catalog'}</button> : null}</div>
    {section === 'catalog' && !readOnly ? <AdditionalWorkCatalog lang={lang} /> : <article className="panel aw-queue">
      <div className="aw-heading"><h2>{ar ? 'الأعمال الإضافية' : 'Additional works'}</h2><div className="aw-actions"><button type="button" className="btn-light" disabled={loading} onClick={() => fetchPage()}>{ar ? 'تحديث' : 'Refresh'}</button><button type="button" className="btn-light" disabled={exporting} onClick={exportQueue}>{exporting ? (ar ? 'جارٍ التصدير...' : 'Exporting...') : (ar ? 'تصدير Excel' : 'Export Excel')}</button></div></div>
      <div className="segmented-control aw-status-tabs" aria-label={ar ? 'حالات الطلبات' : 'Request states'} role="tablist">{ADDITIONAL_WORK_QUEUE_TABS.map(({ key, icon: Icon }) => <button key={key} type="button" role="tab" className={status === key ? 'active' : ''} aria-selected={status === key} onClick={() => setStatus(key)}><Icon aria-hidden="true" /> {awStatus(key, lang)}</button>)}</div>
      <form className="aw-form-grid aw-filters" data-aw-filters onSubmit={applyFilters}>
        <label>{ar ? 'من تاريخ' : 'From'}<input className="input" name="from" type="date" value={draftFilters.from} onChange={event => setDraftFilters(current => ({ ...current, from: event.target.value }))} /></label>
        <label>{ar ? 'إلى تاريخ' : 'To'}<input className="input" name="to" type="date" value={draftFilters.to} onChange={event => setDraftFilters(current => ({ ...current, to: event.target.value }))} /></label>
        <label>{ar ? 'معرف الفني / الفريق' : 'Technician / team ID'}<input className="input" name="technicianId" inputMode="numeric" value={draftFilters.technicianId} onChange={event => setDraftFilters(current => ({ ...current, technicianId: event.target.value }))} /></label>
        <label>{ar ? 'المدينة' : 'City'}<input className="input" name="city" maxLength={120} value={draftFilters.city} onChange={event => setDraftFilters(current => ({ ...current, city: event.target.value }))} /></label>
        <button className="btn-primary" type="submit" disabled={loading}>{ar ? 'تطبيق الفلاتر' : 'Apply filters'}</button>
      </form>
      {error ? <p role="alert" className="form-error">{error}</p> : null}
      <p className="muted">{ar ? 'الطلبات المحمّلة فقط' : 'Loaded requests only'}: {items.length} · {ar ? 'مجموع المعتمد أو المقترح لغير المعتمد' : 'Approved totals, proposed for unapproved requests'}: {awMoney(totalCents / 100, lang)}</p>
      {loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : null}
      {!loading && !items.length && !error ? <p>{ar ? 'لا توجد طلبات مطابقة.' : 'No matching requests.'}</p> : null}
      <div className="aw-request-list">{items.map(item => <article className="aw-list-row" key={item.id}><div><strong>{item.requestNumber}</strong><p>{item.orderReference} · {item.customerName} · {item.city}</p><p>{item.technicianName} · {awStatus(item.status, lang)} · {awMoney(item.approvedTotal ?? item.proposedTotal, lang)}</p><small>{item.hasCustom ? (ar ? 'يتضمن بندًا غير مدرج' : 'Contains a custom item') : item.hasOverride ? (ar ? 'يتضمن سعرًا مقترحًا مختلفًا' : 'Contains a price override') : ''}</small></div><button className="btn-primary" type="button" onClick={() => setSelectedId(item.id)}>{ar ? 'مراجعة الطلب' : 'Review request'}</button></article>)}</div>
      {cursor ? <button className="btn-light" type="button" disabled={loading} onClick={() => fetchPage(cursor)}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
    </article>}
    {selectedId ? <AdditionalWorkReview requestId={selectedId} role={role} readOnly={readOnly} lang={lang} onClose={() => setSelectedId(null)} onChanged={() => fetchPage()} /> : null}
  </>;
}

// readOnly: the admin's /admin/accounting* view (R8). It hides the price catalog editor and the November decision and void controls;
// the queue, the request and the downloads stay readable. The accountant's /accountant screens pass nothing and are unchanged.
export default function AccountantWorkspace({ view = 'overview', readOnly = false }) {
  const { lang } = useLang(); const { user } = useAuth(); const role = user?.role || 'accountant'; const ar = lang === 'ar';
  const basePath = role === 'admin' ? '/admin/accounting' : '/accountant';
  return <section className="page-shell accountant-workspace" dir={ar ? 'rtl' : 'ltr'}>
    <header className="panel"><h1>{ar ? 'المحاسبة' : 'Accounting'}</h1><p className="muted">{view === 'additional-works' || readOnly || role !== 'accountant'
      ? (ar ? 'مراجعة طلبات الأعمال الإضافية واعتماد السعر النهائي.' : 'Review additional works and approve final prices.')
      : (ar ? 'لوحة التحكم' : 'Dashboard')}</p></header>
    {view === 'additional-works' ? <AccountingQueue lang={lang} role={role} readOnly={readOnly} />
      // The accountant's home page is the dashboard; the admin's read-only /admin/accounting keeps the plain card.
      : !readOnly && role === 'accountant' ? <AccountantDashboard lang={lang} basePath={basePath} />
      : <article className="panel"><h2><FiFileText aria-hidden="true" /> {ar ? 'الأعمال الإضافية' : 'Additional works'}</h2><p>{ar ? 'راجع البنود والأسعار والصور ثم اعتمد الطلب أو أعده للتصحيح. لا يمكنك اعتماد عمل اقترحته بنفسك.' : 'Review items, prices and photos before approval or returning for correction. You cannot approve a proposal you authored.'}</p><Link className="btn-primary" to={`${basePath}/additional-works`}>{ar ? 'فتح طابور الأعمال الإضافية' : 'Open additional works queue'}</Link></article>}
  </section>;
}
