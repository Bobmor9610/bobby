import React, { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import coreRepository from '../repositories/coreRepository';
import useProjectQuery from '../hooks/useProjectQuery';

const PAGE_SIZE = 25;
const initialState = {
  status: 'loading', draft: null, catalog: null, versions: [], pagination: null, serverVersion: null,
  validation: null, comparison: null, error: '', message: '', busy: '',
};

function reducer(state, action) {
  if (action.type === 'loaded') return { ...state, status: 'ready', ...action.payload, error: '' };
  if (action.type === 'edited') return { ...state, draft: { ...state.draft, ...action.patch }, validation: null, message: '' };
  if (action.type === 'startDraft') return {
    ...state,
    status: 'ready',
    draft: { ...state.draft, configurationVersionId: null, expectedVersion: 0, sourceRevision: state.draft.projectSourceRevision, status: 'draft', reason: '', impactSummary: '' },
    validation: null,
    comparison: null,
    serverVersion: null,
    error: '',
    message: '',
  };
  if (action.type === 'draftCommandApplied') {
    const result = action.result || {};
    const configurationVersionId = Number(result.configurationVersionId || state.draft.configurationVersionId) || null;
    const nextDraft = {
      ...state.draft,
      configurationVersionId,
      expectedVersion: Number.isInteger(Number(result.version)) ? Number(result.version) : state.draft.expectedVersion,
      status: result.status || state.draft.status,
    };
    return { ...state, status: 'ready', draft: nextDraft, versions: upsertVersion(state.versions, result, nextDraft), validation: null, comparison: null, serverVersion: null };
  }
  if (action.type === 'catalogEdited') return { ...state, catalog: { ...state.catalog, ...action.patch }, validation: null, message: '' };
  if (action.type === 'catalogSaved') return { ...state, catalog: action.catalog, draft: action.draft, status: 'ready', error: '', message: action.message, busy: '' };
  if (action.type === 'validation') return { ...state, validation: action.validation, message: action.message, busy: '' };
  if (action.type === 'conflict') return { ...state, status: 'conflict', comparison: action.comparison, serverVersion: action.serverVersion || null, error: action.message, busy: '' };
  if (action.type === 'rebase') return { ...state, status: 'ready', draft: { ...state.draft, configurationVersionId: action.serverVersion.id, expectedVersion: action.serverVersion.version, status: 'draft' }, serverVersion: null, error: '', message: '' };
  if (action.type === 'failed') return { ...state, error: action.message, busy: '' };
  if (action.type === 'busy') return { ...state, busy: action.value, error: '', message: '' };
  if (action.type === 'message') return { ...state, message: action.message, busy: '', error: '' };
  return state;
}

const copy = {
  en: {
    title: 'Configuration and versions', subtitle: 'Manage a reviewable baseline without rewriting published history.',
    loading: 'Loading project configuration...', retry: 'Retry', saveDraft: 'Save draft', validate: 'Validate draft', propose: 'Propose for approval', publish: 'Publish version',
    saveCatalog: 'Save catalog', catalog: 'Project catalog', areas: 'Configuration areas', equipment: 'Equipment types', targets: 'Area equipment targets', sites: 'School equipment targets',
    reason: 'Version reason', name: 'Name', code: 'Code', status: 'Status', teams: 'Teams', capacity: 'Daily capacity', parallelGroup: 'Parallel group', start: 'Start date', targetDate: 'Target date', devicesFromRegistry: 'devices from committed registry', schoolsWithThisEquipment: 'schools with this equipment', derivedHint: 'Registry-derived quantities are read-only source facts.', overlapHint: 'A school may appear in both equipment metrics but counts once as a unique school.',
    nameAr: 'Arabic name', nameEn: 'English name', unit: 'Unit', order: 'Order', units: 'Target units', schools: 'Target schools', productivity: 'Units / team / day', risk: 'Risk buffer %', baseline: 'Baseline units',
    history: 'Immutable version history', version: 'Version', published: 'Published', noVersions: 'No versions yet.', issues: 'Validation issues', valid: 'Draft is ready.',
    conflict: 'The configuration changed on the server. Your edits are preserved; review the comparison before retrying.', before: 'Before', after: 'After', changes: 'Changed targets',
    page: 'Page', of: 'of', previous: 'Previous', next: 'Next', addArea: 'Add area', addType: 'Add equipment type', inactiveHint: 'Used records are inactivated rather than deleted.',
    catalogSaved: 'Catalog saved. Stable IDs were reloaded; review generated zero targets before saving the draft.', saved: 'Draft saved.', proposed: 'Draft proposed.', publishedMessage: 'Version published.', confirmPublish: 'Publish this immutable configuration version?', catalogConflict: 'The catalog changed or a referenced equipment identity is immutable. Your inputs are preserved; reload and reconcile the highlighted values.',
    startDraft: 'Start new draft', confirmStartDraft: 'Create a new draft from this immutable version?', rebase: 'Rebase edits on latest draft', confirmRebase: 'Use the latest draft version token while keeping your local edits?',
    lockedNotice: 'This version is {status} and can no longer be changed directly. Editing any field below will automatically start a new draft copied from it.', adminOnlyCatalog: 'Only admins can edit the project catalog (areas and equipment types). Ask an admin if a new area or equipment type is needed.',
    baselineControl: 'System owner baseline control', baselineControlHint: 'Enter the reason once, then use + or −. Each change is audited and creates a new configuration draft.', baselineReason: 'Required adjustment reason', baselineReasonPlaceholder: 'Explain why the approved school quantity is changing (at least 10 characters).', increaseBaseline: 'Increase baseline', decreaseBaseline: 'Decrease baseline', confirmBaseline: 'Change {school} from {before} to {after}?', baselineAdjusted: 'Baseline adjusted and a new configuration draft was created.', baselineChangeRequired: 'Baseline adjusted and a new draft was created. Because execution has started, publish it through a quantity change request.', baselineReasonRequired: 'Enter an adjustment reason of at least 10 characters.', baselineBelowExecuted: 'The baseline cannot be lower than the delivered, installed, or accepted quantity.', baselineStale: 'The school registry or baseline changed. Reload and try again.', baselineRefreshRequired: 'This version is older than the school registry. Start and save a new draft before adjusting quantities.', baselineManagedElsewhere: 'This project now uses the school-operations quantity control.', baselineDraftFailed: 'The registry quantity changed, but the new draft could not be created. Reload, then start and save a new draft.',
  },
  ar: {
    title: 'الإعدادات والإصدارات', subtitle: 'إدارة خط أساس قابل للمراجعة دون تغيير التاريخ المنشور.',
    loading: 'جارٍ تحميل إعدادات المشروع...', retry: 'إعادة المحاولة', saveDraft: 'حفظ المسودة', validate: 'التحقق من المسودة', propose: 'إرسال للاعتماد', publish: 'نشر الإصدار',
    saveCatalog: 'حفظ الكتالوج', catalog: 'كتالوج المشروع', areas: 'مناطق الإعداد', equipment: 'أنواع المعدات', targets: 'أهداف المناطق والمعدات', sites: 'أهداف معدات المدارس',
    reason: 'سبب الإصدار', name: 'الاسم', code: 'الكود', status: 'الحالة', teams: 'الفرق', capacity: 'الطاقة اليومية', parallelGroup: 'مجموعة التنفيذ المتوازي', start: 'تاريخ البداية', targetDate: 'تاريخ الإنجاز', devicesFromRegistry: 'أجهزة من سجل المدارس المعتمد', schoolsWithThisEquipment: 'مدارس بها هذا النوع', derivedHint: 'الكميات المحسوبة من السجل حقائق مصدر غير قابلة للتحرير.', overlapHint: 'قد تظهر المدرسة في مؤشري المعدات، لكنها تُحتسب مرة واحدة كمدرسة فريدة.',
    nameAr: 'الاسم العربي', nameEn: 'الاسم الإنجليزي', unit: 'الوحدة', order: 'الترتيب', units: 'الوحدات المستهدفة', schools: 'المدارس المستهدفة', productivity: 'وحدات / فريق / يوم', risk: 'هامش المخاطر %', baseline: 'كمية خط الأساس',
    history: 'سجل الإصدارات الثابت', version: 'الإصدار', published: 'منشور', noVersions: 'لا توجد إصدارات بعد.', issues: 'مشكلات التحقق', valid: 'المسودة جاهزة.',
    conflict: 'تغيرت الإعدادات في الخادم. احتفظنا بتعديلاتك؛ راجع المقارنة قبل المحاولة.', before: 'قبل', after: 'بعد', changes: 'الأهداف المتغيرة',
    page: 'صفحة', of: 'من', previous: 'السابق', next: 'التالي', addArea: 'إضافة منطقة', addType: 'إضافة نوع معدات', inactiveHint: 'تعطل السجلات المستخدمة بدل حذفها.',
    catalogSaved: 'حُفظ الكتالوج وأعيد تحميل المعرفات الثابتة؛ راجع الأهداف الصفرية قبل حفظ المسودة.', saved: 'حُفظت المسودة.', proposed: 'أُرسلت المسودة للاعتماد.', publishedMessage: 'نُشر الإصدار.', confirmPublish: 'هل تريد نشر إصدار الإعدادات الثابت؟', catalogConflict: 'تغير الكتالوج أو أن هوية معدات مستخدمة غير قابلة للتعديل. احتفظنا بالمدخلات؛ أعد التحميل وسوِّ القيم.',
    startDraft: 'بدء مسودة جديدة', confirmStartDraft: 'هل تريد إنشاء مسودة جديدة من هذا الإصدار الثابت؟', rebase: 'إعادة بناء التعديلات على أحدث مسودة', confirmRebase: 'هل تريد استخدام نسخة المسودة الحالية مع الاحتفاظ بتعديلاتك المحلية؟',
    lockedNotice: 'هذا الإصدار بحالة "{status}" ولا يمكن تعديله مباشرة. أي تعديل على الحقول أدناه سيبدأ تلقائيًا مسودة جديدة منسوخة منه.', adminOnlyCatalog: 'تعديل كتالوج المشروع (المناطق وأنواع المعدات) متاح للمسؤول (admin) فقط. تواصل مع مسؤول إذا احتجت إضافة منطقة أو نوع معدات جديد.',
    baselineControl: 'تحكم الحساب الخارق بخط الأساس', baselineControlHint: 'اكتب السبب مرة واحدة ثم استخدم + أو −. يُسجل كل تعديل وتُنشأ له مسودة إعداد جديدة.', baselineReason: 'سبب تعديل الكمية (إلزامي)', baselineReasonPlaceholder: 'اشرح سبب تغيير الكمية المعتمدة للمدرسة (10 أحرف على الأقل).', increaseBaseline: 'زيادة خط الأساس', decreaseBaseline: 'إنقاص خط الأساس', confirmBaseline: 'تغيير كمية {school} من {before} إلى {after}؟', baselineAdjusted: 'عُدلت كمية خط الأساس وأُنشئت مسودة إعداد جديدة.', baselineChangeRequired: 'عُدلت الكمية وأُنشئت مسودة جديدة. لبدء التنفيذ سابقًا، يجب نشرها عبر طلب تغيير كميات.', baselineReasonRequired: 'اكتب سببًا للتعديل لا يقل عن 10 أحرف.', baselineBelowExecuted: 'لا يمكن خفض خط الأساس عن الكمية المسلمة أو المركبة أو المعتمدة.', baselineStale: 'تغير سجل المدارس أو خط الأساس. أعد التحميل ثم حاول مجددًا.', baselineRefreshRequired: 'هذا الإصدار أقدم من سجل المدارس. ابدأ مسودة جديدة واحفظها قبل تعديل الكميات.', baselineManagedElsewhere: 'هذا المشروع يستخدم الآن التحكم بالكميات من مساحة تنفيذ المدارس.', baselineDraftFailed: 'تغيرت كمية السجل، لكن تعذر إنشاء المسودة الجديدة. أعد التحميل ثم ابدأ مسودة جديدة واحفظها.',
  },
};

function DerivedTarget({ label, value, detail, lang }) {
  return (
    <div className="project-derived-target" aria-label={`${label}: ${value}`}>
      <span>{label}</span>
      <output><strong>{new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(value || 0))}</strong><small>{detail}</small></output>
    </div>
  );
}

export default function ProjectConfigurationPanel({ projectId, role, systemAuthorities = [], lang = 'en', catalogAreas: providedCatalogAreas }) {
  const ui = copy[lang] || copy.en;
  const isAdmin = role === 'admin';
  const isSystemOwner = isAdmin && systemAuthorities.includes('system_owner');
  const [state, dispatch] = useReducer(reducer, initialState);
  const [sitePage, setSitePage] = useState(1);
  const [baselineReason, setBaselineReason] = useState('');
  const load = useCallback(async (signal, id) => {
    const [configuration, versions, workspace] = await Promise.all([
      coreRepository.projects.getConfiguration(id, {}, { signal }),
      coreRepository.projects.listVersions(id, { page: 1, pageSize: 100 }, { signal }),
      providedCatalogAreas ? Promise.resolve({ areas: providedCatalogAreas }) : coreRepository.projects.getWorkspace(id, { signal }),
    ]);
    return { configuration, versions, workspace };
  }, [providedCatalogAreas]);
  const query = useProjectQuery(load, [projectId]);

  useEffect(() => {
    if (!query.data) return;
    const { configuration, versions, workspace } = query.data;
    dispatch({ type: 'loaded', payload: buildLoadedState(configuration, versions, workspace?.areas || []) });
  }, [query.data]);

  const payload = useMemo(() => state.draft ? draftPayload(state.draft) : null, [state.draft]);
  const draftStatus = state.draft?.status || 'draft';
  const isConflict = state.status === 'conflict';
  const baselineSourceCurrent = Number(state.draft?.sourceRevision) === Number(state.draft?.projectSourceRevision);
  const siteTotalPages = Math.max(1, Math.ceil((state.draft?.siteTargets.length || 0) / PAGE_SIZE));
  const visibleSiteTargets = (state.draft?.siteTargets || []).slice((sitePage - 1) * PAGE_SIZE, sitePage * PAGE_SIZE);

  const isLocked = ['published', 'superseded', 'rejected'].includes(draftStatus);
  const ensureEditableDraft = () => {
    if (isLocked) dispatch({ type: 'startDraft' });
  };

  const editDraftField = (field, value) => {
    ensureEditableDraft();
    dispatch({ type: 'edited', patch: { [field]: value } });
  };
  const editCollection = (field, key, patch) => {
    editDraftField(field, state.draft[field].map((item) => stableKey(item, field) === key ? { ...item, ...patch } : item));
  };
  const editCatalogCollection = (field, index, patch) => {
    dispatch({ type: 'catalogEdited', patch: { [field]: state.catalog[field].map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item) } });
  };

  const runDraftCommand = async (kind, operation) => {
    dispatch({ type: 'busy', value: kind });
    try {
      const result = await operation();
      dispatch({ type: 'message', message: result });
    } catch (error) {
      await handleCommandError(error, state.draft, projectId, dispatch, ui);
    }
  };

  const saveCatalog = async () => {
    dispatch({ type: 'busy', value: 'catalog' });
    try {
      const result = await coreRepository.projects.saveCatalog(projectId, {
        expectedCatalogVersion: state.catalog.catalogVersion,
        areas: state.catalog.areas,
        equipmentTypes: state.catalog.equipmentTypes,
      }, commandKey());
      const authoritative = await coreRepository.projects.getConfiguration(projectId, {}, {});
      const catalog = normalizeSavedCatalog(result, authoritative, state.catalog);
      dispatch({ type: 'catalogSaved', catalog, draft: remapAndCompleteDraft(state.draft, catalog), message: ui.catalogSaved });
    } catch (error) {
      const status = Number(error?.response?.status || 0);
      dispatch({ type: 'failed', message: status === 409 ? ui.catalogConflict : errorMessage(error) });
    }
  };

  const adjustBaseline = async (target, delta) => {
    const reason = baselineReason.trim();
    if (reason.length < 10) {
      dispatch({ type: 'failed', message: ui.baselineReasonRequired });
      return;
    }
    const nextUnits = Number(target.baselineUnits) + delta;
    if (!Number.isSafeInteger(nextUnits) || nextUnits < 0) return;
    const school = siteLabel(target, lang);
    const confirmation = ui.confirmBaseline
      .replace('{school}', school)
      .replace('{before}', String(target.baselineUnits))
      .replace('{after}', String(nextUnits));
    if (!window.confirm(confirmation)) return;

    dispatch({ type: 'busy', value: `baseline:${target.siteId}:${target.equipmentTypeId}` });
    let adjustment = null;
    try {
      adjustment = await coreRepository.projects.adjustBaseline(projectId, {
        siteId: target.siteId,
        equipmentTypeId: target.equipmentTypeId,
        expectedSourceRevision: state.draft.projectSourceRevision,
        expectedBaselineUnits: Number(target.baselineUnits),
        newBaselineUnits: nextUnits,
        reason,
      }, commandKey());

      const nextDraft = {
        ...state.draft,
        configurationVersionId: null,
        expectedVersion: 0,
        sourceRevision: Number(adjustment.sourceRevision),
        reason,
        impactSummary: `${school}: ${target.baselineUnits} → ${nextUnits}`,
        status: 'draft',
      };
      const saved = await coreRepository.projects.saveDraft(projectId, draftPayload(nextDraft));
      await query.reload();
      setBaselineReason('');
      dispatch({ type: 'draftCommandApplied', result: saved });
      dispatch({ type: 'message', message: adjustment.requiresChangeRequest ? ui.baselineChangeRequired : ui.baselineAdjusted });
    } catch (error) {
      if (adjustment) {
        await query.reload();
        dispatch({ type: 'failed', message: ui.baselineDraftFailed });
      } else {
        dispatch({ type: 'failed', message: baselineErrorMessage(error, ui) });
      }
    }
  };

  if (query.loading && !state.draft) return <section className="project-configuration-panel project-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'} role="status">{ui.loading}</section>;
  if (query.error && !state.draft) return <section className="project-configuration-panel project-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'}><p role="alert">{errorMessage(query.error)}</p><button type="button" onClick={query.reload}>{ui.retry}</button></section>;
  if (!state.draft || !state.catalog) return null;

  return (
    <section className="project-configuration-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="project-panel project-configuration-header"><div><h2>{ui.title}</h2><p>{ui.subtitle}</p></div><span>{ui.inactiveHint}</span></header>
      {state.error ? <p className="project-configuration-alert" role="alert">{state.error}</p> : null}
      {state.message ? <p className="project-configuration-message" role="status">{state.message}</p> : null}
      {isConflict && state.serverVersion?.status === 'draft' ? <div className="project-configuration-actions"><button type="button" onClick={() => { if (window.confirm(ui.confirmRebase)) dispatch({ type: 'rebase', serverVersion: state.serverVersion }); }}>{ui.rebase}</button></div> : null}
      {isLocked ? <p className="project-configuration-notice" role="status">{ui.lockedNotice.replace('{status}', draftStatus)}</p> : null}

      {isAdmin ? <CatalogEditor catalog={state.catalog} edit={editCatalogCollection} ui={ui} onAdd={(field) => dispatch({ type: 'catalogEdited', patch: { [field]: [...state.catalog[field], field === 'areas' ? blankArea() : blankEquipment()] } })} /> : <p className="project-configuration-notice" role="status">{ui.adminOnlyCatalog}</p>}
      {isAdmin ? <div className="project-configuration-actions"><button type="button" disabled={Boolean(state.busy)} onClick={saveCatalog}>{ui.saveCatalog}</button></div> : null}

      <div className="project-panel project-configuration-editor">
        <label><span>{ui.reason}</span><input name="reason" maxLength="1000" value={state.draft.reason} onChange={(event) => editDraftField('reason', event.target.value)} /></label>
        <h3 id="areas">{ui.areas}</h3>
        <div className="project-configuration-grid">
          {state.draft.areas.map((area) => <article key={area.projectAreaId} className="project-configuration-row">
            <strong>{area.name}</strong><small>{area.code}</small>
            <label>{ui.status}<select value={area.status} onChange={(event) => editCollection('areas', area.projectAreaId, { status: event.target.value })}><option value="active">active</option><option value="inactive">inactive</option><option value="on_hold">on_hold</option></select></label>
            <label>{ui.teams}<input type="number" min="0" value={area.teamCount} onChange={(event) => editCollection('areas', area.projectAreaId, { teamCount: numberValue(event) })} /></label>
            <label>{ui.capacity}<input type="number" min="0" value={area.dailyCapacity} onChange={(event) => editCollection('areas', area.projectAreaId, { dailyCapacity: numberValue(event) })} /></label>
            <label>{ui.start}<input type="date" value={area.startDate || ''} onChange={(event) => editCollection('areas', area.projectAreaId, { startDate: event.target.value })} /></label>
            <label>{ui.targetDate}<input type="date" value={area.targetDate || ''} onChange={(event) => editCollection('areas', area.projectAreaId, { targetDate: event.target.value })} /></label>
          </article>)}
        </div>

        <h3 id="targets">{ui.targets}</h3>
        <p className="project-derived-hint">{ui.derivedHint} {ui.overlapHint}</p>
        <div className="project-configuration-grid">
          {state.draft.targets.map((target) => <article className="project-configuration-row" key={`${target.projectAreaId}:${target.equipmentTypeId}`}>
            <strong>{labelForTarget(target, state.draft, lang)}</strong><small>{targetAreaCode(target, state.draft)} · {targetEquipmentCode(target, state.draft)}</small>
            <DerivedTarget label={ui.units} value={target.targetUnits} detail={ui.devicesFromRegistry} lang={lang} />
            <DerivedTarget label={ui.schools} value={target.targetSchools} detail={ui.schoolsWithThisEquipment} lang={lang} />
            <label>{ui.productivity}<input type="number" min="0" value={target.unitsPerTeamDay} onChange={(event) => editCollection('targets', stableKey(target, 'targets'), { unitsPerTeamDay: numberValue(event) })} /></label>
            <label>{ui.risk}<input type="number" min="0" value={target.riskBufferPercent} onChange={(event) => editCollection('targets', stableKey(target, 'targets'), { riskBufferPercent: numberValue(event) })} /></label>
          </article>)}
        </div>

        <h3 id="siteTargets">{ui.sites}</h3>
        {isSystemOwner ? <section className="project-baseline-control" aria-label={ui.baselineControl}>
          <div><strong>{ui.baselineControl}</strong><p>{baselineSourceCurrent ? ui.baselineControlHint : ui.baselineRefreshRequired}</p></div>
          <label><span>{ui.baselineReason}</span><textarea disabled={!baselineSourceCurrent} maxLength="1000" placeholder={ui.baselineReasonPlaceholder} value={baselineReason} onChange={(event) => setBaselineReason(event.target.value)} /></label>
        </section> : null}
        <div className="project-configuration-grid project-site-target-list">
          {visibleSiteTargets.map((target) => <article className="project-configuration-row project-long-row" key={`${target.siteId}:${target.equipmentTypeId}`}>
            <strong>{siteLabel(target, lang)}</strong><small>{targetAreaCode(target, state.draft)} · {targetEquipmentCode(target, state.draft)}</small>
            <DerivedTarget label={ui.baseline} value={target.baselineUnits} detail={ui.devicesFromRegistry} lang={lang} />
            {isSystemOwner && baselineSourceCurrent ? <div className="project-baseline-stepper">
              <button aria-label={`${ui.decreaseBaseline} - ${siteLabel(target, lang)}`} type="button" disabled={Boolean(state.busy) || Number(target.baselineUnits) <= 0} onClick={() => void adjustBaseline(target, -1)}>−</button>
              <output>{new Intl.NumberFormat(lang === 'ar' ? 'ar-SA' : 'en-US').format(Number(target.baselineUnits || 0))}</output>
              <button aria-label={`${ui.increaseBaseline} - ${siteLabel(target, lang)}`} type="button" disabled={Boolean(state.busy)} onClick={() => void adjustBaseline(target, 1)}>+</button>
            </div> : null}
          </article>)}
        </div>
        <div className="project-configuration-pagination"><button type="button" disabled={sitePage <= 1} onClick={() => setSitePage((page) => page - 1)}>{ui.previous}</button><span>{ui.page} {sitePage} {ui.of} {siteTotalPages}</span><button type="button" disabled={sitePage >= siteTotalPages} onClick={() => setSitePage((page) => page + 1)}>{ui.next}</button></div>
      </div>

      {state.validation ? <ValidationResult validation={state.validation} ui={ui} /> : null}
      {state.comparison ? <Comparison comparison={state.comparison} ui={ui} /> : null}

      <div className="project-configuration-actions project-panel">
        {draftStatus === 'draft' ? <>
          <button type="button" disabled={Boolean(state.busy) || isConflict} onClick={() => runDraftCommand('validate', async () => { const result = await coreRepository.projects.validateDraft(projectId, payload); dispatch({ type: 'validation', validation: result, message: result.valid ? ui.valid : '' }); return result.valid ? ui.valid : ''; })}>{ui.validate}</button>
          <button type="button" disabled={Boolean(state.busy) || isConflict} onClick={() => runDraftCommand('save', async () => { assertStableIds(payload); const result = await coreRepository.projects.saveDraft(projectId, payload); dispatch({ type: 'draftCommandApplied', result }); return ui.saved; })}>{ui.saveDraft}</button>
          <button type="button" disabled={Boolean(state.busy) || isConflict || !state.draft.configurationVersionId} onClick={() => runDraftCommand('propose', async () => { const result = await coreRepository.projects.proposeDraft(projectId, { configurationVersionId: state.draft.configurationVersionId, expectedVersion: state.draft.expectedVersion }); dispatch({ type: 'draftCommandApplied', result }); return ui.proposed; })}>{ui.propose}</button>
        </> : null}
        {isAdmin && draftStatus === 'proposed' ? <button type="button" disabled={Boolean(state.busy)} onClick={() => { if (window.confirm(ui.confirmPublish)) void runDraftCommand('publish', async () => { const result = await coreRepository.projects.publishVersion(projectId, { configurationVersionId: state.draft.configurationVersionId, expectedVersion: state.draft.expectedVersion }, commandKey()); dispatch({ type: 'draftCommandApplied', result }); return ui.publishedMessage; }); }}>{ui.publish}</button> : null}
        {isLocked ? <button type="button" disabled={Boolean(state.busy)} onClick={() => { if (window.confirm(ui.confirmStartDraft)) dispatch({ type: 'startDraft' }); }}>{ui.startDraft}</button> : null}
      </div>

      <VersionHistory versions={state.versions} ui={ui} />
    </section>
  );
}

function CatalogEditor({ catalog, edit, onAdd, ui }) {
  return <section className="project-panel project-catalog-editor"><h3>{ui.catalog}</h3><div className="project-configuration-toolbar"><button type="button" onClick={() => onAdd('areas')}>{ui.addArea}</button><button type="button" onClick={() => onAdd('equipmentTypes')}>{ui.addType}</button></div>
    <h4>{ui.areas}</h4><div className="project-configuration-grid">{catalog.areas.map((area, index) => <article className="project-configuration-row" key={area.projectAreaId || `new-area-${index}`}>
      <small>{area.projectAreaId ? `#${area.projectAreaId}` : ui.addArea}</small><label>{ui.code}<input value={area.code} maxLength="80" onChange={(event) => edit('areas', index, { code: event.target.value })} /></label><label>{ui.name}<input value={area.name} maxLength="160" onChange={(event) => edit('areas', index, { name: event.target.value })} /></label><label>{ui.status}<select value={area.status} onChange={(event) => edit('areas', index, { status: event.target.value })}><option value="active">active</option><option value="on_hold">on_hold</option><option value="canceled">canceled</option></select></label><label>{ui.start}<input type="date" value={area.startDate || ''} onChange={(event) => edit('areas', index, { startDate: event.target.value })} /></label><label>{ui.targetDate}<input type="date" value={area.targetDate || ''} onChange={(event) => edit('areas', index, { targetDate: event.target.value })} /></label><label>{ui.teams}<input type="number" min="0" value={area.teamCount} onChange={(event) => edit('areas', index, { teamCount: numberValue(event) })} /></label><label>{ui.parallelGroup}<input value={area.parallelGroupCode || ''} maxLength="40" onChange={(event) => edit('areas', index, { parallelGroupCode: event.target.value })} /></label><label>{ui.order}<input type="number" min="0" value={area.sortOrder} onChange={(event) => edit('areas', index, { sortOrder: numberValue(event) })} /></label>
    </article>)}</div>
    <h4>{ui.equipment}</h4><div className="project-configuration-grid">{catalog.equipmentTypes.map((type, index) => <article className="project-configuration-row" key={type.equipmentTypeId || `new-type-${index}`}>
      <small>{type.equipmentTypeId ? `#${type.equipmentTypeId}` : ui.addType}</small><label>{ui.code}<input value={type.code} maxLength="80" onChange={(event) => edit('equipmentTypes', index, { code: event.target.value })} /></label><label>{ui.nameAr}<input value={type.nameAr} maxLength="160" onChange={(event) => edit('equipmentTypes', index, { nameAr: event.target.value })} /></label><label>{ui.nameEn}<input value={type.nameEn} maxLength="160" onChange={(event) => edit('equipmentTypes', index, { nameEn: event.target.value })} /></label><label>{ui.unit}<input value={type.unitName} maxLength="40" onChange={(event) => edit('equipmentTypes', index, { unitName: event.target.value })} /></label><label>{ui.status}<select value={type.status} onChange={(event) => edit('equipmentTypes', index, { status: event.target.value })}><option value="active">active</option><option value="inactive">inactive</option></select></label><label>{ui.order}<input type="number" min="0" value={type.sortOrder} onChange={(event) => edit('equipmentTypes', index, { sortOrder: numberValue(event) })} /></label>
    </article>)}</div>
  </section>;
}

function ValidationResult({ validation, ui }) {
  return <section className="project-panel project-validation-result"><h3>{ui.issues}</h3>{validation.valid ? <p>{ui.valid}</p> : <ul>{(validation.issues || []).map((issue, index) => <li key={`${issue.code}-${index}`}><a href={`#${String(issue.path || 'configuration').replace(/[^a-z0-9_-]/gi, '-')}`}>{issue.message || issue.code}</a></li>)}</ul>}</section>;
}

function Comparison({ comparison, ui }) {
  return <section className="project-configuration-comparison" aria-label={`${ui.before} ${ui.after}`}><article className="project-panel"><h3>{ui.before}</h3><pre>{comparisonText(comparison.before)}</pre></article><article className="project-panel"><h3>{ui.after}</h3><pre>{comparisonText(comparison.after)}</pre></article><article className="project-panel project-comparison-delta"><h3>{ui.changes}</h3><pre>{JSON.stringify(comparisonDelta(comparison.before, comparison.after), null, 2)}</pre></article></section>;
}

function VersionHistory({ versions, ui }) {
  return <section className="project-panel project-version-history"><h3>{ui.history}</h3>{versions.length ? <div className="project-table-wrap"><table className="project-plan-table"><thead><tr><th>{ui.version}</th><th>{ui.status}</th><th>{ui.reason}</th></tr></thead><tbody>{versions.map((version) => <tr key={version.id}><td>#{version.versionNumber}</td><td>{version.status === 'published' ? ui.published : capitalize(version.status)}</td><td>{version.reason || '—'}</td></tr>)}</tbody></table></div> : <p>{ui.noVersions}</p>}</section>;
}

function buildLoadedState(configuration, versionsResult, catalogAreas) {
  const catalog = {
    catalogVersion: Number(configuration.project?.catalogVersion || 1),
    areas: normalizeCatalogAreas(catalogAreas, configuration.areas),
    equipmentTypes: (configuration.equipmentTypes || []).map((item) => ({ ...item })),
  };
  return { draft: completeDraft(configuration, catalog), catalog, versions: versionsResult.versions || [], pagination: versionsResult.pagination || null, validation: null, comparison: null, serverVersion: null };
}

function completeDraft(configuration, catalog) {
  const version = configuration.configuration;
  const usableCatalogAreas = catalog.areas.filter((item) => !['inactive', 'canceled'].includes(item.status));
  const usableAreaIds = new Set(usableCatalogAreas.map((item) => Number(item.projectAreaId)).filter(Boolean));
  const usableAreaCodes = new Set(usableCatalogAreas.map((item) => String(item.code || '').trim().toLowerCase()).filter(Boolean));
  const configuredAreas = configuration.areas?.length ? configuration.areas : usableCatalogAreas.map(catalogAreaToSnapshot);
  const filteredAreas = configuredAreas.filter((item) => {
    const id = Number(item.projectAreaId || item.id);
    const code = String(item.code || '').trim().toLowerCase();
    return !['inactive', 'canceled'].includes(item.status) && ((id && usableAreaIds.has(id)) || (!id && usableAreaCodes.has(code)));
  });
  const draft = {
    configurationVersionId: version?.id || null,
    expectedVersion: Number(version?.version || 0),
    sourceRevision: Number(version?.sourceRevision ?? configuration.project?.source_revision ?? configuration.project?.sourceRevision ?? 0),
    projectSourceRevision: Number(configuration.project?.source_revision ?? configuration.project?.sourceRevision ?? version?.sourceRevision ?? 0),
    reason: version?.reason || '', impactSummary: version?.impactSummary || '', status: version?.status || 'draft',
    areas: filteredAreas.map((item) => ({ ...item, dailyCapacity: Number(item.dailyCapacity || 0), changeStatus: item.changeStatus || 'unchanged' })),
    equipmentTypes: catalog.equipmentTypes.map((item) => ({ ...item })), targets: (configuration.targets || []).map((item) => ({ ...item })), siteTargets: (configuration.siteTargets || []).map((item) => ({ ...item })),
  };
  return remapAndCompleteDraft(draft, catalog);
}

function remapAndCompleteDraft(draft, catalog) {
  const usableCatalog = catalog.areas.filter((item) => !['inactive', 'canceled'].includes(item.status));
  const usableIds = new Set(usableCatalog.map((item) => Number(item.projectAreaId)).filter(Boolean));
  const areaIds = new Map(catalog.areas.map((item) => [item.code.trim().toLowerCase(), item.projectAreaId]));
  const typeIds = new Map(catalog.equipmentTypes.map((item) => [item.code.trim().toLowerCase(), item.equipmentTypeId]));
  const areas = draft.areas.map((item) => ({ ...item, projectAreaId: usableIds.has(Number(item.projectAreaId)) ? item.projectAreaId : areaIds.get(String(item.code || '').trim().toLowerCase()) })).filter((item) => item.projectAreaId && usableIds.has(Number(item.projectAreaId)) && !['inactive', 'canceled'].includes(item.status));
  for (const catalogArea of usableCatalog) if (!areas.some((item) => item.projectAreaId === catalogArea.projectAreaId)) areas.push(catalogAreaToSnapshot(catalogArea));
  const equipmentTypes = catalog.equipmentTypes.map((item) => ({ ...item, equipmentTypeId: item.equipmentTypeId || typeIds.get(item.code.trim().toLowerCase()) }));
  const activeAreas = areas.filter((item) => item.status !== 'inactive' && item.status !== 'canceled');
  const activeTypes = equipmentTypes.filter((item) => item.status === 'active');
  const targets = draft.targets.map((item) => ({ ...item, equipmentTypeId: item.equipmentTypeId || typeIds.get(String(item.equipmentTypeCode || '').trim().toLowerCase()) })).filter((item) => item.projectAreaId && usableIds.has(Number(item.projectAreaId)) && item.equipmentTypeId);
  for (const area of activeAreas) for (const type of activeTypes) if (!targets.some((item) => item.projectAreaId === area.projectAreaId && item.equipmentTypeId === type.equipmentTypeId)) targets.push({ projectAreaId: area.projectAreaId, equipmentTypeId: type.equipmentTypeId, targetUnits: 0, targetSchools: 0, unitsPerTeamDay: 0, riskBufferPercent: 0, scheduleConstraints: {} });
  const siteTargets = draft.siteTargets.map((item) => ({ ...item, equipmentTypeId: item.equipmentTypeId || typeIds.get(String(item.equipmentTypeCode || '').trim().toLowerCase()) })).filter((item) => item.projectAreaId && usableIds.has(Number(item.projectAreaId)));
  const sites = new Map(siteTargets.map((item) => [item.siteId, item]));
  for (const site of sites.values()) for (const type of activeTypes) if (!siteTargets.some((item) => item.siteId === site.siteId && item.equipmentTypeId === type.equipmentTypeId)) siteTargets.push({ projectAreaId: site.projectAreaId, siteId: site.siteId, equipmentTypeId: type.equipmentTypeId, baselineUnits: 0, sourceRevision: site.sourceRevision, sourceImportId: site.sourceImportId, sourcePresenceStatus: site.sourcePresenceStatus || 'present' });
  return { ...draft, areas, equipmentTypes, targets, siteTargets };
}

function normalizeCatalogAreas(catalogAreas, fallback) {
  const rows = catalogAreas?.length ? catalogAreas : fallback || [];
  return rows.map((item) => ({ projectAreaId: Number(item.projectAreaId || item.id) || null, code: item.code || '', name: item.name || '', status: item.status || 'active', startDate: item.startDate || item.plannedStartDate || '', targetDate: item.targetDate || item.targetCompletionDate || '', teamCount: Number(item.teamCount ?? item.allocatedTeamCount ?? 0), parallelGroupCode: item.parallelGroupCode || '', sortOrder: Number(item.sortOrder || 0) }));
}

function normalizeSavedCatalog(result, authoritative, previous) {
  return { catalogVersion: Number(result.catalogVersion || authoritative.project?.catalogVersion || previous.catalogVersion), areas: normalizeCatalogAreas(result.areas || previous.areas), equipmentTypes: (result.equipmentTypes || authoritative.equipmentTypes || previous.equipmentTypes).map((item) => ({ ...item })) };
}

function upsertVersion(versions, result, draft) {
  const id = Number(result.configurationVersionId || draft.configurationVersionId);
  if (!id) return versions;
  const next = {
    id,
    versionNumber: Number(result.versionNumber || 0),
    status: result.status || draft.status,
    version: Number(result.version ?? draft.expectedVersion),
    reason: draft.reason,
  };
  const existing = versions.find((item) => Number(item.id) === id);
  if (existing) return versions.map((item) => Number(item.id) === id ? { ...item, ...next, versionNumber: next.versionNumber || item.versionNumber } : item);
  return [next, ...versions];
}

function draftPayload(draft) {
  return { configurationVersionId: draft.configurationVersionId, expectedVersion: draft.expectedVersion, sourceRevision: draft.sourceRevision, reason: draft.reason, impactSummary: draft.impactSummary, areas: draft.areas, equipmentTypes: draft.equipmentTypes, targets: draft.targets, siteTargets: draft.siteTargets };
}

async function handleCommandError(error, localDraft, projectId, dispatch, ui) {
  if (Number(error?.response?.status || 0) !== 409) { dispatch({ type: 'failed', message: errorMessage(error) }); return; }
  try {
    const current = await coreRepository.projects.getConfiguration(projectId, {}, {});
    const baseVersionId = localDraft.configurationVersionId;
    const targetVersionId = current.configuration?.id;
    const comparison = baseVersionId && targetVersionId && Number(baseVersionId) !== Number(targetVersionId)
      ? await coreRepository.projects.compareVersions(projectId, { baseVersionId, targetVersionId }, {})
      : { before: { version: { id: baseVersionId }, areas: localDraft.areas, targets: localDraft.targets, siteTargets: localDraft.siteTargets }, after: { version: current.configuration, areas: current.areas, targets: current.targets, siteTargets: current.siteTargets } };
    dispatch({ type: 'conflict', comparison, serverVersion: current.configuration, message: ui.conflict });
  } catch (_reloadError) {
    dispatch({ type: 'conflict', comparison: { before: localDraft, after: {} }, serverVersion: null, message: ui.conflict });
  }
}

function assertStableIds(payload) {
  if (payload.areas.some((item) => !positiveId(item.projectAreaId)) || payload.equipmentTypes.some((item) => !positiveId(item.equipmentTypeId))) throw new Error('Save the catalog to allocate stable IDs before saving the draft.');
}
function stableKey(item, field) { return field === 'areas' ? item.projectAreaId : field === 'targets' ? `${item.projectAreaId}:${item.equipmentTypeId}` : `${item.siteId}:${item.equipmentTypeId}`; }
function blankArea() { return { projectAreaId: null, code: '', name: '', status: 'active', startDate: '', targetDate: '', teamCount: 0, parallelGroupCode: '', sortOrder: 0 }; }
function blankEquipment() { return { equipmentTypeId: null, code: '', nameAr: '', nameEn: '', unitName: 'unit', status: 'active', sortOrder: 0 }; }
function catalogAreaToSnapshot(area) { return { ...area, projectAreaId: area.projectAreaId, dailyCapacity: 0, changeStatus: 'added' }; }
function numberValue(event) { return Number(event.target.value || 0); }
function positiveId(value) { return Number.isInteger(Number(value)) && Number(value) > 0; }
function commandKey() { return window.crypto?.randomUUID?.() || `project-${Date.now()}-${Math.random().toString(16).slice(2)}`; }
function errorMessage(error) { return error?.response?.data?.message || error?.message || 'Unable to process project configuration.'; }
function baselineErrorMessage(error, ui) {
  const code = String(error?.response?.data?.code || error?.code || '');
  if (code === 'PROJECT_BASELINE_BELOW_EXECUTED_QUANTITY') return ui.baselineBelowExecuted;
  if (code === 'PROJECT_SOURCE_REVISION_CONFLICT' || code === 'PROJECT_BASELINE_VERSION_CONFLICT' || code === 'PROJECT_CONFIGURATION_VERSION_CONFLICT') return ui.baselineStale;
  if (code === 'PROJECT_BASELINE_MANAGED_BY_SCHOOL_OPERATIONS') return ui.baselineManagedElsewhere;
  return errorMessage(error);
}
function capitalize(value) { const text = String(value || ''); return text ? `${text[0].toUpperCase()}${text.slice(1)}` : '—'; }
function comparisonText(value) {
  const targets = value?.targets || [];
  const siteTargets = value?.siteTargets || [];
  return JSON.stringify({
    version: value?.version?.versionNumber || value?.version?.id || '—',
    areaCount: value?.areas?.length || 0,
    targetCount: targets.length,
    targetUnits: targets.reduce((total, item) => total + Number(item.targetUnits || 0), 0),
    targetSchools: targets.reduce((total, item) => total + Number(item.targetSchools || 0), 0),
    schoolTargetCount: siteTargets.length,
    baselineUnits: siteTargets.reduce((total, item) => total + Number(item.baselineUnits || 0), 0),
  }, null, 2);
}
function comparisonDelta(before = {}, after = {}) {
  const key = (item) => `${item.projectAreaId}:${item.equipmentTypeId}`;
  const previous = new Map((before?.targets || []).map((item) => [key(item), item]));
  const next = new Map((after?.targets || []).map((item) => [key(item), item]));
  const changes = [];
  for (const targetKey of new Set([...previous.keys(), ...next.keys()])) {
    const left = previous.get(targetKey);
    const right = next.get(targetKey);
    const leftValues = [Number(left?.targetUnits || 0), Number(left?.targetSchools || 0), Number(left?.unitsPerTeamDay || 0), Number(left?.riskBufferPercent || 0)];
    const rightValues = [Number(right?.targetUnits || 0), Number(right?.targetSchools || 0), Number(right?.unitsPerTeamDay || 0), Number(right?.riskBufferPercent || 0)];
    if (!left || !right || leftValues.some((value, index) => value !== rightValues[index])) {
      changes.push({ key: targetKey, before: left ? { targetUnits: leftValues[0], targetSchools: leftValues[1], unitsPerTeamDay: leftValues[2], riskBufferPercent: leftValues[3] } : null, after: right ? { targetUnits: rightValues[0], targetSchools: rightValues[1], unitsPerTeamDay: rightValues[2], riskBufferPercent: rightValues[3] } : null });
    }
  }
  return { changes: changes.slice(0, 100), omittedChanges: Math.max(0, changes.length - 100) };
}
function equipmentName(draft, id, lang) { const type = draft.equipmentTypes.find((item) => item.equipmentTypeId === id); return lang === 'ar' ? type?.nameAr || type?.code : type?.nameEn || type?.code; }
function targetEquipmentCode(target, draft) { return draft.equipmentTypes.find((item) => item.equipmentTypeId === target.equipmentTypeId)?.code || 'equipment'; }
function targetAreaCode(target, draft) { return draft.areas.find((item) => item.projectAreaId === target.projectAreaId)?.code || 'area'; }
function labelForTarget(target, draft, lang) { const area = draft.areas.find((item) => item.projectAreaId === target.projectAreaId); return `${area?.name || 'Area'} · ${equipmentName(draft, target.equipmentTypeId, lang)}`; }
function siteLabel(target, lang) {
  const semanticName = lang === 'ar' ? target.siteNameAr || target.siteName || target.siteNameEn : target.siteNameEn || target.siteName || target.siteNameAr;
  if (semanticName && target.siteCode) return `${semanticName} · ${target.siteCode}`;
  return semanticName || target.siteCode || (lang === 'ar' ? 'مدرسة غير معروفة' : 'Unknown school');
}
