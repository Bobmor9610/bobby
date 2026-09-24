import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FiArrowLeft, FiClock, FiDownload, FiFileText, FiMapPin, FiPhone, FiRefreshCw, FiTool, FiUsers } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { API_BASE_URL } from '../services/api';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';
import { ACTION_LABELS, STAGE_LABELS, equipmentLines, executionAssignee, executionTeamId, localizedLabel } from '../utils/projectExecution';
import { ProjectActionDialog } from './ProjectInspectionPanel';
import EvidenceGallery from '../components/EvidenceGallery';
import AddEvidenceDialog from '../components/AddEvidenceDialog';
import SchoolCustomerSubmissions from '../components/SchoolCustomerSubmissions';
import ProjectSchoolForm from './ProjectSchoolForm';
import { exportSchoolContactsPdf } from '../utils/schoolContactsPdfExport';
import './ProjectWorkspace.css';

const copy = {
  en: { back: 'Back to project', loading: 'Loading school execution record...', failed: 'Could not load this school.', retry: 'Retry', notFound: 'School not found in this project.', baseline: 'Baseline', delivered: 'Delivered', installed: 'Installed', accepted: 'Accepted', equipment: 'Equipment execution', assignment: 'Assignment', team: 'Project team', technician: 'Assigned technician', stage: 'Current stage', blocker: 'Current blocker', noBlocker: 'No recorded blocker', history: 'Execution history', evidence: 'Evidence', noEvidence: 'No evidence attached', actions: 'Next permitted action', noAction: 'No action is currently permitted.', address: 'School address',
    addPhotos: 'Add photos',
    contacts: 'Contacts', engineer: 'Engineer', supervisor: 'Supervisor', guard: 'Guard', noContacts: 'No contacts recorded', exportPdf: 'Export PDF', exportFailed: 'Could not export PDF.', openMap: 'Open map', editSchool: 'Edit school details' },
  ar: { back: 'العودة إلى المشروع', loading: 'جارٍ تحميل سجل تنفيذ المدرسة...', failed: 'تعذر تحميل المدرسة.', retry: 'إعادة المحاولة', notFound: 'المدرسة غير موجودة في هذا المشروع.', baseline: 'الأساس', delivered: 'المسلّم', installed: 'المركب', accepted: 'المعتمد', equipment: 'تنفيذ الأجهزة', assignment: 'الإسناد', team: 'فريق المشروع', technician: 'الفني المسند', stage: 'المرحلة الحالية', blocker: 'العائق الحالي', noBlocker: 'لا يوجد عائق مسجل', history: 'السجل التنفيذي', evidence: 'الأدلة', noEvidence: 'لا توجد أدلة مرفقة', actions: 'الإجراء التالي المسموح', noAction: 'لا يوجد إجراء مسموح حاليًا.', address: 'عنوان المدرسة',
    addPhotos: 'إضافة صور',
    contacts: 'جهات الاتصال', engineer: 'المهندس', supervisor: 'المشرف', guard: 'الحارس', noContacts: 'لا توجد جهات اتصال مسجلة', exportPdf: 'تصدير PDF', exportFailed: 'تعذر تصدير PDF.', openMap: 'فتح الموقع', editSchool: 'تعديل بيانات المدرسة' },
};

const roleActions = {
  admin: new Set(['close_site', 'admin_override']),
  operations_manager: new Set(['close_site']),
  technician: new Set(['require_correction', 'approve_inspection', 'close_site']),
};

export default function ProjectSchoolPage() {
  const { projectId: rawProjectId, siteId: rawSiteId } = useParams();
  const { user } = useAuth();
  const { lang } = useLang();
  const ui = copy[lang] || copy.en;
  const projectId = Number(rawProjectId);
  const siteId = Number(rawSiteId);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedAction, setSelectedAction] = useState('');
  const [addingEvidence, setAddingEvidence] = useState(false);
  const [editingSchool, setEditingSchool] = useState(false);
  const canEditSchool = ['admin', 'operations_manager'].includes(user?.role);
  const [visibilityError, setVisibilityError] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportError, setExportError] = useState('');
  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await coreRepository.projects.getExecution(projectId, { siteId, limit: 1 })); }
    catch (nextError) { setError(nextError?.response?.data?.message || ui.failed); }
    finally { setLoading(false); }
  }, [projectId, siteId, ui.failed]);
  useEffect(() => { void load(); }, [load]);
  const handleVisibilityChange = async (evidenceId, nextVisibility) => {
    setVisibilityError('');
    try {
      await coreRepository.projects.setEvidenceVisibility(projectId, evidenceId, nextVisibility);
      await load();
    } catch {
      setVisibilityError(ui.failed);
    }
  };
  const site = data?.sites?.find((item) => Number(item.id) === siteId) || null;
  const team = (data?.teams || []).find((item) => Number(item.id) === executionTeamId(site));
  const events = useMemo(() => (data?.events || []).filter((event) => Number(event.project_site_id || event.projectSiteId) === siteId), [data?.events, siteId]);
  const actions = (site?.capabilities?.actions || []).filter((action) => roleActions[user?.role]?.has(action));
  const basePath = getWorkspaceBasePath(user?.role);
  const backHref = user?.role === 'technician' ? `${basePath}/projects` : `${basePath}/projects/${projectId}?section=execution`;
  const isTechnicianManager = Boolean(data?.isTechnicianManager);
  const canAddEvidence = user?.role === 'admin' || user?.role === 'operations_manager'
    || (user?.role === 'technician' && (isTechnicianManager || Number(user?.id) === Number(site?.execution?.assignedUserId)));
  if (loading && !data) return <main className="project-school-page"><section className="project-panel" role="status">{ui.loading}</section></main>;
  if (!site) return <main className="project-school-page"><p className="project-form-error" role="alert">{error || ui.notFound}</p><button type="button" onClick={load}><FiRefreshCw /> {ui.retry}</button></main>;
  const lines = equipmentLines(site);
  const blocker = site.execution?.correction_reason || site.execution?.correctionReason || '';
  const contactRows = [
    { label: ui.engineer, name: site.engineer_name, phone: site.engineer_phone },
    { label: ui.supervisor, name: site.supervisor_name, phone: site.supervisor_phone },
    { label: ui.guard, name: site.guard_name, phone: site.guard_phone },
  ].filter((row) => (row.phone || '').trim() !== '');
  const mapQuery = site.latitude != null && site.longitude != null ? `${site.latitude},${site.longitude}` : site.address || site.name || site.school_name;
  const handleExportPdf = async () => {
    setExportError('');
    setExportingPdf(true);
    try {
      await exportSchoolContactsPdf({ site, lang });
    } catch {
      setExportError(ui.exportFailed);
    } finally {
      setExportingPdf(false);
    }
  };
  return (
    <main className="project-school-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <Link className="project-back-link" to={backHref}><FiArrowLeft /> {ui.back}</Link>
      {visibilityError ? <p className="project-form-error" role="alert">{visibilityError}</p> : null}
      {exportError ? <p className="project-form-error" role="alert">{exportError}</p> : null}
      <header className="project-hero project-school-hero"><div><p>{site.site_code || site.school_code}</p><h1>{site.name || site.school_name}</h1><span><FiMapPin /> {site.address || ui.address}</span><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`} rel="noreferrer" target="_blank"><FiMapPin /> {ui.openMap}</a></div><span className={`project-execution-stage project-execution-stage-${site.execution?.stage}`}>{localizedLabel(STAGE_LABELS, site.execution?.stage, lang)}</span><button type="button" disabled={exportingPdf} onClick={handleExportPdf}><FiDownload /> {ui.exportPdf}</button>{canEditSchool ? <button type="button" data-testid="school-page-edit" onClick={() => setEditingSchool(true)}>{ui.editSchool}</button> : null}</header>
      <section className="project-school-grid">
        {['admin','operations_manager'].includes(user?.role) ? <SchoolCustomerSubmissions projectId={projectId} siteId={siteId} lang={lang} internal /> : null}
        <article className="project-panel"><h2><FiUsers /> {ui.assignment}</h2><dl className="project-school-facts"><div><dt>{ui.team}</dt><dd>{team?.name || '—'}</dd></div><div><dt>{ui.technician}</dt><dd>{executionAssignee(site) || '—'}</dd></div><div><dt>{ui.stage}</dt><dd>{localizedLabel(STAGE_LABELS, site.execution?.stage, lang)}</dd></div><div><dt>{ui.blocker}</dt><dd>{blocker || ui.noBlocker}</dd></div></dl></article>
        <article className="project-panel project-school-actions"><h2><FiTool /> {ui.actions}</h2>{actions.length ? actions.map((action) => <button key={action} type="button" onClick={() => setSelectedAction(action)}>{localizedLabel(ACTION_LABELS, action, lang)}</button>) : <p className="project-muted">{ui.noAction}</p>}{canAddEvidence ? <button type="button" onClick={() => setAddingEvidence(true)}>{ui.addPhotos}</button> : null}</article>
        <article className="project-panel project-school-contacts"><h2><FiPhone /> {ui.contacts}</h2>{contactRows.length ? <dl className="project-school-facts">{contactRows.map((row) => <div key={row.label}><dt>{row.label}</dt><dd>{row.name || '—'} · <a href={`tel:${row.phone}`}>{row.phone}</a></dd></div>)}</dl> : <p className="project-muted">{ui.noContacts}</p>}</article>
      </section>
      <section className="project-panel project-school-equipment"><h2><FiTool /> {ui.equipment}</h2><div className="project-table-wrap"><table className="project-plan-table"><thead><tr><th>{ui.equipment}</th><th>{ui.baseline}</th><th>{ui.delivered}</th><th>{ui.installed}</th><th>{ui.accepted}</th></tr></thead><tbody>{lines.map((line) => <tr key={line.equipmentTypeId}><td><strong>{line.name}</strong><small>{line.code}</small></td><td>{line.baseline}</td><td>{line.delivered}</td><td>{line.installed}</td><td>{line.accepted}</td></tr>)}</tbody></table></div></section>
      <section className="project-panel project-school-history"><h2><FiClock /> {ui.history}</h2>{events.length ? events.map((event) => <article key={event.id}><div><strong>{localizedLabel(STAGE_LABELS, event.to_stage || event.toStage, lang) || event.event_type}</strong><time>{event.occurred_at ? new Date(event.occurred_at).toLocaleString(lang === 'ar' ? 'ar-SA' : 'en-US') : ''}</time><p>{event.public_note || event.internal_note || event.event_type}</p></div><div><h3><FiFileText /> {ui.evidence}</h3>{(event.project_execution_evidence || []).length ? (
                <EvidenceGallery
                  lang={lang}
                  items={(event.project_execution_evidence || []).map((item) => ({
                    id: item.id,
                    fileName: item.file_name,
                    contentType: item.content_type,
                    visibility: item.visibility,
                    category: item.evidence_category,
                    url: `${API_BASE_URL}/projects/${projectId}/execution/evidence?evidenceId=${item.id}`,
                  }))}
                  onChangeVisibility={handleVisibilityChange}
                />
              ) : <span>{ui.noEvidence}</span>}</div></article>) : <p className="project-muted">{ui.noEvidence}</p>}</section>
      {selectedAction ? <ProjectActionDialog action={selectedAction} lang={lang} projectId={projectId} site={site} onCancel={() => setSelectedAction('')} onSaved={async () => { setSelectedAction(''); await load(); }} /> : null}
      {addingEvidence ? <AddEvidenceDialog lang={lang} projectId={projectId} siteId={siteId} onCancel={() => setAddingEvidence(false)} onSaved={async () => { setAddingEvidence(false); await load(); }} /> : null}
      {editingSchool ? (
        <ProjectSchoolForm
          projectId={projectId}
          siteId={siteId}
          lang={lang}
          canManageSchools={user?.role === 'admin'}
          onClose={() => setEditingSchool(false)}
          onSaved={() => { setEditingSchool(false); load(); }}
        />
      ) : null}
    </main>
  );
}
