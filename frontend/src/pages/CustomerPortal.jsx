import React, { useEffect, useState } from 'react';
import { FiCheckCircle, FiFileText, FiMapPin, FiRefreshCw } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { customerSafeProjectSummary } from '../utils/projectProgress';
import ProjectOverviewPanel from './ProjectOverviewPanel';

const STAGES = ['unassigned', 'assigned', 'delivered', 'installed', 'inspected', 'closed'];
const copy = {
  ar: { title: 'متابعة مشروع المدارس', subtitle: 'النسب والمراحل أدناه محسوبة من التنفيذ المسجل فعليًا.', loading: 'جارٍ تحميل مشاريعك...', failed: 'تعذر تحميل بيانات المشروع.', retry: 'إعادة المحاولة', projects: 'مشاريعك', empty: 'لا يوجد مشروع مرتبط بحسابك بعد. تواصل مع مدير المشروع لربط الحساب.', open: 'فتح المتابعة', back: 'العودة للمشاريع', schools: 'المدارس', evidence: 'الأدلة المتاحة', noEvidence: 'لا توجد أدلة منشورة للعميل بعد.', unassigned: 'غير موزع', assigned: 'موزع', delivered: 'تم التسليم', installed: 'تم التركيب', inspected: 'تم الفحص', closed: 'مغلق', completion: 'نسبة الإغلاق' },
  en: { title: 'School project tracking', subtitle: 'The percentages and stages below come from actual persisted execution.', loading: 'Loading your projects...', failed: 'Could not load project data.', retry: 'Retry', projects: 'Your projects', empty: 'No project is linked to your account yet. Ask the project manager to link it.', open: 'Open tracking', back: 'Back to projects', schools: 'Schools', evidence: 'Available evidence', noEvidence: 'No customer-visible evidence has been published yet.', unassigned: 'Unassigned', assigned: 'Assigned', delivered: 'Delivered', installed: 'Installed', inspected: 'Inspected', closed: 'Closed', completion: 'Closure rate' },
};
const number = (value, lang) => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0));

export default function CustomerPortal() {
  const { user } = useAuth();
  const { lang } = useLang();
  const ui = copy[lang] || copy.ar;
  const [projects, setProjects] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadProjects = async () => {
    setLoading(true); setError('');
    try {
      const linkedProjects = await coreRepository.projects.listCustomerProjects();
      setProjects(linkedProjects.filter((project) => !project.status || project.status === 'active'));
    }
    catch (nextError) { setError(nextError?.response?.data?.message || ui.failed); }
    finally { setLoading(false); }
  };
  useEffect(() => { void loadProjects(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const open = async (projectId) => {
    setLoading(true); setError('');
    try {
      const [detail, progressReport] = await Promise.all([
        coreRepository.projects.getCustomerProject(projectId),
        coreRepository.projects.getProgress(projectId),
      ]);
      setSelected({ ...detail, progressReport: customerSafeProjectSummary(progressReport) });
    }
    catch (nextError) { setError(nextError?.response?.data?.message || ui.failed); }
    finally { setLoading(false); }
  };

  if (loading) return <section className="customer-portal-page" role="status">{ui.loading}</section>;
  if (error) return <section className="customer-portal-page"><p role="alert">{error}</p><button type="button" onClick={selected ? () => open(selected.project.id) : loadProjects}><FiRefreshCw /> {ui.retry}</button></section>;
  if (!selected) return (
    <section className="customer-portal-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="customer-portal-hero"><p className="program-control-kicker">{user?.email}</p><h1>{ui.title}</h1><p>{ui.subtitle}</p></div>
      <h2>{ui.projects}</h2>
      <div className="customer-portal-grid">
        {projects.length ? projects.map((project) => (
          <button className="customer-portal-card customer-project-button" key={project.id} type="button" onClick={() => open(project.id)}>
            <FiMapPin /><h2>{project.name}</h2><p>{project.project_code}</p><strong>{ui.open}</strong>
          </button>
        )) : <p className="customer-portal-card">{ui.empty}</p>}
      </div>
    </section>
  );

  const summary = selected.summary || {};
  return (
    <section className="customer-portal-page customer-project-detail" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <button className="customer-project-back" type="button" onClick={() => setSelected(null)}>{ui.back}</button>
      <div className="customer-portal-hero">
        <p className="program-control-kicker">{selected.project?.project_code}</p><h1>{selected.project?.name}</h1><p>{ui.subtitle}</p>
      </div>
      <ProjectOverviewPanel compact lang={lang} projectId={selected.project?.id} report={selected.progressReport} />
      <div className="customer-project-stages">{STAGES.map((stage) => <article className="customer-portal-card" key={stage}><span>{ui[stage]}</span><strong>{number(summary[stage], lang)}</strong></article>)}</div>
      <section><h2>{ui.schools}</h2><div className="customer-project-schools">{(selected.sites || []).map((site) => <article className="customer-portal-card" key={site.id}><FiMapPin /><div><strong>{site.school_name || site.school_code}</strong><span>{ui[site.execution?.stage || 'unassigned']}</span></div></article>)}</div></section>
      <section><h2>{ui.evidence}</h2><div className="customer-project-evidence">{(selected.evidence || []).length ? selected.evidence.map((item) => <a className="customer-portal-card" href={`/api/customer/projects/${selected.project.id}/evidence?evidenceId=${item.id}`} key={item.id} rel="noreferrer" target="_blank"><FiFileText /><strong>{item.fileName}</strong><FiCheckCircle /></a>) : <p>{ui.noEvidence}</p>}</div></section>
    </section>
  );
}
