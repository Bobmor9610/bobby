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
    live: 'قراءة مباشرة', readOnly: 'مراقبة فقط', systemSignal: 'إشارة النظام', dataIntegrity: 'سلامة بيانات الطلبات', pipeline: 'مسار المزامنة',
    healthySignal: 'مستقر', attentionSignal: 'يحتاج انتباه', lastCompleted: 'آخر تشغيل مكتمل', incidentSignal: 'إشارات الحوادث',
  },
  en: {
    eyebrow: 'System owner', title: 'System control overview',
    subtitle: 'Live read-only health for synchronization, order dates, and system incidents. This page performs no delete or update actions.',
    refresh: 'Refresh now', forbidden: 'This page is available only to the system owner.',
    loadFailed: 'Could not load system health.', sync: 'Zamil synchronization', dates: 'Order date quality', incidents: 'Today incidents',
    totalOrders: 'Total orders', missingPreferred: 'Missing preferred date', missingScheduled: 'Missing scheduled date',
    mismatch: 'Date mismatch', overdue: 'Open orders with a past date', lastSync: 'Last sync', interval: 'Sync interval',
    processed: 'Processed', inserted: 'Inserted', updated: 'Updated', failed: 'Failed', status: 'Status', noIncidents: 'No incidents recorded today.',
    live: 'Live telemetry', readOnly: 'Observe only', systemSignal: 'System signal', dataIntegrity: 'Order data integrity', pipeline: 'Synchronization pipeline',
    healthySignal: 'Stable', attentionSignal: 'Needs attention', lastCompleted: 'Last completed run', incidentSignal: 'Incident signals',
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
  const dateIssueCount = cards.slice(1).reduce((sum, card) => sum + (Number(card.value) || 0), 0);
  const failedCount = Number(lastImport.failedCount ?? lastRun.failedCount ?? 0);
  const hasAttention = dateIssueCount > 0 || failedCount > 0 || incidentRows.length > 0 || String(health.status || '').toLowerCase() === 'unhealthy';

  return (
    <section className="owner-control-shell" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="owner-control-hero">
        <div className="owner-control-heading"><p>{ui.eyebrow}</p><h1>{ui.title}</h1><span>{ui.subtitle}</span></div>
        <div className="owner-control-actions">
          <span className={`owner-control-mode ${hasAttention ? 'attention' : 'stable'}`}><FiActivity /> {hasAttention ? ui.attentionSignal : ui.healthySignal}</span>
          <span className="owner-control-readonly"><FiShield /> {ui.readOnly}</span>
          <button type="button" onClick={load} disabled={loading}><FiRefreshCw className={loading ? 'is-spinning' : ''} /><span>{ui.refresh}</span></button>
        </div>
      </header>

      <div className="owner-control-signal-grid">
        <article><span>{ui.systemSignal}</span><strong>{health.status || sync.source?.status || '-'}</strong><small>{ui.live}</small></article>
        <article><span>{ui.lastCompleted}</span><strong>{formatDate(sync.source?.lastSyncAt || lastRun.finishedAt, lang)}</strong><small>{ui.pipeline}</small></article>
        <article className={dateIssueCount ? 'attention' : ''}><span>{ui.dataIntegrity}</span><strong>{dateIssueCount}</strong><small>{ui.dates}</small></article>
        <article className={incidentRows.length ? 'attention' : ''}><span>{ui.incidentSignal}</span><strong>{incidentRows.length}</strong><small>{ui.incidents}</small></article>
      </div>

      <div className="owner-control-columns">
        <section className="owner-control-panel owner-date-panel">
          <div className="owner-control-panel-head"><div><FiDatabase /><span>{ui.dataIntegrity}</span></div><strong>{cards[0]?.value ?? '-'}</strong></div>
          <div className="owner-date-matrix">{cards.slice(1).map(({ icon: Icon, label, value }) => <article className={Number(value) === 0 ? 'stable' : 'attention'} key={label}><Icon /><span>{label}</span><strong>{value}</strong></article>)}</div>
        </section>

        <section className="owner-control-panel owner-sync-panel">
          <div className="owner-control-panel-head"><div><FiRefreshCw /><span>{ui.pipeline}</span></div><strong>{sync.source?.syncIntervalMinutes ? `${sync.source.syncIntervalMinutes} min` : '-'}</strong></div>
          <dl className="owner-sync-facts">
            <div><dt>{ui.status}</dt><dd>{health.status || sync.source?.status || '-'}</dd></div>
            <div><dt>{ui.lastSync}</dt><dd>{formatDate(sync.source?.lastSyncAt || lastRun.finishedAt, lang)}</dd></div>
            <div><dt>{ui.processed}</dt><dd>{lastImport.processedRows ?? lastRun.validCount ?? '-'}</dd></div>
            <div><dt>{ui.inserted}</dt><dd>{lastImport.createdCount ?? lastRun.insertedCount ?? '-'}</dd></div>
            <div><dt>{ui.updated}</dt><dd>{lastImport.updatedCount ?? lastRun.updatedCount ?? '-'}</dd></div>
            <div className={failedCount ? 'attention' : ''}><dt>{ui.failed}</dt><dd>{lastImport.failedCount ?? lastRun.failedCount ?? '-'}</dd></div>
          </dl>
        </section>
      </div>

      <section className="owner-control-panel owner-incident-panel">
        <div className="owner-control-panel-head"><div><FiActivity /><span>{ui.incidents}</span></div><strong>{incidentRows.length}</strong></div>
        {incidentRows.length ? <div className="owner-incident-list">{incidentRows.map(([name, value]) => <article key={name}><span>{name}</span><strong>{value}</strong></article>)}</div> : <p>{ui.noIncidents}</p>}
      </section>
    </section>
  );
}
