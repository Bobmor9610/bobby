import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FiAlertTriangle, FiCheckCircle, FiPackage, FiRefreshCw } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';
import { calculateProjectProgress } from '../utils/projectProgress';

const copy = {
  ar: {
    title: 'التقدم التنفيذي المعتمد', hint: 'نسبتان مستقلتان من السجلات الفعلية: إغلاق المدارس وقبول الأجهزة.',
    school: 'إغلاق المدارس', equipment: 'الأجهزة المقبولة', of: 'من', schools: 'مدرسة', units: 'جهاز',
    areas: 'التقدم حسب المنطقة', blockers: 'العوائق الحالية', noAreas: 'لا يوجد توزيع مناطقي في التقرير.',
    noBlockers: 'لا توجد عوائق مسجلة.', loading: 'جارٍ تحميل تقدم المشروع...', failed: 'تعذر تحميل تقدم المشروع.', retry: 'إعادة المحاولة',
  },
  en: {
    title: 'Authoritative execution progress', hint: 'Two independent metrics from persisted facts: school closure and equipment acceptance.',
    school: 'School closure', equipment: 'Accepted equipment', of: 'of', schools: 'schools', units: 'units',
    areas: 'Progress by area', blockers: 'Current blockers', noAreas: 'No area breakdown is available.',
    noBlockers: 'No blockers are recorded.', loading: 'Loading project progress...', failed: 'Could not load project progress.', retry: 'Retry',
  },
};

const number = (value, lang) => new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US', { maximumFractionDigits: 1 }).format(Number(value || 0));

export default function ProjectOverviewPanel({ lang = 'en', projectId, report: providedReport = null, compact = false }) {
  const ui = copy[lang] || copy.en;
  const [report, setReport] = useState(providedReport);
  const [loading, setLoading] = useState(!providedReport);
  const [error, setError] = useState('');

  const load = useCallback(async (signal) => {
    if (providedReport) {
      setReport(providedReport);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      setReport(await coreRepository.projects.getProgress(projectId, {}, { signal }));
    } catch (nextError) {
      if (nextError?.name !== 'AbortError' && nextError?.code !== 'ERR_CANCELED') {
        setError(nextError?.response?.data?.message || ui.failed);
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [projectId, providedReport, ui.failed]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const progress = useMemo(() => calculateProjectProgress({
    baselineSchools: report?.schools?.baseline,
    closedSchools: report?.schools?.closed,
    baselineUnits: report?.equipment?.baseline,
    acceptedUnits: report?.equipment?.accepted,
  }), [report?.schools?.baseline, report?.schools?.closed, report?.equipment?.baseline, report?.equipment?.accepted]);

  if (loading) return <section className="project-panel project-progress-state" role="status">{ui.loading}</section>;
  if (error) return <section className="project-panel project-progress-state"><p role="alert">{error}</p><button type="button" onClick={() => load()}><FiRefreshCw /> {ui.retry}</button></section>;

  const areas = report?.breakdowns?.areas || [];
  const blockers = report?.blockers || [];
  return (
    <section className={`project-overview-panel ${compact ? 'project-overview-compact' : ''}`}>
      <div className="project-section-heading">
        <div><p>{report?.project?.code}</p><h2>{ui.title}</h2></div><span>{ui.hint}</span>
      </div>
      <div className="project-progress-dual">
        <article><FiCheckCircle /><div><span>{ui.school}</span><strong>{Number(report?.schools?.baseline) > 0 ? `${number(progress.schoolPercentage, lang)}%` : '—'}</strong><small>{number(report?.schools?.closed, lang)} {ui.of} {number(report?.schools?.baseline, lang)} {ui.schools}</small></div></article>
        <article><FiPackage /><div><span>{ui.equipment}</span><strong>{Number(report?.equipment?.baseline) > 0 ? `${number(progress.equipmentPercentage, lang)}%` : '—'}</strong><small>{number(report?.equipment?.accepted, lang)} {ui.of} {number(report?.equipment?.baseline, lang)} {ui.units}</small></div></article>
      </div>
      {!compact ? <div className="project-overview-grid">
        <section className="project-panel"><h3>{ui.areas}</h3>{areas.length ? <div className="project-area-progress-list">{areas.map((area) => {
          const areaProgress = calculateProjectProgress({ baselineSchools: area.schools?.baseline, closedSchools: area.schools?.closed, baselineUnits: area.equipment?.baseline, acceptedUnits: area.equipment?.accepted });
          return <article key={area.id || area.code}><strong>{area.name || area.code}</strong><span>{ui.school}: {number(areaProgress.schoolPercentage, lang)}%</span><span>{ui.equipment}: {number(areaProgress.equipmentPercentage, lang)}%</span></article>;
        })}</div> : <p className="project-muted">{ui.noAreas}</p>}</section>
        <section className="project-panel"><h3>{ui.blockers}</h3>{blockers.length ? <div className="project-blocker-list">{blockers.map((blocker, index) => <article key={`${blocker.siteId || blocker.schoolCode || 'blocker'}-${index}`}><FiAlertTriangle /><div><strong>{blocker.schoolCode || blocker.siteCode || '—'}</strong><span>{blocker.blocker || blocker.reason || '—'}</span></div></article>)}</div> : <p className="project-muted">{ui.noBlockers}</p>}</section>
      </div> : null}
    </section>
  );
}
