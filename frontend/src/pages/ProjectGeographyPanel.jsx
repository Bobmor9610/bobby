import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import coreRepository from '../repositories/coreRepository';

const EMPTY_DATA = Object.freeze({
  project: { scopeType: 'national', countryCode: 'SA', scopeRegionCode: null, geographyVersion: 1 },
  areas: [],
  registrySummary: {},
  cityBreakdown: [],
  educationOfficeFacets: [],
});

const copy = {
  ar: {
    title: 'جغرافيا المشروع ومؤشرات السجل', subtitle: 'نطاق التنفيذ والمدن النشطة مبنيان من الكتالوج الوطني المعتمد.',
    scope: 'نطاق المشروع', scopeType: 'نوع النطاق', scopeRegion: 'منطقة النطاق', national: 'وطني', regional: 'إقليمي', country: 'السعودية', region: 'المنطقة', regionMismatch: 'يجب أن تطابق منطقة التنفيذ منطقة النطاق الإقليمي.', cities: 'المدن النشطة',
    active: 'نشط', canceled: 'ملغي — محفوظ في السجل', noAreas: 'لا توجد مناطق تنفيذ نشطة.', noCities: 'لا توجد مدن نشطة في هذه المنطقة.',
    save: 'حفظ الجغرافيا', saving: 'جارٍ الحفظ...', saved: 'حُفظت جغرافيا المشروع وسُجلت العملية في التدقيق.',
    dirty: 'لديك تغييرات جغرافية غير محفوظة.', confirm: 'سيحفظ هذا التغيير نسخة جغرافية جديدة مع تسجيل قبل/بعد. هل تريد المتابعة؟',
    auditHint: 'الحفظ محمي بإصدار تفاؤلي ومفتاح تكرار؛ لا يتم تعديل البيانات مباشرة من المتصفح.',
    loading: 'جارٍ تحميل جغرافيا المشروع...', retry: 'إعادة التحميل', reload: 'إعادة تحميل نسخة الخادم',
    error: 'تعذر تحميل جغرافيا المشروع.', conflict: 'تغيرت جغرافيا المشروع في الخادم. احتفظنا بتعديلاتك؛ أعد التحميل للمراجعة ثم حاول مجددًا.',
    referenceError: 'تعذر تحميل كتالوج المناطق والمدن المعتمد.',
    uniqueSchools: 'مدارس فريدة', totalDevices: 'إجمالي الأجهزة', windowSchools: 'مدارس الشباك', windowDevices: 'أجهزة الشباك',
    splitSchools: 'مدارس الإسبليت', splitDevices: 'أجهزة الإسبليت', derivedHint: 'المؤشرات التالية حقائق محسوبة من أحدث سجل مدارس ملتزم به، وليست أرقامًا قابلة للتحرير.',
    overlapHint: 'قد تظهر المدرسة نفسها في مؤشري الشباك والإسبليت، لكنها تُحتسب مرة واحدة فقط في المدارس الفريدة.',
    breakdown: 'توزيع السجل حسب المدينة ومكتب التعليم', city: 'المدينة', office: 'مكتب التعليم', schools: 'مدارس', devices: 'أجهزة',
  },
  en: {
    title: 'Project geography and registry metrics', subtitle: 'Execution scope and active cities come from the canonical Saudi geography catalog.',
    scope: 'Project scope', scopeType: 'Scope type', scopeRegion: 'Scope region', national: 'National', regional: 'Regional', country: 'Saudi Arabia', region: 'Region', regionMismatch: 'Each execution area must match the selected regional scope.', cities: 'Active cities',
    active: 'Active', canceled: 'Canceled — retained in history', noAreas: 'No active execution areas.', noCities: 'No active cities in this region.',
    save: 'Save geography', saving: 'Saving...', saved: 'Project geography saved and recorded in the audit log.',
    dirty: 'You have unsaved geography changes.', confirm: 'This saves a new geography version with a before/after audit record. Continue?',
    auditHint: 'Saving uses an optimistic version and idempotency key; the browser never writes directly to the database.',
    loading: 'Loading project geography...', retry: 'Retry loading', reload: 'Reload server version',
    error: 'Could not load project geography.', conflict: 'Project geography changed on the server. Your edits are preserved; reload to review, then retry.',
    referenceError: 'Could not load the canonical region and city catalog.',
    uniqueSchools: 'Unique schools', totalDevices: 'Total devices', windowSchools: 'Window schools', windowDevices: 'Window devices',
    splitSchools: 'Split schools', splitDevices: 'Split devices', derivedHint: 'These metrics are facts derived from the latest committed school registry and cannot be edited.',
    overlapHint: 'A school may appear in both window and split metrics, but is counted once in the unique-schools KPI.',
    breakdown: 'Registry breakdown by city and education office', city: 'City', office: 'Education office', schools: 'Schools', devices: 'Devices',
  },
};

function number(value, lang) {
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0));
}

function regionLabel(region, lang) {
  return lang === 'ar' ? region?.nameAr || region?.nameEn || region?.code : region?.nameEn || region?.nameAr || region?.code;
}

function cityLabel(city, lang) {
  return lang === 'ar' ? city?.nameAr || city?.nameEn || city?.code : city?.nameEn || city?.nameAr || city?.code;
}

function normalizeData(value) {
  const source = value || EMPTY_DATA;
  return {
    project: { ...EMPTY_DATA.project, ...(source.project || {}) },
    areas: Array.isArray(source.areas) ? source.areas.map((area) => ({
      ...area,
      projectAreaId: Number(area.projectAreaId || area.id) || null,
      cities: Array.isArray(area.cities) ? area.cities.map((city) => ({ ...city, status: city.status || 'active' })) : [],
    })) : [],
    registrySummary: source.registrySummary || {},
    cityBreakdown: Array.isArray(source.cityBreakdown) ? source.cityBreakdown.slice(0, 500) : [],
    educationOfficeFacets: Array.isArray(source.educationOfficeFacets) ? source.educationOfficeFacets.slice(0, 500) : [],
  };
}

function scopeLabel(data, regions, lang, ui) {
  if (data.project.scopeType !== 'regional') return `${ui.national} — ${ui.country}`;
  const region = regions.find((item) => item.code === data.project.scopeRegionCode);
  return `${ui.regional} — ${regionLabel(region, lang) || data.project.scopeRegionCode || ui.region}`;
}

function Metric({ label, value, lang }) {
  return <article className="project-geography-metric"><strong>{number(value, lang)}</strong><span>{label}</span></article>;
}

function GeographyArea({ area, region, regions, canEdit, lang, ui, selectedCities, onToggleCity, onChangeRegion }) {
  const cities = (region?.cities || []).filter((city) => city.isActive !== false && city.is_active !== false);
  const selected = new Set(selectedCities || []);
  return (
    <article className="project-geography-area">
      <header><div><strong>{area.name}</strong>{canEdit ? <label className="project-geography-region-control"><span>{ui.region}</span><select aria-label={`${ui.region} — ${area.name}`} value={area.regionCode || ''} onChange={(event) => onChangeRegion(area.projectAreaId, event.target.value)}>{regions.map((item) => <option key={item.code} value={item.code}>{regionLabel(item, lang)}</option>)}</select></label> : <small>{regionLabel(region, lang) || area.regionCode || '—'}</small>}</div><span>{ui.active}</span></header>
      <div className="project-geography-city-list">
        {cities.length ? cities.map((city) => (
          <label key={city.code} className={selected.has(city.code) ? 'selected' : ''}>
            <input type="checkbox" checked={selected.has(city.code)} onChange={() => onToggleCity(area.projectAreaId, city.code)} />
            <span>{cityLabel(city, lang)}</span>
          </label>
        )) : <p className="project-muted">{ui.noCities}</p>}
      </div>
    </article>
  );
}

export default function ProjectGeographyPanel({ projectId, role, lang = 'en', onSaved, initialGeography = null }) {
  const ui = copy[lang] || copy.en;
  const initialSnapshotRef = useRef(initialGeography ? normalizeData(initialGeography) : null);
  const initialProjectIdRef = useRef(projectId);
  if (initialProjectIdRef.current !== projectId) {
    initialProjectIdRef.current = projectId;
    initialSnapshotRef.current = initialGeography ? normalizeData(initialGeography) : null;
  }
  const [loading, setLoading] = useState(true);
  const canEdit = role === 'admin' && !loading;
  const [reference, setReference] = useState({ regions: [] });
  const [data, setData] = useState(() => initialGeography ? normalizeData(initialGeography) : null);
  const [draft, setDraft] = useState(() => initialGeography ? normalizeData(initialGeography) : null);
  const [error, setError] = useState('');
  const [referenceError, setReferenceError] = useState('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);

  const load = useCallback(async ({ force = false, snapshot = null } = {}) => {
    setLoading(true);
    setError('');
    setReferenceError('');
    if (snapshot && !force) {
      setData(snapshot);
      setDraft(snapshot);
      setConflict(false);
    }
    try {
      const [nextData, nextReference] = await Promise.all([
        force || !snapshot ? coreRepository.projects.getProjectGeography(projectId) : Promise.resolve(snapshot),
        coreRepository.projects.getProjectGeographyReferenceData(),
      ]);
      const normalized = normalizeData(nextData);
      if (force || !snapshot) {
        setData(normalized);
        setDraft(normalized);
      }
      setReference({ regions: Array.isArray(nextReference?.regions) ? nextReference.regions : [] });
      setConflict(false);
    } catch (nextError) {
      if (nextError?.config?.url?.includes('reference-data')) setReferenceError(ui.referenceError);
      setError(nextError?.response?.data?.message || nextError?.message || ui.error);
    } finally {
      setLoading(false);
    }
  }, [projectId, ui.error, ui.referenceError]);

  useEffect(() => { void load({ snapshot: initialSnapshotRef.current }); }, [projectId, load]);

  const regionsByCode = useMemo(() => new Map(reference.regions.map((item) => [item.code, item])), [reference.regions]);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(data), [data, draft]);
  const activeAreas = (draft?.areas || []).filter((area) => !['canceled', 'inactive'].includes(area.status));
  const summary = draft?.registrySummary || {};
  const totalDevices = summary.totalDeviceCount ?? (Number(summary.windowDeviceCount || 0) + Number(summary.splitDeviceCount || 0));
  const geographyValid = draft?.project?.scopeType !== 'regional'
    || activeAreas.every((area) => area.regionCode === draft.project.scopeRegionCode);

  const toggleCity = (areaId, cityCode) => {
    if (!canEdit || !draft) return;
    setStatus('');
    setConflict(false);
    setDraft((current) => ({
      ...current,
      areas: current.areas.map((area) => {
        if (Number(area.projectAreaId) !== Number(areaId)) return area;
        const currentCodes = area.cities.filter((city) => city.status !== 'inactive').map((city) => city.cityCode);
        const nextCodes = currentCodes.includes(cityCode) ? currentCodes.filter((code) => code !== cityCode) : [...currentCodes, cityCode];
        const catalogCities = area.cities.reduce((map, city) => map.set(city.cityCode, city), new Map());
        return { ...area, cities: nextCodes.map((code) => ({ ...(catalogCities.get(code) || { cityCode: code }), cityCode, status: 'active' })) };
      }),
    }));
  };

  const changeRegion = (areaId, regionCode) => {
    if (!canEdit || !draft) return;
    setStatus(''); setConflict(false);
    setDraft((current) => ({ ...current, areas: current.areas.map((area) => Number(area.projectAreaId) === Number(areaId) ? { ...area, regionCode, cities: [] } : area) }));
  };

  const changeScope = (scopeType) => {
    if (!canEdit || !draft) return;
    setStatus(''); setConflict(false);
    setDraft((current) => ({ ...current, project: { ...current.project, scopeType, scopeRegionCode: scopeType === 'regional' ? (current.project.scopeRegionCode || reference.regions[0]?.code || null) : null } }));
  };

  const save = async () => {
    if (!canEdit || !dirty || saving || !draft) return;
    if (!window.confirm(ui.confirm)) return;
    setSaving(true); setStatus(''); setError(''); setConflict(false);
    try {
      const result = await coreRepository.projects.saveProjectGeography(projectId, {
        expectedVersion: Number(data.project.geographyVersion || 1),
        scopeType: draft.project.scopeType,
        countryCode: draft.project.countryCode,
        scopeRegionCode: draft.project.scopeRegionCode,
        areas: draft.areas.filter((area) => !['canceled', 'inactive'].includes(area.status)).map((area) => ({
          projectAreaId: Number(area.projectAreaId),
          regionCode: area.regionCode,
          cityCodes: area.cities.filter((city) => city.status !== 'inactive').map((city) => city.cityCode),
        })),
      }, commandKey());
      const next = normalizeData({ ...draft, project: { ...draft.project, geographyVersion: Number(result?.geographyVersion || result?.version || draft.project.geographyVersion + 1) } });
      setData(next); setDraft(next); setStatus(ui.saved); onSaved?.(next);
    } catch (nextError) {
      if (Number(nextError?.response?.status) === 409) {
        setConflict(true); setStatus(ui.conflict);
        return;
      }
      setError(nextError?.response?.data?.message || nextError?.message || ui.error);
    } finally { setSaving(false); }
  };

  if (loading && !draft) return <section className="project-panel project-geography-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'} role="status">{ui.loading}</section>;
  if (error && !draft) return <section className="project-panel project-geography-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'}><p role="alert">{error}</p><button type="button" onClick={() => void load({ force: true })}>{ui.retry}</button></section>;
  if (!draft) return null;

  return (
    <section className="project-geography-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'} aria-labelledby="project-geography-title" aria-busy={loading ? 'true' : 'false'}>
      <header className="project-panel project-geography-header">
        <div><p>{ui.scope}</p><h2 id="project-geography-title">{ui.title}</h2><span>{ui.subtitle}</span>{canEdit ? <div className="project-geography-scope-controls"><label><span>{ui.scopeType}</span><select value={draft.project.scopeType} onChange={(event) => changeScope(event.target.value)}><option value="national">{ui.national}</option><option value="regional">{ui.regional}</option></select></label>{draft.project.scopeType === 'regional' ? <label><span>{ui.scopeRegion}</span><select value={draft.project.scopeRegionCode || ''} onChange={(event) => setDraft((current) => ({ ...current, project: { ...current.project, scopeRegionCode: event.target.value } }))}>{reference.regions.map((region) => <option key={region.code} value={region.code}>{regionLabel(region, lang)}</option>)}</select></label> : null}</div> : null}</div>
        <strong className="project-scope-badge">{scopeLabel(draft, reference.regions, lang, ui)}</strong>
      </header>
      {referenceError ? <div className="project-configuration-alert" role="alert">{referenceError}</div> : null}
      {error ? <div className="project-configuration-alert" role="alert">{error}</div> : null}
      {conflict ? <div className="project-configuration-alert project-geography-conflict" role="alert"><span>{ui.conflict}</span><button type="button" onClick={() => void load({ force: true })}>{ui.reload}</button></div> : null}
      {status && !conflict ? <div className="project-configuration-message" role="status">{status}</div> : null}
      <section className="project-panel project-geography-kpis" aria-label={ui.derivedHint}>
        <div className="project-geography-kpi-copy"><h3>{ui.derivedHint}</h3><p>{ui.overlapHint}</p></div>
        <div className="project-geography-metrics">
          <Metric label={ui.uniqueSchools} value={summary.uniqueSchoolCount} lang={lang} />
          <Metric label={ui.totalDevices} value={totalDevices} lang={lang} />
          <Metric label={ui.windowSchools} value={summary.windowSchoolCount} lang={lang} />
          <Metric label={ui.windowDevices} value={summary.windowDeviceCount} lang={lang} />
          <Metric label={ui.splitSchools} value={summary.splitSchoolCount} lang={lang} />
          <Metric label={ui.splitDevices} value={summary.splitDeviceCount} lang={lang} />
        </div>
      </section>
      <section className="project-panel project-geography-selection">
        {!geographyValid ? <p className="project-configuration-alert" role="alert">{ui.regionMismatch}</p> : null}
        <div className="project-section-heading"><div><p>{ui.region}</p><h3>{ui.cities}</h3></div><span>{ui.auditHint}</span></div>
        <div className="project-geography-area-list">
          {activeAreas.length ? activeAreas.map((area) => <GeographyArea key={area.projectAreaId} area={area} region={regionsByCode.get(area.regionCode)} regions={reference.regions} canEdit={canEdit} lang={lang} ui={ui} selectedCities={area.cities.filter((city) => city.status !== 'inactive').map((city) => city.cityCode)} onToggleCity={toggleCity} onChangeRegion={changeRegion} />) : <p className="project-muted project-geography-empty">{ui.noAreas}</p>}
        </div>
        {canEdit ? <div className="project-geography-actions"><span className={dirty ? 'project-geography-dirty' : 'project-geography-clean'}>{dirty ? ui.dirty : ui.auditHint}</span><button type="button" disabled={!dirty || saving || !geographyValid} onClick={() => void save()}>{saving ? ui.saving : ui.save}</button></div> : null}
      </section>
      <section className="project-panel project-geography-breakdown"><div className="project-section-heading"><div><p>{ui.breakdown}</p><h3>{ui.breakdown}</h3></div></div><div className="project-table-wrap"><table className="project-plan-table"><thead><tr><th>{ui.city}</th><th>{ui.office}</th><th>{ui.schools}</th><th>{ui.devices}</th></tr></thead><tbody>{draft.cityBreakdown.length ? draft.cityBreakdown.map((row, index) => <tr key={`${row.cityCode}:${row.educationOffice}:${index}`}><td><strong>{cityLabel({ nameAr: row.cityNameAr || row.cityName, nameEn: row.cityNameEn || row.cityName, code: row.cityCode }, lang)}</strong></td><td>{row.educationOffice || '—'}</td><td>{number(row.uniqueSchoolCount, lang)}</td><td>{number(Number(row.windowDeviceCount || 0) + Number(row.splitDeviceCount || 0), lang)}</td></tr>) : <tr><td colSpan="4" className="project-geography-empty">{ui.noCities}</td></tr>}</tbody></table></div></section>
    </section>
  );
}

function commandKey() {
  return window.crypto?.randomUUID?.() || `project-geography-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
