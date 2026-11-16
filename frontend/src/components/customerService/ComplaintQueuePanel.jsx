import React from 'react';
import SchoolCustomerSubmissions from '../SchoolCustomerSubmissions';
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
import {
  getComplaintStageLabel,
  getComplaintWorkflowActions,
  getComplaintWorkflowState,
} from '../../utils/complaintWorkflow';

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
    workflowAction: 'إدارة مسار الشكوى',
    assignmentHint: 'إسناد الفني والزيارة الميدانية من طلب الخدمة المرتبط. إجراءات الشكوى لمتابعة المعالجة فقط.',
    workflowNote: 'ملاحظة الإجراء',
    workflowNotePlaceholder: 'اكتب سبب الإحالة أو نتيجة المراجعة قبل تنفيذ الإجراء',
    workflowNoteRequired: 'الملاحظة مطلوبة لحفظ سبب التغيير في سجل التدقيق.',
    workflowComplete: 'لا توجد إجراءات أخرى لهذه الشكوى.',
    regionalManager: 'المدير الإقليمي المسؤول',
    chooseRegionalManager: 'اختر مدير الفنيين الإقليمي',
    assignManager: 'إسناد الشكوى للمدير',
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
    workflowAction: 'Manage complaint workflow',
    assignmentHint: 'Technician assignment and field visits belong to the linked service order. Complaint actions track handling only.',
    workflowNote: 'Action note',
    workflowNotePlaceholder: 'Record the reason for routing or the review outcome before continuing',
    workflowNoteRequired: 'A note is required so the reason is preserved in the audit trail.',
    workflowComplete: 'No further workflow actions are available for this complaint.',
    regionalManager: 'Responsible regional manager',
    chooseRegionalManager: 'Choose regional technician manager',
    assignManager: 'Assign complaint to manager',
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
  canAssignManager = false,
  canManageWorkflow = false,
  complaints = [],
  lang = 'ar',
  loading = false,
  managerOptions = [],
  onAction,
  onAssignManager,
  onCreateNew,
  onOpenCustomer,
  today,
  updatingComplaintId = '',
}) {
  const t = copy[lang] || copy.en;
  const [filters, setFilters] = React.useState({ query: '', stage: 'all', urgency: 'all', due: 'all' });
  const [workflowNotes, setWorkflowNotes] = React.useState({});
  const [selectedManagers, setSelectedManagers] = React.useState({});
  const [openedSchoolComplaint, setOpenedSchoolComplaint] = React.useState(null);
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
          <p className="muted">{t.assignmentHint}</p>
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
            const canAssignThisComplaint = canAssignManager && workflow.stage === 'customer_service';
            const workflowActions = canManageWorkflow && !canAssignThisComplaint
              ? getComplaintWorkflowActions(complaint, lang)
              : [];
            const complaintKey = String(complaint.id || complaint.reference || '');
            const workflowNote = workflowNotes[complaintKey] || '';
            const selectedManagerId = selectedManagers[complaintKey] || '';
            const isUpdating = String(updatingComplaintId) === complaintKey;
            const hasWorkflowAction = canAssignThisComplaint || workflowActions.length > 0;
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
                  {complaint.projectId && complaint.projectSiteId ? <><button type="button" onClick={() => setOpenedSchoolComplaint((current) => current === complaint.id ? null : complaint.id)}>{lang === 'ar' ? 'صور وشكاوى المدرسة' : 'School photos and complaints'}</button>{openedSchoolComplaint === complaint.id ? <SchoolCustomerSubmissions projectId={complaint.projectId} siteId={complaint.projectSiteId} lang={lang} internal /> : null}</> : null}
                  <small>{t.linkedOrder}: {complaint.linkedOrderReference || '—'}</small>
                </div>
                <div className="cs-complaint-row-state">
                  <span className={`cs-urgency-badge is-${complaint.urgency}`}>{urgencyLabel(complaint.urgency, t)}</span>
                  <strong>{dueLabel(complaint, t)}</strong>
                  <small>{t.assignedTo}: {complaint.assignedManagerTechnicianName || complaint.assignedTechnicianName || t.unassigned}</small>
                </div>
                {onOpenCustomer ? (
                  <button className="btn-light" onClick={() => onOpenCustomer(complaint)} type="button">
                    <FiUser aria-hidden="true" /> {t.customer}
                  </button>
                ) : null}
                {canManageWorkflow ? (
                  <section className="cs-complaint-workflow" aria-label={`${t.workflowAction} ${complaint.reference || ''}`}>
                    <div>
                      <strong>{t.workflowAction}</strong>
                      <small>{hasWorkflowAction ? t.workflowNoteRequired : t.workflowComplete}</small>
                    </div>
                    {hasWorkflowAction ? (
                      <>
                        {canAssignThisComplaint ? (
                          <>
                            <label htmlFor={`complaint-manager-${complaintKey}`}>{t.regionalManager}</label>
                            <select
                              className="input"
                              data-complaint-manager={complaintKey}
                              disabled={isUpdating}
                              id={`complaint-manager-${complaintKey}`}
                              onChange={(event) => setSelectedManagers((current) => ({ ...current, [complaintKey]: event.target.value }))}
                              value={selectedManagerId}
                            >
                              <option value="">{t.chooseRegionalManager}</option>
                              {managerOptions.filter((manager) => manager.assignmentEligible !== false).map((manager) => (
                                <option key={manager.id} value={manager.id}>{manager.name}</option>
                              ))}
                            </select>
                          </>
                        ) : null}
                        <label htmlFor={`complaint-workflow-note-${complaintKey}`}>{t.workflowNote}</label>
                        <textarea
                          className="input textarea"
                          data-complaint-note={complaintKey}
                          disabled={isUpdating}
                          id={`complaint-workflow-note-${complaintKey}`}
                          onChange={(event) => setWorkflowNotes((current) => ({ ...current, [complaintKey]: event.target.value }))}
                          placeholder={t.workflowNotePlaceholder}
                          rows={2}
                          value={workflowNote}
                        />
                        <div className="cs-complaint-workflow-actions">
                          {canAssignThisComplaint ? (
                            <button
                              className="btn-primary"
                              data-complaint-action="assign_manager"
                              disabled={isUpdating || !selectedManagerId || !workflowNote.trim()}
                              onClick={() => onAssignManager?.(complaint, selectedManagerId, workflowNote.trim())}
                              type="button"
                            >
                              {isUpdating ? '...' : t.assignManager}
                            </button>
                          ) : null}
                          {workflowActions.map((action) => (
                            <button
                              className={action.key === 'close' ? 'btn-primary' : 'btn-secondary'}
                              data-complaint-action={action.key}
                              disabled={isUpdating || !workflowNote.trim()}
                              key={action.key}
                              onClick={() => onAction?.(complaint, action.key, workflowNote.trim())}
                              type="button"
                            >
                              {isUpdating ? '...' : action.label}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : null}
                  </section>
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
