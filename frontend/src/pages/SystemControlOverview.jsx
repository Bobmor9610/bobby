import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FiActivity, FiCalendar, FiCheckCircle, FiDatabase, FiRefreshCw, FiShield } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { systemControlService } from '../services/api';

const copy = {
  ar: {
    eyebrow: 'الحساب الخارق', title: 'مراقبة النظام العليا',
    subtitle: 'قراءة مباشرة لصحة المزامنة وجودة تواريخ الطلبات وحوادث النظام. هذه الشاشة لا تنفذ حذفًا أو تعديلًا.',
    refresh: 'تحديث الآن', forbidden: 'هذه الصفحة متاحة فقط لصاحب صلاحية النظام العليا.',
    loadFailed: 'تعذر تحميل حالة النظام.', sync: 'مزامنة زامل', dates: 'جودة تواريخ الطلبات', incidents: 'حوادث اليوم',
    totalOrders: 'إجمالي الطلبات', missingPreferred: 'بلا تاريخ مفضل', missingScheduled: 'بلا تاريخ مجدول',
    mismatch: 'اختلاف التاريخين', overdue: 'طلبات مفتوحة بتاريخ ماضٍ', lastSync: 'آخر مزامنة', interval: 'دورية المزامنة',
    processed: 'معالج', inserted: 'جديد', updated: 'محدث', failed: 'فاشل', status: 'الحالة', noIncidents: 'لا توجد حوادث مسجلة اليوم.',
  },
  en: {
    eyebrow: 'System owner', title: 'System control overview',
    subtitle: 'Live read-only health for synchronization, order dates, and system incidents. This page performs no delete or update actions.',
    refresh: 'Refresh now', forbidden: 'This page is available only to the system owner.',
    loadFailed: 'Could not load system health.', sync: 'Zamil synchronization', dates: 'Order date quality', incidents: 'Today incidents',
    totalOrders: 'Total orders', missingPreferred: 'Missing preferred date', missingScheduled: 'Missing scheduled date',
    mismatch: 'Date mismatch', overdue: 'Open orders with a past date', lastSync: 'Last sync', interval: 'Sync interval',
    processed: 'Processed', inserted: 'Inserted', updated: 'Updated', failed: 'Failed', status: 'Status', noIncidents: 'No incidents recorded today.',
  },
};

function formatDate(value, lang) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA' : 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh',
  }).format(date);
}

export default function SystemControlOverview() {
  const { user } = useAuth();
  const { lang } = useLang();
  const ui = copy[lang] || copy.ar;
  const isOwner = Array.isArray(user?.systemAuthorities) && user.systemAuthorities.includes('system_owner');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    try {
      const response = await systemControlService.getOverview();
      setData(response.data || null);
    } catch (error) {
      toast.error(error?.response?.data?.message || ui.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [isOwner, ui.loadFailed]);

  useEffect(() => { load(); }, [load]);

  const cards = useMemo(() => {
    const dates = data?.orderDates || {};
    return [
      { icon: FiDatabase, label: ui.totalOrders, value: dates.totalOrders ?? '-' },
      { icon: FiCalendar, label: ui.missingPreferred, value: dates.missingPreferredDate ?? '-' },
      { icon: FiCalendar, label: ui.missingScheduled, value: dates.missingScheduledDate ?? '-' },
      { icon: FiCheckCircle, label: ui.mismatch, value: dates.preferredScheduledMismatch ?? '-' },
      { icon: FiActivity, label: ui.overdue, value: dates.openPastDate ?? '-' },
    ];
  }, [data, ui]);

  if (!isOwner) {
    return <section className="program-control-page"><div className="program-control-hero"><div><FiShield /><h1>{ui.title}</h1><p>{ui.forbidden}</p></div></div></section>;
  }

  const sync = data?.synchronization || {};
  const health = sync.health || {};
  const lastRun = health.lastCompletedRun || health.lastRun || {};
  const lastImport = sync.lastCompletedImportJob || {};
  const counters = data?.monitoring?.countersToday || {};
  const incidentRows = Object.entries(counters).filter(([, value]) => Number(value) > 0);

  return (
    <section className="program-control-page admin-audit-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="program-control-hero">
        <div><p className="program-control-kicker">{ui.eyebrow}</p><h1>{ui.title}</h1><p>{ui.subtitle}</p></div>
        <button className="admin-audit-refresh" type="button" onClick={load} disabled={loading}><FiRefreshCw /><span>{ui.refresh}</span></button>
      </div>

      <section className="program-control-section">
        <div className="program-control-section-head"><div><p className="program-control-kicker">{ui.dates}</p><h2>{ui.dates}</h2></div></div>
        <div className="admin-settings-status-grid">{cards.map(({ icon: Icon, label, value }) => <article className={`admin-settings-status-card ${Number(value) === 0 ? 'good' : ''}`} key={label}><Icon /><span>{label}</span><strong>{value}</strong></article>)}</div>
      </section>

      <section className="program-control-section">
        <div className="program-control-section-head"><div><p className="program-control-kicker">{ui.sync}</p><h2>{ui.sync}</h2></div></div>
        <div className="admin-audit-table-wrap"><table className="admin-audit-table compact"><tbody>
          <tr><th>{ui.status}</th><td>{health.status || sync.source?.status || '-'}</td></tr>
          <tr><th>{ui.lastSync}</th><td>{formatDate(sync.source?.lastSyncAt || lastRun.finishedAt, lang)}</td></tr>
          <tr><th>{ui.interval}</th><td>{sync.source?.syncIntervalMinutes ? `${sync.source.syncIntervalMinutes} min` : '-'}</td></tr>
          <tr><th>{ui.processed}</th><td>{lastImport.processedRows ?? lastRun.validCount ?? '-'}</td></tr>
          <tr><th>{ui.inserted}</th><td>{lastImport.createdCount ?? lastRun.insertedCount ?? '-'}</td></tr>
          <tr><th>{ui.updated}</th><td>{lastImport.updatedCount ?? lastRun.updatedCount ?? '-'}</td></tr>
          <tr><th>{ui.failed}</th><td>{lastImport.failedCount ?? lastRun.failedCount ?? '-'}</td></tr>
        </tbody></table></div>
      </section>

      <section className="program-control-section">
        <div className="program-control-section-head"><div><p className="program-control-kicker">{ui.incidents}</p><h2>{ui.incidents}</h2></div></div>
        {incidentRows.length ? <div className="admin-settings-status-grid">{incidentRows.map(([name, value]) => <article className="admin-settings-status-card" key={name}><FiActivity /><span>{name}</span><strong>{value}</strong></article>)}</div> : <p className="muted">{ui.noIncidents}</p>}
      </section>
    </section>
  );
}
