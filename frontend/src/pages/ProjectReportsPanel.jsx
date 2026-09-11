import React, { useCallback, useEffect, useState } from 'react';
import { FiDownload, FiFilter, FiRefreshCw } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const copy = {
  ar: { title: 'تقارير المشروع', hint: 'فلترة وتصدير من نفس المصدر المعتمد دون إعادة حساب في المتصفح.', area: 'المنطقة', team: 'الفريق', equipment: 'نوع الجهاز', city: 'المدينة', office: 'مكتب التعليم', all: 'الكل', apply: 'تطبيق الفلاتر', export: 'تصدير CSV', school: 'المدرسة', baseline: 'المخطط', delivered: 'المسلم', installed: 'المركب', accepted: 'المقبول', stage: 'المرحلة', blocker: 'العائق', empty: 'لا توجد صفوف مطابقة.', loading: 'جارٍ تحميل التقرير...', failed: 'تعذر تحميل التقرير.', exportFailed: 'تعذر تصدير التقرير.', retry: 'إعادة المحاولة' },
  en: { title: 'Project reports', hint: 'Filter and export from the same authoritative source without browser-side recalculation.', area: 'Area', team: 'Team', equipment: 'Equipment type', city: 'City', office: 'Education office', all: 'All', apply: 'Apply filters', export: 'Export CSV', school: 'School', baseline: 'Baseline', delivered: 'Delivered', installed: 'Installed', accepted: 'Accepted', stage: 'Stage', blocker: 'Blocker', empty: 'No rows match the applied filters.', loading: 'Loading report...', failed: 'Could not load report.', exportFailed: 'Could not export report.', retry: 'Retry' },
};
const initialFilters = { pageSize: 50, offset: 0 };
const asId = (value) => value ? Number(value) : undefined;
const reportCityLabel = (row, lang) => {
  const city = row.city || {};
  return lang === 'ar'
    ? city.nameAr || row.cityNameAr || city.nameEn || row.cityNameEn || row.cityCode || '—'
    : city.nameEn || row.cityNameEn || city.nameAr || row.cityNameAr || row.cityCode || '—';
};

export default function ProjectReportsPanel({ lang = 'en', projectId }) {
  const ui = copy[lang] || copy.en;
  const [draft, setDraft] = useState({ areaId: '', teamId: '', equipmentTypeId: '' });
  const [applied, setApplied] = useState(initialFilters);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async (signal) => {
    setLoading(true); setError('');
    try { setReport(await coreRepository.projects.getProgress(projectId, applied, { signal })); }
    catch (nextError) { if (nextError?.name !== 'AbortError' && nextError?.code !== 'ERR_CANCELED') setError(nextError?.response?.data?.message || ui.failed); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [projectId, applied.areaId, applied.teamId, applied.equipmentTypeId, applied.pageSize, applied.offset, ui.failed]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);

  const apply = () => setApplied({
    ...(asId(draft.areaId) ? { areaId: asId(draft.areaId) } : {}),
    ...(asId(draft.teamId) ? { teamId: asId(draft.teamId) } : {}),
    ...(asId(draft.equipmentTypeId) ? { equipmentTypeId: asId(draft.equipmentTypeId) } : {}),
    ...initialFilters,
  });

  const exportCsv = async () => {
    setExporting(true); setError('');
    try {
      const payload = await coreRepository.projects.exportProgress(projectId, applied);
      const blob = payload instanceof Blob ? payload : new Blob([payload || ''], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = `project-${projectId}-progress.csv`; anchor.click();
      URL.revokeObjectURL(url);
    } catch (nextError) { setError(nextError?.response?.data?.message || ui.exportFailed); }
    finally { setExporting(false); }
  };

  const breakdowns = report?.breakdowns || {};
  const rows = report?.rows || [];
  return <section className="project-reports-panel">
    <div className="project-section-heading"><div><p><FiFilter /> {ui.title}</p><h2>{ui.title}</h2></div><span>{ui.hint}</span></div>
    <div className="project-report-filters">
      <label><span>{ui.area}</span><select value={draft.areaId} onChange={(event) => setDraft((current) => ({ ...current, areaId: event.target.value }))}><option value="">{ui.all}</option>{(breakdowns.areas || []).map((item) => <option key={item.id} value={item.id}>{item.name || item.code}</option>)}</select></label>
      <label><span>{ui.team}</span><select value={draft.teamId} onChange={(event) => setDraft((current) => ({ ...current, teamId: event.target.value }))}><option value="">{ui.all}</option>{(breakdowns.teams || []).map((item) => <option key={item.id} value={item.id}>{item.name || item.code}</option>)}</select></label>
      <label><span>{ui.equipment}</span><select value={draft.equipmentTypeId} onChange={(event) => setDraft((current) => ({ ...current, equipmentTypeId: event.target.value }))}><option value="">{ui.all}</option>{(breakdowns.equipmentTypes || []).map((item) => <option key={item.id} value={item.id}>{lang === 'ar' ? item.nameAr || item.name : item.nameEn || item.name}</option>)}</select></label>
      <button type="button" onClick={apply}><FiFilter /> {ui.apply}</button>
      <button disabled={exporting || loading} type="button" onClick={exportCsv}><FiDownload /> {ui.export}</button>
    </div>
    {error ? <div className="project-form-error" role="alert">{error}<button type="button" onClick={() => load()}><FiRefreshCw /> {ui.retry}</button></div> : null}
    {loading ? <p className="project-progress-state" role="status">{ui.loading}</p> : <div className="project-table-wrap"><table className="project-plan-table project-report-table"><thead><tr><th>{ui.area}</th><th>{ui.school}</th><th>{ui.city}</th><th>{ui.office}</th><th>{ui.equipment}</th><th>{ui.baseline}</th><th>{ui.delivered}</th><th>{ui.installed}</th><th>{ui.accepted}</th><th>{ui.stage}</th><th>{ui.blocker}</th></tr></thead><tbody>{rows.length ? rows.map((row, index) => <tr key={`${row.schoolCode}-${row.equipmentCode}-${index}`}><td data-label={ui.area}>{row.area || '—'}</td><td data-label={ui.school}><strong>{row.schoolCode || '—'}</strong></td><td data-label={ui.city}>{reportCityLabel(row, lang)}</td><td data-label={ui.office}>{row.educationOffice || '—'}</td><td data-label={ui.equipment}>{row.equipmentName || row.equipmentCode || '—'}</td><td data-label={ui.baseline}>{row.baselineUnits || 0}</td><td data-label={ui.delivered}>{row.deliveredUnits || 0}</td><td data-label={ui.installed}>{row.installedUnits || 0}</td><td data-label={ui.accepted}>{row.acceptedUnits || 0}</td><td data-label={ui.stage}>{row.stage || '—'}</td><td data-label={ui.blocker}>{row.blocker || '—'}</td></tr>) : <tr className="project-report-empty"><td colSpan="11">{ui.empty}</td></tr>}</tbody></table></div>}
  </section>;
}
