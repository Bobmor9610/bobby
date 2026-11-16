import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FiActivity, FiPower, FiSave } from 'react-icons/fi';
import coreRepository from '../../../repositories/coreRepository';
import {
  assignmentDecisionOptionKeys,
  defaultAssignmentSettings,
  legacyEngineOptionKeys,
  normalizeAssignmentSettings,
} from '../../../utils/assignmentSettings';

const copyByLanguage = {
  ar: {
    title: 'إعدادات محرك التعيين',
    hint: 'تشغيل المحرك وطريقة تشغيله. حفظ الإعدادات منفصل عن السياسات، ولا يشغّل التعيين بمجرد الحفظ.',
    enabled: 'حالة التعيين التلقائي',
    on: 'مفعل',
    off: 'متوقف',
    turnOn: 'تشغيل التعيين',
    turnOff: 'إيقاف التعيين',
    updatedAt: 'آخر تحديث',
    never: 'لم يُحدّث',
    executionMode: 'طريقة التشغيل',
    executionManual: 'يدوي من لوحة تعيين الطلبات',
    executionVps: 'تلقائي عبر VPS',
    interval: 'الفاصل بين دورات VPS',
    minutes: 'دقيقة',
    dateRange: 'نطاق التاريخ',
    dateToday: 'اليوم فقط',
    dateTodayTomorrow: 'اليوم والغد',
    legacyTitle: 'خيارات المحرك القديم',
    legacyPolicyModeHint: 'وضع السياسات مفعّل: هذه الخيارات لا تؤثر في القرار، وتبقى لمسار الرجوع إلى المحرك القديم فقط. القرار تحدده «سياسات المناطق».',
    legacyHint: 'المحرك القديم هو المسار الفعّال حالياً. بعد تفعيل وضع السياسات تحدد «سياسات المناطق» القرار.',
    mode: 'طريقة التعيين',
    modeExcelCode: 'كود الإكسل فقط',
    modeExcelThenCoverage: 'كود الإكسل ثم مدن فرق التركيب',
    modeCoverageOnly: 'مدن فرق التركيب فقط',
    strictness: 'درجة الصرامة',
    strictConservative: 'محافظ',
    strictBalanced: 'متوازن',
    strictAggressive: 'هجومي',
    options: {
      smartCoverageEnabled: 'تحسين الاختيار بالتغطية الذكية للأحياء',
      respectAreaAvailability: 'احترام توفر المنطقة',
      respectTeamAvailability: 'احترام حالة توفر الفريق',
      respectDailyCapacity: 'احترام السعة اليومية للمكيفات',
      allowOverCapacityFallback: 'السماح بتجاوز السعة عند عدم وجود بديل',
      reviewUncertainMatches: 'تحويل الحالات غير المؤكدة للمراجعة',
      runOnNewOrders: 'التشغيل فور وصول طلبات جديدة',
    },
    save: 'حفظ إعدادات التعيين',
    saving: 'جارٍ الحفظ...',
    saved: 'تم حفظ إعدادات التعيين.',
    saveError: 'تعذر حفظ إعدادات التعيين.',
    staleConflict: 'غيّر مستخدم آخر الإعدادات قبل حفظك. عُرضت القيم الحالية؛ راجعها ثم احفظ مجددًا.',
    loadError: 'تعذر تحميل إعدادات التعيين.',
    retry: 'إعادة المحاولة',
  },
  en: {
    title: 'Assignment engine settings',
    hint: 'Turn the engine on and choose how it runs. Settings are saved separately from policies and never run assignment by themselves.',
    enabled: 'Automatic assignment',
    on: 'Enabled',
    off: 'Disabled',
    turnOn: 'Turn on assignment',
    turnOff: 'Turn off assignment',
    updatedAt: 'Last updated',
    never: 'Never',
    executionMode: 'Execution mode',
    executionManual: 'Manual from the assignments board',
    executionVps: 'Automatic on VPS',
    interval: 'VPS run interval',
    minutes: 'minutes',
    dateRange: 'Date range',
    dateToday: 'Today only',
    dateTodayTomorrow: 'Today and tomorrow',
    legacyTitle: 'Legacy engine options',
    legacyPolicyModeHint: 'Policy mode is on: these options do not affect decisions and remain only for the legacy rollback path. Area policies decide.',
    legacyHint: 'The legacy engine is the active path today. Once policy mode is on, area policies decide.',
    mode: 'Assignment mode',
    modeExcelCode: 'Excel code only',
    modeExcelThenCoverage: 'Excel code, then installation team cities',
    modeCoverageOnly: 'Installation team cities only',
    strictness: 'Strictness',
    strictConservative: 'Conservative',
    strictBalanced: 'Balanced',
    strictAggressive: 'Aggressive',
    options: {
      smartCoverageEnabled: 'Improve ranking with smart district coverage',
      respectAreaAvailability: 'Respect area availability',
      respectTeamAvailability: 'Respect team availability status',
      respectDailyCapacity: 'Respect daily AC capacity',
      allowOverCapacityFallback: 'Allow over-capacity fallback',
      reviewUncertainMatches: 'Review uncertain matches',
      runOnNewOrders: 'Run when new orders arrive',
    },
    save: 'Save assignment settings',
    saving: 'Saving...',
    saved: 'Assignment settings saved.',
    saveError: 'Unable to save assignment settings.',
    staleConflict: 'Another user changed these settings first. The current values are shown; review them and save again.',
    loadError: 'Could not load assignment settings.',
    retry: 'Retry',
  },
};

export const getAssignmentSettingsCopy = (lang = 'ar') => copyByLanguage[lang] || copyByLanguage.en;

const engineOptionKeys = assignmentDecisionOptionKeys.filter((key) => !legacyEngineOptionKeys.includes(key));

export default function AssignmentSettingsPanel({ lang = 'ar', onSaved }) {
  const copy = getAssignmentSettingsCopy(lang);
  const locale = lang === 'ar' ? 'ar-SA' : 'en-US';
  const [settings, setSettings] = useState(defaultAssignmentSettings);
  const [loadState, setLoadState] = useState({ loading: true, error: null });
  const [saving, setSaving] = useState(false);
  const [policyModeEnabled, setPolicyModeEnabled] = useState(false);

  const load = useCallback(async () => {
    setLoadState({ loading: true, error: null });
    try {
      const data = await coreRepository.operations.getAssignmentSettings();
      setSettings(normalizeAssignmentSettings(data?.assignmentSettings || {}));
      setPolicyModeEnabled(data?.assignmentEngine?.policyModeEnabled === true);
      setLoadState({ loading: false, error: null });
    } catch (error) {
      setLoadState({ loading: false, error });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const setField = (key, value) => setSettings((current) => ({ ...current, [key]: value }));

  const save = async (nextSettings = settings) => {
    setSaving(true);
    try {
      const { expectedUpdatedAt: _ignored, ...payload } = nextSettings;
      const data = await coreRepository.operations.updateAssignmentSettings({
        ...payload,
        ...(settings.updatedAt ? { expectedUpdatedAt: settings.updatedAt } : {}),
      });
      const saved = normalizeAssignmentSettings(data?.assignmentSettings || nextSettings);
      setSettings(saved);
      toast.success(copy.saved);
      onSaved?.(saved);
    } catch (error) {
      if (error?.response?.status === 409 && error?.response?.data?.code === 'STALE_ASSIGNMENT_SETTINGS') {
        // Another session saved first: show the current values instead of overwriting them.
        setSettings(normalizeAssignmentSettings(error.response.data.assignmentSettings || {}));
        toast.error(copy.staleConflict);
      } else {
        toast.error(error?.response?.data?.message || error?.message || copy.saveError);
      }
    } finally {
      setSaving(false);
    }
  };

  const toggle = (enabled) => {
    const nextSettings = { ...settings, enabled: Boolean(enabled) };
    setSettings(nextSettings);
    save(nextSettings);
  };

  const formatDateTime = (value) => (value ? new Date(value).toLocaleString(locale) : copy.never);

  if (loadState.error) {
    return (
      <div className="technician-order-alert" role="alert">
        {copy.loadError}
        <button className="btn-light" onClick={load} type="button">{copy.retry}</button>
      </div>
    );
  }

  return (
    <section className="panel admin-settings-assignment-panel assignment-settings-panel" aria-busy={loadState.loading}>
      <div className="panel-header">
        <div>
          <h3>{copy.title}</h3>
          <p>{copy.hint}</p>
        </div>
        <div className={`admin-settings-assignment-state ${settings.enabled ? 'enabled' : 'disabled'}`}>
          <FiPower aria-hidden="true" />
          <span>{copy.enabled}</span>
          <strong>{settings.enabled ? copy.on : copy.off}</strong>
          <small>{copy.updatedAt}: {formatDateTime(settings.updatedAt)}</small>
        </div>
      </div>
      <div className="admin-settings-assignment-actions">
        <button className="btn-secondary" disabled={saving || loadState.loading || settings.enabled} onClick={() => toggle(true)} type="button">
          <FiPower aria-hidden="true" />
          {saving && !settings.enabled ? copy.saving : copy.turnOn}
        </button>
        <button className="btn-danger" disabled={saving || loadState.loading || !settings.enabled} onClick={() => toggle(false)} type="button">
          <FiPower aria-hidden="true" />
          {saving && settings.enabled ? copy.saving : copy.turnOff}
        </button>
      </div>
      <div className="admin-settings-field-grid">
        <label className="admin-settings-field">
          <span>{copy.executionMode}</span>
          <select className="input" value={settings.executionMode} onChange={(event) => setField('executionMode', event.target.value)}>
            <option value="manual">{copy.executionManual}</option>
            <option value="vps_automatic">{copy.executionVps}</option>
          </select>
        </label>
        <label className="admin-settings-field">
          <span>{copy.interval}</span>
          <select
            className="input"
            disabled={settings.executionMode !== 'vps_automatic'}
            value={settings.automationIntervalMinutes}
            onChange={(event) => setField('automationIntervalMinutes', Number(event.target.value))}
          >
            {[5, 10, 15, 30, 60, 120].map((minutes) => (
              <option key={minutes} value={minutes}>{minutes} {copy.minutes}</option>
            ))}
          </select>
        </label>
        <label className="admin-settings-field">
          <span>{copy.dateRange}</span>
          <select className="input" value={settings.dateRange} onChange={(event) => setField('dateRange', event.target.value)}>
            <option value="today">{copy.dateToday}</option>
            <option value="today_tomorrow">{copy.dateTodayTomorrow}</option>
          </select>
        </label>
      </div>
      <div className="admin-settings-assignment-options">
        {engineOptionKeys.map((key) => (
          <label className={`admin-settings-assignment-option ${settings[key] ? 'active' : ''}`} key={key}>
            <input checked={Boolean(settings[key])} onChange={(event) => setField(key, event.target.checked)} type="checkbox" />
            <span>{copy.options[key]}</span>
          </label>
        ))}
      </div>

      <fieldset className={`assignment-legacy-options${policyModeEnabled ? ' is-inactive' : ''}`}>
        <legend>{copy.legacyTitle}</legend>
        <p className="muted">{policyModeEnabled ? copy.legacyPolicyModeHint : copy.legacyHint}</p>
        <div className="admin-settings-field-grid">
          <label className="admin-settings-field">
            <span>{copy.mode}</span>
            <select className="input" value={settings.mode} onChange={(event) => setField('mode', event.target.value)}>
              <option value="excel_code">{copy.modeExcelCode}</option>
              <option value="excel_then_coverage">{copy.modeExcelThenCoverage}</option>
              <option value="coverage_only">{copy.modeCoverageOnly}</option>
            </select>
          </label>
          <label className="admin-settings-field">
            <span>{copy.strictness}</span>
            <select className="input" value={settings.strictness} onChange={(event) => setField('strictness', event.target.value)}>
              <option value="conservative">{copy.strictConservative}</option>
              <option value="balanced">{copy.strictBalanced}</option>
              <option value="aggressive">{copy.strictAggressive}</option>
            </select>
          </label>
        </div>
        <div className="admin-settings-assignment-options">
          {legacyEngineOptionKeys.map((key) => (
            <label className={`admin-settings-assignment-option ${settings[key] ? 'active' : ''}`} key={key}>
              <input checked={Boolean(settings[key])} onChange={(event) => setField(key, event.target.checked)} type="checkbox" />
              <span>{copy.options[key]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <button className="btn-primary" disabled={saving || loadState.loading} onClick={() => save()} type="button">
        <FiSave aria-hidden="true" />
        {saving ? copy.saving : copy.save}
      </button>
    </section>
  );
}

const runCopy = {
  ar: {
    title: 'سجل التشغيل',
    legacyHint: 'المحرك القديم هو المسار الفعّال: يُعرض آخر دورة سجّلها.',
    policyHint: 'وضع السياسات مفعّل: تُعرض آخر 20 دورة من سجل التشغيل الدائم، وتُحسب الأعداد من الصفحات المثبتة فقط.',
    last: 'آخر دورة تلقائية',
    statuses: { never: 'لم تعمل بعد', running: 'قيد التشغيل', success: 'نجحت', partial: 'نجاح جزئي', failed: 'فشلت', skipped: 'تم تخطيها', active: 'قيد التشغيل', completed: 'اكتملت' },
    triggers: { interval: 'دورية', new_orders: 'طلبات جديدة' },
    scanned: 'تم فحصها',
    assigned: 'تم تعيينها',
    reviewed: 'للمراجعة',
    pages: 'صفحات',
    conflicts: 'صفحات متعارضة',
    period: 'النطاق',
    started: 'البدء',
    emptyRuns: 'لا توجد دورات مسجلة بعد.',
    loadError: 'تعذر تحميل سجل التشغيل.',
    retry: 'إعادة المحاولة',
  },
  en: {
    title: 'Run log',
    legacyHint: 'The legacy engine is the active path: its last recorded run is shown.',
    policyHint: 'Policy mode is on: the last 20 runs from the durable run log are shown; counts come from committed pages only.',
    last: 'Last automatic run',
    statuses: { never: 'Not run yet', running: 'Running', success: 'Succeeded', partial: 'Partially succeeded', failed: 'Failed', skipped: 'Skipped', active: 'Running', completed: 'Completed' },
    triggers: { interval: 'Interval', new_orders: 'New orders' },
    scanned: 'Scanned',
    assigned: 'Assigned',
    reviewed: 'Review',
    pages: 'Pages',
    conflicts: 'Conflicted pages',
    period: 'Scope',
    started: 'Started',
    emptyRuns: 'No runs recorded yet.',
    loadError: 'Could not load the run log.',
    retry: 'Retry',
  },
};

export function AssignmentRunLogPanel({ lang = 'ar' }) {
  const copy = runCopy[lang] || runCopy.en;
  const locale = lang === 'ar' ? 'ar-SA' : 'en-US';
  const [state, setState] = useState({ settings: null, policyMode: false, runs: [], error: null });

  const load = useCallback(async () => {
    setState({ settings: null, policyMode: false, runs: [], error: null });
    try {
      const data = await coreRepository.operations.getAssignmentSettings();
      const policyMode = data?.assignmentEngine?.policyModeEnabled === true;
      const runs = policyMode ? (await coreRepository.operations.getAssignmentRuns()).runs : [];
      setState({ settings: normalizeAssignmentSettings(data?.assignmentSettings || {}), policyMode, runs, error: null });
    } catch (error) {
      setState({ settings: null, policyMode: false, runs: [], error });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (state.error) {
    return (
      <div className="technician-order-alert" role="alert">
        {copy.loadError}
        <button className="btn-light" onClick={load} type="button">{copy.retry}</button>
      </div>
    );
  }

  const formatNumber = (value) => Number(value || 0).toLocaleString(locale);
  const formatDateTime = (value) => (value ? new Date(value).toLocaleString(locale) : '—');
  const settings = state.settings || defaultAssignmentSettings;
  const status = String(settings.lastAutomaticRunStatus || 'never');
  const summary = settings.lastAutomaticRunSummary;
  return (
    <section className="panel assignment-run-log" aria-busy={!state.settings}>
      <div className="panel-header">
        <div>
          <h3>{copy.title}</h3>
          <p>{state.policyMode ? copy.policyHint : copy.legacyHint}</p>
        </div>
      </div>
      {state.policyMode ? (
        state.runs.length ? (
          <div className="assignment-run-list">
            {state.runs.map((run) => (
              <article className={`admin-settings-assignment-run ${run.status}`} key={run.id}>
                <FiActivity aria-hidden="true" />
                <div>
                  <span>{copy.triggers[run.trigger] || run.trigger} · {copy.period}: {run.dateFrom} → {run.dateTo}</span>
                  <strong>{copy.statuses[run.status] || run.status}</strong>
                  <small>{copy.started}: {formatDateTime(run.createdAt)}</small>
                </div>
                <div className="admin-settings-assignment-run-summary">
                  <span>{copy.scanned}: {formatNumber(run.scannedCount)}</span>
                  <span>{copy.assigned}: {formatNumber(run.assignedCount)}</span>
                  <span>{copy.reviewed}: {formatNumber(run.reviewCount)}</span>
                  <span>{copy.pages}: {formatNumber(run.pageCount)}</span>
                  {run.conflictPages ? <span>{copy.conflicts}: {formatNumber(run.conflictPages)}</span> : null}
                </div>
                {run.lastError ? <small className="error-text">{run.lastError}</small> : null}
              </article>
            ))}
          </div>
        ) : (
          <div className="tech-empty-state">{copy.emptyRuns}</div>
        )
      ) : (
        <div className={`admin-settings-assignment-run ${status}`}>
          <FiActivity aria-hidden="true" />
          <div>
            <span>{copy.last}</span>
            <strong>{copy.statuses[status] || copy.statuses.never}</strong>
            <small>{settings.lastAutomaticRunAt ? formatDateTime(settings.lastAutomaticRunAt) : copy.statuses.never}</small>
          </div>
          {summary ? (
            <div className="admin-settings-assignment-run-summary">
              <span>{copy.scanned}: {formatNumber(summary.scannedCount)}</span>
              <span>{copy.assigned}: {formatNumber(summary.assignedCount)}</span>
            </div>
          ) : null}
          {settings.lastAutomaticRunError ? <small className="error-text">{settings.lastAutomaticRunError}</small> : null}
        </div>
      )}
    </section>
  );
}
