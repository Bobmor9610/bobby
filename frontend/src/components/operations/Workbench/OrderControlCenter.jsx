import { getManualAssignmentReasonOptions, getManualAssignmentReasonPlaceholder } from '../../../constants/manualAssignmentReasons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiEdit3,
  FiFileText,
  FiLock,
  FiRefreshCw,
  FiRepeat,
  FiShield,
  FiUserCheck,
  FiX,
} from 'react-icons/fi';

const ACTIONS = {
  'order.archive': { group: 'correction', icon: FiLock, tone: 'warning' },
  'order.restore': { group: 'correction', icon: FiRefreshCw, tone: 'standard' },
  'order.edit_core': { group: 'operations', icon: FiEdit3, tone: 'standard' },
  'order.assign': { group: 'operations', icon: FiUserCheck, tone: 'standard' },
  'order.change_status': { group: 'operations', icon: FiRepeat, tone: 'standard' },
  'order.cancel': { group: 'operations', icon: FiX, tone: 'danger' },
  'order.approve_proof': { group: 'verification', icon: FiCheckCircle, tone: 'standard' },
  'order.override_closure': { group: 'verification', icon: FiLock, tone: 'warning' },
  'order.correct_references': { group: 'correction', icon: FiFileText, tone: 'standard' },
};

const copy = {
  ar: {
    'order.archive': 'أرشفة الطلب', 'order.restore': 'استعادة الطلب',
    archiveImpact: 'إخفاء تشغيلي للطلب مع إبقاء حالته وموعده وجميع بياناته وروابطه. يمكن للمالك استعادته لاحقًا.',
    restoreImpact: 'إعادة إظهار الطلب دون إعادة فتحه أو تغيير موعده أو حالته.',
    title: 'مركز تحكم الطلب', subtitle: 'صلاحيات الإدارة العليا', version: 'الإصدار',
    operations: 'عمليات تشغيلية', verification: 'التحقق والاعتماد', correction: 'تصحيح ومراجعة',
    'order.edit_core': 'تعديل البيانات الأساسية', 'order.assign': 'إسناد الطلب',
    'order.change_status': 'تغيير الحالة', 'order.cancel': 'إلغاء الطلب',
    'order.approve_proof': 'اعتماد الإثبات', 'order.override_closure': 'تجاوز إغلاق المزود',
    'order.correct_references': 'تصحيح المراجع',
    reason: 'سبب الإجراء', reasonHint: 'اكتب سببًا واضحًا وموثقًا للإجراء (الحد الأدنى 10 أحرف)',
    confirmReference: 'اكتب رقم الطلب للتأكيد', reference: 'مرجع الطلب',
    confirmationHint: 'يجب أن يطابق المرجع الظاهر حرفيًا.', cancel: 'إلغاء', confirming: 'جارٍ التنفيذ...',
    confirm: 'تأكيد الإجراء', dangerConfirm: 'تأكيد الإلغاء',
    dangerImpact: 'سيؤدي هذا الإجراء إلى إيقاف دورة الطلب. لا يمكن تنفيذه دون سبب موثق وتأكيد مرجع الطلب.',
    warningImpact: 'هذا تجاوز استثنائي لمسار المزود، وسيُحفظ السبب والسجل قبل وبعد التغيير.',
    standardImpact: 'سيُسجل هذا الإجراء باسم الحساب الخارق مع حالة الطلب قبل التغيير وبعده.',
    conflict: 'تم تعديل الطلب في جلسة أخرى', conflictDetail: 'حدّث الطلب لمراجعة أحدث نسخة قبل تنفيذ أي إجراء جديد.',
    refresh: 'تحديث الطلب', refreshing: 'جارٍ التحديث...', failed: 'تعذر تنفيذ الإجراء. حاول مرة أخرى بعد مراجعة البيانات.',
    customerName: 'اسم العميل', phone: 'رقم الجوال', city: 'المدينة', district: 'الحي', mapLink: 'رابط الخريطة',
    acType: 'نوع المكيف', acCount: 'عدد الأجهزة', priority: 'الأولوية', normal: 'عادية', urgent: 'عاجلة',
    technician: 'مدير الفنيين الإقليمي', unassigned: 'بدون تعيين', loadingTeams: 'جارٍ تحميل الفرق...',
    status: 'الحالة الجديدة', pending: 'طلب جديد', scheduled: 'مجدول', inTransit: 'في الطريق',
    requestNumber: 'رقم الطلب', soId: 'SO ID', woId: 'WO ID', noActions: 'لا توجد إجراءات إدارية متاحة لهذا الطلب.',
  },
  en: {
    'order.archive': 'Archive order', 'order.restore': 'Restore order',
    archiveImpact: 'Hide this order operationally while preserving its status, appointment, data and relationships. The owner can restore it later.',
    restoreImpact: 'Show the order again without reopening it or changing its appointment or status.',
    title: 'Order control center', subtitle: 'System-owner authority', version: 'Version',
    operations: 'Operational actions', verification: 'Verification and approval', correction: 'Correction and review',
    'order.edit_core': 'Edit core details', 'order.assign': 'Assign order', 'order.change_status': 'Change status',
    'order.cancel': 'Cancel order', 'order.approve_proof': 'Approve proof',
    'order.override_closure': 'Override provider closure', 'order.correct_references': 'Correct references',
    reason: 'Action reason', reasonHint: 'Provide a clear, documented reason (minimum 10 characters)',
    confirmReference: 'Type the order reference to confirm', reference: 'Order reference',
    confirmationHint: 'This must exactly match the displayed reference.', cancel: 'Cancel', confirming: 'Applying...',
    confirm: 'Confirm action', dangerConfirm: 'Confirm cancellation',
    dangerImpact: 'This stops the order workflow. A documented reason and exact reference are required.',
    warningImpact: 'This is an exceptional provider override. Before and after state will be audited.',
    standardImpact: 'This action will be attributed to the system owner with before and after state.',
    conflict: 'The order changed in another session', conflictDetail: 'Refresh the order and review the latest version before continuing.',
    refresh: 'Refresh order', refreshing: 'Refreshing...', failed: 'Unable to apply the action. Review the data and try again.',
    customerName: 'Customer name', phone: 'Mobile', city: 'City', district: 'District', mapLink: 'Map link',
    acType: 'AC type', acCount: 'Device count', priority: 'Priority', normal: 'Normal', urgent: 'Urgent',
    technician: 'Regional technician manager', unassigned: 'Unassigned', loadingTeams: 'Loading teams...',
    status: 'New status', pending: 'New request', scheduled: 'Scheduled', inTransit: 'In transit',
    requestNumber: 'Request number', soId: 'SO ID', woId: 'WO ID', noActions: 'No owner actions are available for this order.',
  },
};

const getReference = (order = {}) => String(
  order.orderControl?.confirmationReference || order.requestNumber || order.soId || order.externalOrderId || order.numericId || order.id || ''
).trim();

const initialPayload = (action, order) => {
  if (action === 'order.edit_core') return {
    customerName: order.customerName || '', phone: order.phone || '', city: order.city || '', district: order.district || '',
    mapLink: order.mapLink || '', acType: order.acType || '', acCount: Number(order.acCount || 1), priority: order.priority || 'normal',
  };
  if (action === 'order.assign') return { technicianId: order.technicianId || null };
  if (action === 'order.change_status') return { status: ['pending', 'scheduled', 'in_transit'].includes(order.status) ? order.status : 'pending' };
  if (action === 'order.correct_references') return {
    requestNumber: order.requestNumber || '', soId: order.soId || order.externalOrderId || '', woId: order.woId || order.externalWorkOrderId || '',
  };
  return {};
};

const CHANGE_REQUIRED_ACTIONS = new Set([
  'order.edit_core', 'order.assign', 'order.change_status', 'order.correct_references',
]);

const changedPayload = (action, payload, baseline) => {
  if (!CHANGE_REQUIRED_ACTIONS.has(action)) return payload;
  return Object.fromEntries(
    Object.entries(payload).filter(([key, value]) => !Object.is(value, baseline[key]))
  );
};

function PayloadFields({ action, disabled, lang, onChange, payload, teams, teamsLoading }) {
  const t = copy[lang] || copy.en;
  const field = (name, label, type = 'text') => (
    <label className="owner-control-field" key={name}>
      <span>{label}</span>
      <input className="input" disabled={disabled} name={name} onChange={(event) => onChange(name, type === 'number' ? Number(event.target.value) : event.target.value)} type={type} value={payload[name] ?? ''} />
    </label>
  );
  if (action === 'order.edit_core') return (
    <div className="owner-control-payload-grid">
      {field('customerName', t.customerName)}{field('phone', t.phone)}{field('city', t.city)}{field('district', t.district)}
      {field('mapLink', t.mapLink)}{field('acType', t.acType)}{field('acCount', t.acCount, 'number')}
      <label className="owner-control-field"><span>{t.priority}</span><select className="input" disabled={disabled} onChange={(event) => onChange('priority', event.target.value)} value={payload.priority || 'normal'}><option value="normal">{t.normal}</option><option value="urgent">{t.urgent}</option></select></label>
    </div>
  );
  if (action === 'order.assign') return (
    <label className="owner-control-field"><span>{t.technician}</span><select className="input" disabled={disabled || teamsLoading} onChange={(event) => onChange('technicianId', event.target.value ? Number(event.target.value) : null)} value={payload.technicianId ?? ''}><option value="">{teamsLoading ? t.loadingTeams : t.unassigned}</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
  );
  if (action === 'order.change_status') return (
    <label className="owner-control-field"><span>{t.status}</span><select className="input" disabled={disabled} onChange={(event) => onChange('status', event.target.value)} value={payload.status}><option value="pending">{t.pending}</option><option value="scheduled">{t.scheduled}</option><option value="in_transit">{t.inTransit}</option></select></label>
  );
  if (action === 'order.correct_references') return <div className="owner-control-payload-grid">{field('requestNumber', t.requestNumber)}{field('soId', t.soId)}{field('woId', t.woId)}</div>;
  return null;
}

export default function OrderControlCenter({
  capabilities = [],
  executeCommand,
  lang = 'ar',
  loadReferenceData = async () => ({ technicians: [] }),
  onOrderRefreshed,
  order,
  refreshOrder,
}) {
  const t = copy[lang] || copy.en;
  const [liveOrder, setLiveOrder] = useState(order);
  const [liveCapabilities, setLiveCapabilities] = useState(capabilities);
  const [action, setAction] = useState('');
  const [payload, setPayload] = useState({});
  const [baselinePayload, setBaselinePayload] = useState({});
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [teams, setTeams] = useState([]);
  const [teamsLoading, setTeamsLoading] = useState(false);
  const dialogRef = useRef(null);

  useEffect(() => {
    setLiveOrder(order);
    setLiveCapabilities(Array.isArray(capabilities) ? capabilities : []);
  }, [capabilities, order]);

  useEffect(() => {
    if (!action) return undefined;
    const timeoutId = window.setTimeout(() => dialogRef.current?.querySelector('[name="reason"], input, select, textarea, button')?.focus(), 0);
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !submitting) setAction('');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [action, submitting]);

  const availableActions = useMemo(() => [...new Set(liveCapabilities)].filter((name) => ACTIONS[name]), [liveCapabilities]);
  const reference = getReference(liveOrder);
  const selected = ACTIONS[action];
  const commandPayload = useMemo(
    () => changedPayload(action, payload, baselinePayload),
    [action, baselinePayload, payload]
  );
  const hasValidPayload = !CHANGE_REQUIRED_ACTIONS.has(action)
    || (Object.keys(commandPayload).length > 0
      && (action !== 'order.correct_references'
        || Object.values(commandPayload).some((value) => String(value || '').trim()))
      && (action !== 'order.edit_core'
        || !('acCount' in commandPayload)
        || Number(commandPayload.acCount) > 0));
  const canSubmit = reason.trim().length >= 10
    && confirmation.trim() === reference
    && !submitting
    && Boolean(action)
    && hasValidPayload;

  const closeDialog = () => {
    if (submitting) return;
    setAction(''); setReason(''); setConfirmation(''); setError(''); setPayload({}); setBaselinePayload({});
  };

  const openAction = async (nextAction) => {
    if (conflict) return;
    const nextPayload = initialPayload(nextAction, liveOrder);
    setAction(nextAction); setPayload(nextPayload); setBaselinePayload(nextPayload); setReason(''); setConfirmation(''); setError('');
    if (nextAction === 'order.assign' && !teams.length) {
      setTeamsLoading(true);
      try {
        const data = await loadReferenceData();
        setTeams((Array.isArray(data?.technicians) ? data.technicians : []).filter((item) => item.assignmentEligible === true));
      } catch (loadError) {
        setError(loadError?.response?.data?.message || loadError?.message || t.failed);
      } finally {
        setTeamsLoading(false);
      }
    }
  };

  const applyFreshOrder = (fresh) => {
    if (!fresh) return;
    setLiveOrder(fresh);
    setLiveCapabilities(Array.isArray(fresh.orderControl?.capabilities) ? fresh.orderControl.capabilities : []);
    onOrderRefreshed?.(fresh);
  };

  const refresh = async () => {
    try {
      setRefreshing(true); setError('');
      const fresh = await refreshOrder(liveOrder.id);
      applyFreshOrder(fresh); setConflict(false); closeDialog();
    } catch (refreshError) {
      setError(refreshError?.response?.data?.message || refreshError?.message || t.failed);
    } finally {
      setRefreshing(false);
    }
  };

  const submit = async () => {
    if (!canSubmit) return;
    try {
      setSubmitting(true); setError('');
      await executeCommand(liveOrder.id, {
        action,
        reason: reason.trim(),
        confirmationReference: confirmation.trim(),
        expectedVersion: Number(liveOrder.controlVersion || 0),
        payload: commandPayload,
      });
      const fresh = await refreshOrder(liveOrder.id);
      applyFreshOrder(fresh);
      setAction(''); setReason(''); setConfirmation(''); setPayload({}); setBaselinePayload({});
    } catch (commandError) {
      if (commandError?.response?.data?.code === 'ORDER_CONTROL_VERSION_CONFLICT') {
        setConflict(true); setAction('');
      } else {
        setError(commandError?.response?.data?.message || commandError?.message || t.failed);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!availableActions.length && !conflict) return null;

  return (
    <section className="owner-order-control" aria-labelledby="owner-order-control-title">
      <header className="owner-order-control-head">
        <div className="owner-order-control-mark"><FiShield aria-hidden="true" /></div>
        <div><h3 id="owner-order-control-title">{t.title}</h3><p>{t.subtitle}</p></div>
        <span className="owner-order-control-version">{t.version} {Number(liveOrder?.controlVersion || 0)}</span>
      </header>

      {conflict ? <div className="owner-order-control-conflict" role="alert"><FiAlertTriangle aria-hidden="true" /><div><strong>{t.conflict}</strong><span>{t.conflictDetail}</span></div><button className="btn-light" disabled={refreshing} onClick={refresh} type="button"><FiRefreshCw aria-hidden="true" /> {refreshing ? t.refreshing : t.refresh}</button></div> : null}

      {['operations', 'verification', 'correction'].map((group) => {
        const actions = availableActions.filter((name) => ACTIONS[name].group === group);
        if (!actions.length) return null;
        return <div className="owner-order-control-group" key={group}><h4>{t[group]}</h4><div className="owner-order-control-actions">{actions.map((name) => {
          const config = ACTIONS[name]; const Icon = config.icon;
          return <button className={`owner-order-control-action ${config.tone}`} disabled={conflict} key={name} onClick={() => openAction(name)} type="button"><Icon aria-hidden="true" /><span>{t[name]}</span><span aria-hidden="true">‹</span></button>;
        })}</div></div>;
      })}

      {action ? <div className="owner-control-dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && closeDialog()} role="presentation"><section aria-labelledby="owner-control-dialog-title" aria-modal="true" className={`owner-control-dialog ${selected?.tone || 'standard'}`} ref={dialogRef} role="dialog"><header><div><h2 id="owner-control-dialog-title">{t[action]}</h2><p>{action === 'order.archive' ? t.archiveImpact : action === 'order.restore' ? t.restoreImpact : selected?.tone === 'danger' ? t.dangerImpact : selected?.tone === 'warning' ? t.warningImpact : t.standardImpact}</p></div><button aria-label={t.cancel} className="owner-control-dialog-close" disabled={submitting} onClick={closeDialog} type="button"><FiX /></button></header><div className="owner-control-reference"><span>{t.reference}</span><strong>{reference}</strong></div><PayloadFields action={action} disabled={submitting} lang={lang} onChange={(name, value) => setPayload((current) => ({ ...current, [name]: value }))} payload={payload} teams={teams} teamsLoading={teamsLoading} /><label className="owner-control-field"><span>{t.reason} <b>*</b></span>{action === 'order.assign' ? <select className="input" disabled={submitting} name="reason" value={reason} onChange={(event) => setReason(event.target.value)}><option value="">{getManualAssignmentReasonPlaceholder(lang)}</option>{getManualAssignmentReasonOptions(lang).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <><textarea className="input textarea" disabled={submitting} name="reason" onChange={(event) => setReason(event.target.value)} placeholder={t.reasonHint} rows="4" value={reason} /><small>{reason.trim().length} / 10</small></>}</label><label className="owner-control-field"><span>{t.confirmReference} <b>*</b></span><input autoComplete="off" className="input" disabled={submitting} name="confirmationReference" onChange={(event) => setConfirmation(event.target.value)} placeholder={t.confirmationHint} value={confirmation} /></label>{error ? <p className="owner-control-dialog-error" role="alert">{error}</p> : null}<footer><span>{t.version} {Number(liveOrder?.controlVersion || 0)}</span><div><button className="btn-light" disabled={submitting} onClick={closeDialog} type="button">{t.cancel}</button><button className={selected?.tone === 'danger' ? 'btn-danger' : 'btn-primary'} data-order-control-confirm disabled={!canSubmit} onClick={submit} type="button">{submitting ? t.confirming : selected?.tone === 'danger' ? t.dangerConfirm : t.confirm}</button></div></footer></section></div> : null}
    </section>
  );
}
