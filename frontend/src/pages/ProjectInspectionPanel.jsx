import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiFileText, FiRefreshCw, FiShield } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';
import EvidenceUploadPreview from '../components/EvidenceUploadPreview';
import EvidenceCategoryPicker from '../components/EvidenceCategoryPicker';
import {
  ACTION_LABELS,
  PROJECT_STAGES,
  STAGE_LABELS,
  actionQuantities,
  equipmentLines,
  executionAssignee,
  executionTeamId,
  localizedLabel,
  newIdempotencyKey,
} from '../utils/projectExecution';

const ROLE_ACTIONS = {
  technician: new Set(['require_correction', 'approve_inspection']),
  operations_manager: new Set(['close_site']),
  admin: new Set(['close_site', 'admin_override']),
};

const copy = {
  en: {
    title: 'Inspection and closure queue', hint: 'Only actions returned by the server are shown. Every decision is versioned and audited.', loading: 'Loading inspection queue...', empty: 'No schools currently require an inspection or closure decision.', retry: 'Retry', reason: 'Decision reason', internalNote: 'Internal note', publicNote: 'Customer-visible note', evidence: 'Evidence (image or PDF)', visibility: 'Visible to project customer', submit: 'Submit action', cancel: 'Cancel', targetStage: 'Override target stage', incomplete: 'Allow incomplete delivery, installation, or closure', detailedReason: 'Enter at least 20 characters for an administrative override.', correctionReason: 'Enter at least 10 characters for the correction reason.', evidenceRequired: 'Inspection approval requires evidence.', closureRequired: 'Closure requires evidence or a reason of at least 10 characters.', changed: 'The school changed while you were reviewing it. The queue was refreshed.', saved: 'Decision saved.', failed: 'Could not save the project decision.', devices: 'Equipment', assigned: 'Assigned technician', noAssignee: 'Not assigned', actions: 'Available actions', search: 'Search school or code', allAreas: 'All areas', allTeams: 'All teams', allAssignees: 'All assignees', allStages: 'All stages', allEquipment: 'All equipment', allBlockers: 'All blocker states', blocked: 'Has blocker', clear: 'No blocker', reset: 'Reset filters',
    categoryRequired: 'Choose a photo category before submitting.', tooManyFiles: 'Only the first 20 files were kept; the rest were not added.',
    overrideQuantities: 'Equipment quantities', overrideDelivered: 'Delivered', overrideInstalled: 'Installed', overrideAccepted: 'Accepted', overrideQuantitiesHint: 'Leave a value unchanged to keep the current count.',
  },
  ar: {
    title: 'قائمة الفحص والإغلاق', hint: 'تظهر فقط الإجراءات التي أعادها الخادم، وكل قرار مرتبط بإصدار ومسجل للتدقيق.', loading: 'جارٍ تحميل قائمة الفحص...', empty: 'لا توجد مدارس تحتاج قرار فحص أو إغلاق حاليًا.', retry: 'إعادة المحاولة', reason: 'سبب القرار', internalNote: 'ملاحظة داخلية', publicNote: 'ملاحظة تظهر للعميل', evidence: 'الدليل (صورة أو PDF)', visibility: 'ظاهر لعميل المشروع', submit: 'تنفيذ الإجراء', cancel: 'إلغاء', targetStage: 'مرحلة التجاوز', incomplete: 'السماح بتجاوز اكتمال التسليم أو التركيب أو الإغلاق', detailedReason: 'أدخل 20 حرفًا على الأقل للتجاوز الإداري.', correctionReason: 'أدخل 10 أحرف على الأقل لسبب التصحيح.', evidenceRequired: 'اعتماد الفحص يتطلب دليلًا.', closureRequired: 'الإغلاق يتطلب دليلًا أو سببًا من 10 أحرف على الأقل.', changed: 'تغيرت المدرسة أثناء المراجعة وتم تحديث القائمة.', saved: 'تم حفظ القرار.', failed: 'تعذر حفظ قرار المشروع.', devices: 'الأجهزة', assigned: 'الفني المسند', noAssignee: 'غير مسند', actions: 'الإجراءات المتاحة', search: 'ابحث باسم أو كود المدرسة', allAreas: 'كل المناطق', allTeams: 'كل الفرق', allAssignees: 'كل الفنيين', allStages: 'كل المراحل', allEquipment: 'كل أنواع الأجهزة', allBlockers: 'كل حالات العوائق', blocked: 'يوجد عائق', clear: 'بدون عائق', reset: 'مسح المرشحات',
    categoryRequired: 'اختر قسم الصور قبل الإرسال.', tooManyFiles: 'تم الاحتفاظ بأول 20 ملفًا فقط، ولم تتم إضافة الباقي.',
    overrideQuantities: 'كميات الأجهزة', overrideDelivered: 'المسلّم', overrideInstalled: 'المركب', overrideAccepted: 'المعتمد', overrideQuantitiesHint: 'اترك القيمة كما هي للإبقاء على العدد الحالي.',
  },
};

const EVIDENCE_CATEGORIES = ['serial_number', 'installation', 'old_unit', 'issues_extra_work'];

function visibleActions(site, role) {
  const allowedForRole = ROLE_ACTIONS[role] || new Set();
  return (site.capabilities?.actions || []).filter((action) => allowedForRole.has(action));
}

export function ProjectActionDialog({ action, lang = 'en', onCancel, onSaved, projectId, site }) {
  const ui = copy[lang] || copy.en;
  const [reason, setReason] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [publicNote, setPublicNote] = useState('');
  const [targetStage, setTargetStage] = useState('assigned');
  const [allowIncompleteClosure, setAllowIncompleteClosure] = useState(false);
  const [overrideLines, setOverrideLines] = useState(() => equipmentLines(site)
    .filter((line) => line.baseline > 0)
    .map((line) => ({
      equipmentTypeId: line.equipmentTypeId,
      name: line.name,
      code: line.code,
      baseline: line.baseline,
      deliveredUnits: line.delivered,
      installedUnits: line.installed,
      acceptedUnits: line.accepted,
    })));
  const [visibility, setVisibility] = useState('internal');
  const [evidence, setEvidence] = useState([]);
  const [evidenceCategory, setEvidenceCategory] = useState('');
  const [tooManyFiles, setTooManyFiles] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    const trimmedReason = reason.trim();
    if (action === 'admin_override' && trimmedReason.length < 20) return setError(ui.detailedReason);
    if (action === 'require_correction' && trimmedReason.length < 10) return setError(ui.correctionReason);
    if (action === 'approve_inspection' && evidence.length === 0) return setError(ui.evidenceRequired);
    if (action === 'close_site' && evidence.length === 0 && trimmedReason.length < 10) return setError(ui.closureRequired);
    if (evidence.length > 0 && !EVIDENCE_CATEGORIES.includes(evidenceCategory)) return setError(ui.categoryRequired);
    setBusy(true); setError('');
    try {
      await coreRepository.projects.executeAction(projectId, {
        siteId: Number(site.id), expectedVersion: Number(site.execution?.version), action,
        quantities: action === 'admin_override'
          ? overrideLines.map(({ equipmentTypeId, deliveredUnits, installedUnits, acceptedUnits }) => ({ equipmentTypeId, deliveredUnits, installedUnits, acceptedUnits }))
          : actionQuantities(site, action),
        reason: trimmedReason, internalNote, publicNote,
        targetStage: action === 'admin_override' ? targetStage : undefined,
        allowIncompleteClosure: action === 'admin_override' ? allowIncompleteClosure : undefined,
        visibility, evidence, evidenceCategory: evidence.length > 0 ? evidenceCategory : undefined, idempotencyKey: newIdempotencyKey(),
      }, {
        onUploadProgress: (event) => {
          if (event.total) setUploadProgress(Math.round((event.loaded / event.total) * 100));
        },
      });
      await onSaved();
    } catch (nextError) {
      const conflict = Number(nextError?.response?.status) === 409;
      setError(conflict ? ui.changed : nextError?.response?.data?.message || ui.failed);
      if (conflict) await onSaved({ conflict: true });
    } finally { setBusy(false); setUploadProgress(null); }
  };

  return (
    <form className="project-panel project-action-dialog" onSubmit={submit}>
      <header><div><small>{site.name || site.site_code}</small><h3>{localizedLabel(ACTION_LABELS, action, lang)}</h3></div><button type="button" onClick={onCancel}>×</button></header>
      {error ? <p className="project-form-error" role="alert">{error}</p> : null}
      {action === 'admin_override' ? <label><span>{ui.targetStage}</span><select value={targetStage} onChange={(event) => setTargetStage(event.target.value)}>{PROJECT_STAGES.filter((stage) => stage !== 'unassigned').map((stage) => <option key={stage} value={stage}>{localizedLabel(STAGE_LABELS, stage, lang)}</option>)}</select></label> : null}
      {action === 'admin_override' && overrideLines.length ? (
        <div className="project-override-quantities">
          <span>{ui.overrideQuantities}</span>
          <small>{ui.overrideQuantitiesHint}</small>
          <table className="project-plan-table">
            <thead><tr><th>{ui.devices}</th><th>{ui.overrideDelivered}</th><th>{ui.overrideInstalled}</th><th>{ui.overrideAccepted}</th></tr></thead>
            <tbody>{overrideLines.map((line, index) => (
              <tr key={line.equipmentTypeId}>
                <td><strong>{line.name}</strong><small>{line.code}</small></td>
                {['deliveredUnits', 'installedUnits', 'acceptedUnits'].map((field) => (
                  <td key={field}>
                    <input
                      max={line.baseline}
                      min="0"
                      type="number"
                      value={line[field]}
                      onChange={(event) => {
                        const nextValue = Math.min(line.baseline, Math.max(0, Number(event.target.value) || 0));
                        setOverrideLines((current) => current.map((item, itemIndex) => {
                          if (itemIndex !== index) return item;
                          // The server requires acceptedUnits <= installedUnits <= deliveredUnits, so
                          // raising a lower stage pulls the higher stages up with it and lowering a
                          // higher stage pulls the lower stages down, keeping every edit submittable.
                          const next = { ...item, [field]: nextValue };
                          if (field === 'deliveredUnits') {
                            if (next.installedUnits > nextValue) next.installedUnits = nextValue;
                            if (next.acceptedUnits > next.installedUnits) next.acceptedUnits = next.installedUnits;
                          } else if (field === 'installedUnits') {
                            if (nextValue > next.deliveredUnits) next.deliveredUnits = nextValue;
                            if (next.acceptedUnits > nextValue) next.acceptedUnits = nextValue;
                          } else if (nextValue > next.installedUnits) {
                            next.installedUnits = nextValue;
                            if (nextValue > next.deliveredUnits) next.deliveredUnits = nextValue;
                          }
                          return next;
                        }));
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : null}
      <label><span>{ui.reason}</span><textarea maxLength="2000" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <label><span>{ui.publicNote}</span><textarea maxLength="2000" value={publicNote} onChange={(event) => setPublicNote(event.target.value)} /></label>
      <label><span>{ui.internalNote}</span><textarea maxLength="4000" value={internalNote} onChange={(event) => setInternalNote(event.target.value)} /></label>
      <label className="project-execution-file"><span><FiFileText /> {ui.evidence}</span><input accept="image/jpeg,image/png,image/webp,application/pdf" multiple type="file" onChange={(event) => {
        const selected = Array.from(event.target.files || []);
        setTooManyFiles(selected.length > 20);
        setEvidence(selected.slice(0, 20));
      }} /></label>
      {tooManyFiles ? <p className="project-form-error" role="alert">{ui.tooManyFiles}</p> : null}
      {evidence.length > 0 ? <EvidenceCategoryPicker lang={lang} value={evidenceCategory} onChange={setEvidenceCategory} /> : null}
      <EvidenceUploadPreview
        files={evidence}
        lang={lang}
        uploadProgress={uploadProgress}
        onRemove={(index) => setEvidence((current) => current.filter((_, itemIndex) => itemIndex !== index))}
      />
      <label className="project-execution-check"><input checked={visibility === 'client'} type="checkbox" onChange={(event) => setVisibility(event.target.checked ? 'client' : 'internal')} /> {ui.visibility}</label>
      {action === 'admin_override' ? <label className="project-execution-check"><input checked={allowIncompleteClosure} type="checkbox" onChange={(event) => setAllowIncompleteClosure(event.target.checked)} /> {ui.incomplete}</label> : null}
      <footer><button type="button" onClick={onCancel}>{ui.cancel}</button><button disabled={busy} type="submit">{ui.submit}</button></footer>
    </form>
  );
}

export default function ProjectInspectionPanel({ projectId, role = 'operations_manager', lang = 'en' }) {
  const ui = copy[lang] || copy.en;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedAction, setSelectedAction] = useState(null);
  const [message, setMessage] = useState('');
  const [filters, setFilters] = useState({ q: '', areaId: '', teamId: '', assignee: '', stage: '', blocker: '', equipmentTypeId: '' });

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await coreRepository.projects.getExecution(projectId, { limit: 100 })); }
    catch (nextError) { setError(nextError?.response?.data?.message || ui.failed); }
    finally { setLoading(false); }
  }, [projectId, ui.failed]);
  useEffect(() => { void load(); }, [load]);

  const actionSites = useMemo(() => (data?.sites || []).filter((site) => visibleActions(site, role).length > 0), [data?.sites, role]);
  const assignees = useMemo(() => [...new Set(actionSites.map(executionAssignee).filter(Boolean))].sort(), [actionSites]);
  const equipment = useMemo(() => {
    const result = new Map();
    actionSites.flatMap(equipmentLines).forEach((line) => result.set(line.equipmentTypeId, line.name));
    return [...result.entries()];
  }, [actionSites]);
  const sites = useMemo(() => actionSites.filter((site) => {
    const q = filters.q.trim().toLocaleLowerCase();
    const searchValue = `${site.name || site.school_name || ''} ${site.site_code || site.school_code || ''}`.toLocaleLowerCase();
    const blocker = site.execution?.correction_reason || site.execution?.correctionReason || '';
    return (!q || searchValue.includes(q))
      && (!filters.areaId || Number(site.project_area_id || site.projectAreaId) === Number(filters.areaId))
      && (!filters.teamId || executionTeamId(site) === Number(filters.teamId))
      && (!filters.assignee || executionAssignee(site) === filters.assignee)
      && (!filters.stage || site.execution?.stage === filters.stage)
      && (!filters.blocker || (filters.blocker === 'blocked' ? Boolean(blocker) : !blocker))
      && (!filters.equipmentTypeId || equipmentLines(site).some((line) => line.equipmentTypeId === Number(filters.equipmentTypeId)));
  }), [actionSites, filters]);
  if (loading && !data) return <section className="project-panel" role="status">{ui.loading}</section>;

  return (
    <section className="project-inspection" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="project-panel project-inspection-header"><div><p>{ui.actions}</p><h2>{ui.title}</h2><span>{ui.hint}</span></div><FiShield /></header>
      {error ? <p className="project-form-error" role="alert">{error} <button type="button" onClick={load}><FiRefreshCw /> {ui.retry}</button></p> : null}
      {message ? <p className="project-execution-message" role="status"><FiCheckCircle /> {message}</p> : null}
      <div className="project-panel project-inspection-filters">
        <input aria-label={ui.search} placeholder={ui.search} value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} />
        <select aria-label={ui.allAreas} value={filters.areaId} onChange={(event) => setFilters({ ...filters, areaId: event.target.value })}><option value="">{ui.allAreas}</option>{(data?.areas || []).map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select>
        <select aria-label={ui.allTeams} value={filters.teamId} onChange={(event) => setFilters({ ...filters, teamId: event.target.value })}><option value="">{ui.allTeams}</option>{(data?.teams || []).map((team) => <option key={team.id} value={team.id}>{team.name || team.team_code}</option>)}</select>
        <select aria-label={ui.allAssignees} value={filters.assignee} onChange={(event) => setFilters({ ...filters, assignee: event.target.value })}><option value="">{ui.allAssignees}</option>{assignees.map((assignee) => <option key={assignee} value={assignee}>{assignee}</option>)}</select>
        <select aria-label={ui.allStages} value={filters.stage} onChange={(event) => setFilters({ ...filters, stage: event.target.value })}><option value="">{ui.allStages}</option>{PROJECT_STAGES.map((stage) => <option key={stage} value={stage}>{localizedLabel(STAGE_LABELS, stage, lang)}</option>)}</select>
        <select aria-label={ui.allBlockers} value={filters.blocker} onChange={(event) => setFilters({ ...filters, blocker: event.target.value })}><option value="">{ui.allBlockers}</option><option value="blocked">{ui.blocked}</option><option value="clear">{ui.clear}</option></select>
        <select aria-label={ui.allEquipment} value={filters.equipmentTypeId} onChange={(event) => setFilters({ ...filters, equipmentTypeId: event.target.value })}><option value="">{ui.allEquipment}</option>{equipment.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        <button type="button" onClick={() => setFilters({ q: '', areaId: '', teamId: '', assignee: '', stage: '', blocker: '', equipmentTypeId: '' })}>{ui.reset}</button>
      </div>
      {sites.length ? <div className="project-inspection-list">{sites.map((site) => (
        <article className="project-panel project-inspection-card" key={site.id}>
          <header><div><small>{site.site_code || site.school_code}</small><h3>{site.name || site.school_name}</h3></div><span className={`project-execution-stage project-execution-stage-${site.execution?.stage}`}>{localizedLabel(STAGE_LABELS, site.execution?.stage, lang)}</span></header>
          <dl><div><dt>{ui.assigned}</dt><dd>{executionAssignee(site) || ui.noAssignee}</dd></div><div><dt>{ui.devices}</dt><dd>{equipmentLines(site).reduce((sum, line) => sum + line.baseline, 0)}</dd></div></dl>
          <footer>{visibleActions(site, role).map((action) => <button key={action} type="button" onClick={() => setSelectedAction({ action, site })}>{action === 'require_correction' ? <FiAlertTriangle /> : <FiCheckCircle />}{localizedLabel(ACTION_LABELS, action, lang)}</button>)}</footer>
        </article>
      ))}</div> : <p className="project-panel project-muted">{ui.empty}</p>}
      {selectedAction ? <ProjectActionDialog action={selectedAction.action} lang={lang} projectId={projectId} site={selectedAction.site} onCancel={() => setSelectedAction(null)} onSaved={async ({ conflict } = {}) => { setSelectedAction(null); await load(); setMessage(conflict ? ui.changed : ui.saved); }} /> : null}
    </section>
  );
}
