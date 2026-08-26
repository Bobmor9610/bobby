import React from 'react';
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiClock,
  FiFilter,
  FiMessageSquare,
  FiPlusCircle,
  FiSearch,
  FiUser,
} from 'react-icons/fi';
import {
  buildComplaintQueue,
  filterComplaintQueue,
  summarizeComplaintQueue,
} from '../../utils/complaintQueue';
import { getComplaintStageLabel, getComplaintWorkflowState } from '../../utils/complaintWorkflow';

const copy = {
  ar: {
    title: 'صندوق الشكاوى',
    hint: 'الأولوية للشكاوى المتأخرة والحرجة، ويمكن تضييق القائمة دون فقد سياق العمل.',
    newComplaint: 'تسجيل شكوى جديدة',
    total: 'إجمالي الشكاوى',
    open: 'مفتوحة',
    overdue: 'متأخرة',
    urgent: 'عاجلة وحرجة',
    closed: 'مغلقة',
    search: 'بحث في الشكاوى',
    searchPlaceholder: 'رقم الشكوى أو الطلب، العميل، الجوال، المدينة أو التفاصيل',
    stage: 'مرحلة الشكوى',
    urgency: 'درجة الاستعجال',
    due: 'موعد المتابعة',
    all: 'الكل',
    customerService: 'خدمة العملاء',
    technician: 'الفني',
    manager: 'مدير الفنيين',
    normal: 'عادي',
    urgentValue: 'عاجل',
    critical: 'حرج',
    overdueValue: 'متأخرة',
    today: 'اليوم',
    upcoming: 'قادمة',
    noDueDate: 'بلا موعد',
    reset: 'مسح الفلاتر',
    resultCount: 'نتيجة',
    noMatches: 'لا توجد شكاوى مطابقة لهذه الفلاتر',
    customer: 'العميل',
    linkedOrder: 'الطلب المرتبط',
    assignedTo: 'المسؤول الحالي',
    followUp: 'المتابعة',
    unassigned: 'غير معين',
  },
  en: {
    title: 'Complaint queue',
    hint: 'Overdue and critical complaints appear first; filters narrow the queue without losing context.',
    newComplaint: 'Register new complaint',
    total: 'Total complaints',
    open: 'Open',
    overdue: 'Overdue',
    urgent: 'Urgent and critical',
    closed: 'Closed',
    search: 'Search complaints',
    searchPlaceholder: 'Complaint or order reference, customer, phone, city or details',
    stage: 'Complaint stage',
    urgency: 'Urgency',
    due: 'Follow-up due',
    all: 'All',
    customerService: 'Customer service',
    technician: 'Technician',
    manager: 'Technician manager',
    normal: 'Normal',
    urgentValue: 'Urgent',
    critical: 'Critical',
    overdueValue: 'Overdue',
    today: 'Today',
    upcoming: 'Upcoming',
    noDueDate: 'No due date',
    reset: 'Clear filters',
    resultCount: 'results',
    noMatches: 'No complaints match these filters',
    customer: 'Customer',
    linkedOrder: 'Linked order',
    assignedTo: 'Current owner',
    followUp: 'Follow-up',
    unassigned: 'Unassigned',
  },
};

const urgencyLabel = (value, t) => ({
  critical: t.critical,
  urgent: t.urgentValue,
  normal: t.normal,
}[value] || value || t.normal);

const dueLabel = (complaint, t) => {
  if (complaint.dueState === 'overdue') return `${t.overdueValue} · ${complaint.followUpDate}`;
  if (complaint.dueState === 'today') return `${t.today} · ${complaint.followUpDate}`;
  if (complaint.dueState === 'upcoming') return complaint.followUpDate;
  if (complaint.dueState === 'closed') return t.closed;
  return t.noDueDate;
};

export default function ComplaintQueuePanel({
  canCreate = false,
  complaints = [],
  lang = 'ar',
  loading = false,
  onCreateNew,
  onOpenCustomer,
  today,
}) {
  const t = copy[lang] || copy.en;
  const [filters, setFilters] = React.useState({ query: '', stage: 'all', urgency: 'all', due: 'all' });
  const queue = React.useMemo(() => buildComplaintQueue(complaints, { today }), [complaints, today]);
  const summary = React.useMemo(() => summarizeComplaintQueue(queue), [queue]);
  const visibleComplaints = React.useMemo(() => filterComplaintQueue(queue, filters), [filters, queue]);
  const updateFilter = (key, value) => setFilters((current) => ({ ...current, [key]: value }));

  const metrics = [
    { id: 'total', label: t.total, value: summary.total, icon: FiMessageSquare },
    { id: 'open', label: t.open, value: summary.open, icon: FiClock },
    { id: 'overdue', label: t.overdue, value: summary.overdue, icon: FiAlertTriangle },
    { id: 'urgent', label: t.urgent, value: summary.urgent, icon: FiAlertTriangle },
    { id: 'closed', label: t.closed, value: summary.closed, icon: FiCheckCircle },
  ];

  return (
    <section className="cs-complaint-queue" aria-labelledby="complaint-queue-title">
      <header className="cs-complaint-queue-header">
        <div>
          <p className="eyebrow">{lang === 'ar' ? 'إدارة الحالات' : 'Case management'}</p>
          <h1 id="complaint-queue-title">{t.title}</h1>
          <p className="muted">{t.hint}</p>
        </div>
        {canCreate ? (
          <button className="btn-primary" data-action="new-complaint" onClick={onCreateNew} type="button">
            <FiPlusCircle aria-hidden="true" />
            {t.newComplaint}
          </button>
        ) : null}
      </header>

      <div className="cs-complaint-metrics" aria-label={lang === 'ar' ? 'ملخص الشكاوى' : 'Complaint summary'}>
        {metrics.map(({ id, label, value, icon: Icon }) => (
          <article className={`cs-complaint-metric is-${id}`} data-metric={id} key={id}>
            <Icon aria-hidden="true" />
            <span>{label}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </div>

      <section className="cs-complaint-filter-panel" aria-label={lang === 'ar' ? 'فلاتر الشكاوى' : 'Complaint filters'}>
        <div className="cs-complaint-search">
          <label htmlFor="complaint-queue-search">{t.search}</label>
          <div>
            <FiSearch aria-hidden="true" />
            <input
              className="input"
              id="complaint-queue-search"
              onChange={(event) => updateFilter('query', event.target.value)}
              placeholder={t.searchPlaceholder}
              value={filters.query}
            />
          </div>
        </div>
        <div>
          <label htmlFor="complaint-queue-stage">{t.stage}</label>
          <select className="input" id="complaint-queue-stage" onChange={(event) => updateFilter('stage', event.target.value)} value={filters.stage}>
            <option value="all">{t.all}</option>
            <option value="customer_service">{t.customerService}</option>
            <option value="technician">{t.technician}</option>
            <option value="technician_manager">{t.manager}</option>
            <option value="closed">{t.closed}</option>
          </select>
        </div>
        <div>
          <label htmlFor="complaint-queue-urgency">{t.urgency}</label>
          <select className="input" id="complaint-queue-urgency" onChange={(event) => updateFilter('urgency', event.target.value)} value={filters.urgency}>
            <option value="all">{t.all}</option>
            <option value="critical">{t.critical}</option>
            <option value="urgent">{t.urgentValue}</option>
            <option value="normal">{t.normal}</option>
          </select>
        </div>
        <div>
          <label htmlFor="complaint-queue-due">{t.due}</label>
          <select className="input" id="complaint-queue-due" onChange={(event) => updateFilter('due', event.target.value)} value={filters.due}>
            <option value="all">{t.all}</option>
            <option value="overdue">{t.overdueValue}</option>
            <option value="today">{t.today}</option>
            <option value="upcoming">{t.upcoming}</option>
            <option value="none">{t.noDueDate}</option>
          </select>
        </div>
        <button className="btn-light cs-complaint-filter-reset" onClick={() => setFilters({ query: '', stage: 'all', urgency: 'all', due: 'all' })} type="button">
          <FiFilter aria-hidden="true" /> {t.reset}
        </button>
      </section>

      <div className="cs-complaint-results-heading">
        <strong>{visibleComplaints.length} {t.resultCount}</strong>
        {loading ? <span className="muted">...</span> : null}
      </div>

      {visibleComplaints.length ? (
        <div className="cs-complaint-list">
          {visibleComplaints.map((complaint) => {
            const workflow = getComplaintWorkflowState(complaint);
            return (
              <article className={`cs-complaint-row is-${complaint.dueState}`} data-complaint-row key={complaint.id || complaint.reference}>
                <div className="cs-complaint-row-reference">
                  <span>{complaint.reference || '—'}</span>
                  <strong>{complaint.category || '—'}</strong>
                </div>
                <div className="cs-complaint-row-customer">
                  <span>{t.customer}</span>
                  <strong>{complaint.customerName || '—'}</strong>
                  <small>{[complaint.phone, complaint.city].filter(Boolean).join(' · ') || '—'}</small>
                </div>
                <div className="cs-complaint-row-detail">
                  <span>{getComplaintStageLabel(workflow, lang)}</span>
                  <p>{complaint.details || '—'}</p>
                  <small>{t.linkedOrder}: {complaint.linkedOrderReference || '—'}</small>
                </div>
                <div className="cs-complaint-row-state">
                  <span className={`cs-urgency-badge is-${complaint.urgency}`}>{urgencyLabel(complaint.urgency, t)}</span>
                  <strong>{dueLabel(complaint, t)}</strong>
                  <small>{t.assignedTo}: {complaint.assignedTechnicianName || t.unassigned}</small>
                </div>
                {onOpenCustomer ? (
                  <button className="btn-light" onClick={() => onOpenCustomer(complaint)} type="button">
                    <FiUser aria-hidden="true" /> {t.customer}
                  </button>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="cs-empty-action">
          <FiMessageSquare aria-hidden="true" />
          <p>{t.noMatches}</p>
        </div>
      )}
    </section>
  );
}

