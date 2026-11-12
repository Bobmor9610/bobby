import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { FiEdit2, FiPlus, FiRefreshCw, FiSave, FiTrash2, FiX } from 'react-icons/fi';
import coreRepository from '../../../repositories/coreRepository';
import {
  buildPolicyDraft,
  createEmptyPolicyDraft,
  createManagerLink,
  describeManagerCapacity,
  draftToSaveCommand,
  isPolicyDraftDirty,
  validatePolicyDraft,
} from '../../../utils/assignmentPolicies';

const copyByLanguage = {
  ar: {
    title: 'سياسات المناطق',
    hint: 'لكل منطقة مدير واحد أو عدة مديرين، ولكل مدير حد يومي للطلبات وحد للأجهزة. الحدود صلبة: الصفر يعني عدم السماح، والحقل الفارغ لا يُقبل.',
    capacityDate: 'تاريخ عرض الأحمال',
    refresh: 'تحديث',
    newPolicy: 'سياسة جديدة',
    empty: 'لا توجد سياسات بعد.',
    loadError: 'تعذر تحميل السياسات.',
    retry: 'إعادة المحاولة',
    engineState: 'حالة المحرك',
    engineOff: 'وضع السياسات متوقف: الحفظ يجهّز السياسات فقط، والمحرك القديم ما زال المسار الفعّال.',
    engineOn: 'وضع السياسات مفعّل.',
    writesOff: 'كتابة الإسناد بالسياسات متوقفة.',
    previewNote: 'المعاينة لا تحجز السعة، والحفظ لا يشغّل التعيين.',
    incomplete: '{count} طلب مسند ببيانات ناقصة (تاريخ أو كمية أو مدينة) لا يدخل في الأحمال.',
    allDistricts: 'كل الأحياء',
    enabled: 'مفعّلة',
    disabled: 'متوقفة',
    edit: 'تعديل',
    city: 'المدينة',
    chooseCity: 'اختر المدينة',
    district: 'الحي (اختياري)',
    validFrom: 'تبدأ من',
    validTo: 'تنتهي في',
    standing: 'مستمرة حتى الإيقاف',
    policyEnabled: 'تفعيل السياسة',
    strategy: 'طريقة التوزيع',
    strategies: { balanced: 'توزيع متوازن بحسب نسبة الاستخدام اليومية', priority: 'ترتيب أولوية صريح للمديرين' },
    excelMode: 'كود الإكسل',
    excelModes: { disabled: 'معطّل', prefer: 'تفضيل عند المطابقة', match_only: 'مطابقة فقط' },
    unmatchedAction: 'عند غياب مطابقة الكود',
    unmatchedActions: { review: 'تحويل للمراجعة', area_pool: 'الترشيح من مديري المنطقة' },
    managers: 'مديرو المنطقة',
    addManager: 'إضافة مدير',
    chooseManager: 'اختر مديراً',
    notCovering: 'لا يغطي هذه المدينة',
    remove: 'إزالة',
    linkEnabled: 'الإسناد له مفعّل',
    areaOrders: 'حد الطلبات في المنطقة',
    areaDevices: 'حد الأجهزة في المنطقة',
    priority: 'الأولوية (الأقل أولاً)',
    globalOrders: 'السقف اليومي للطلبات (كل المناطق)',
    globalDevices: 'السقف اليومي للأجهزة (كل المناطق)',
    used: 'المستخدم',
    remaining: 'المتبقي',
    overLimit: 'تجاوز الحد الحالي',
    orders: 'طلبات',
    devices: 'أجهزة',
    areaLoad: 'في المنطقة',
    globalLoad: 'الإجمالي',
    reason: 'سبب التعديل (يُحفظ في السجل)',
    save: 'حفظ السياسة',
    saving: 'جارٍ الحفظ...',
    cancel: 'إلغاء',
    discardConfirm: 'لديك تغييرات غير محفوظة. هل تريد تجاهلها؟',
    saved: 'تم حفظ السياسة.',
    saveError: 'تعذر حفظ السياسة.',
    errors: {
      required: 'حقل مطلوب.',
      beforeStart: 'تاريخ النهاية قبل البداية.',
      enabledRequired: 'السياسة المفعّلة تحتاج مديراً مفعّلاً واحداً على الأقل.',
      limit: 'أدخل رقماً صحيحاً (الصفر يعني عدم السماح).',
      notCovering: 'هذا المدير لا يغطي المدينة؛ اختياره لا يوسّع تغطيته.',
      trim: 'أزل المسافات من بداية الحي ونهايته.',
    },
    serverErrors: {
      ASSIGNMENT_POLICY_VERSION_CONFLICT: 'عدّل شخص آخر السياسات. حدّث الصفحة ثم أعد التعديل.',
      ASSIGNMENT_POLICY_OVERLAP: 'توجد سياسة مفعّلة لنفس المنطقة في فترة متداخلة.',
      MANAGER_NOT_COVERING_CITY: 'مدير مفعّل لا يغطي المدينة.',
      ASSIGNMENT_POLICY_MANAGER_INVALID: 'يجب أن يكون كل مدير مديراً رئيسياً فعّالاً.',
      ASSIGNMENT_POLICY_MANAGER_REQUIRED: 'السياسة المفعّلة تحتاج مديراً مفعّلاً.',
      ASSIGNMENT_POLICY_CITY_INVALID: 'المدينة غير معتمدة أو غير فعّالة.',
      ASSIGNMENT_POLICY_LIMITS_REQUIRED: 'أدخل السقف اليومي لكل مدير.',
      ASSIGNMENT_ACCESS_DENIED: 'لا تملك صلاحية تعديل السياسات.',
    },
  },
  en: {
    title: 'Area policies',
    hint: 'Each area has one or more managers, each with a daily order limit and a daily device limit. Limits are hard: zero means not allowed, and an empty field is rejected.',
    capacityDate: 'Load date',
    refresh: 'Refresh',
    newPolicy: 'New policy',
    empty: 'No policies yet.',
    loadError: 'Could not load policies.',
    retry: 'Retry',
    engineState: 'Engine state',
    engineOff: 'Policy mode is off: saving only prepares policies; the legacy engine is still the active path.',
    engineOn: 'Policy mode is on.',
    writesOff: 'Policy assignment writes are off.',
    previewNote: 'Previews do not reserve capacity, and saving does not run assignment.',
    incomplete: '{count} assigned order(s) with missing date, quantity, or city are not counted in the loads.',
    allDistricts: 'All districts',
    enabled: 'Enabled',
    disabled: 'Disabled',
    edit: 'Edit',
    city: 'City',
    chooseCity: 'Choose a city',
    district: 'District (optional)',
    validFrom: 'Starts',
    validTo: 'Ends',
    standing: 'Until turned off',
    policyEnabled: 'Enable policy',
    strategy: 'Distribution',
    strategies: { balanced: 'Balanced by daily utilization', priority: 'Explicit manager priority' },
    excelMode: 'Excel code',
    excelModes: { disabled: 'Disabled', prefer: 'Prefer when matched', match_only: 'Match only' },
    unmatchedAction: 'When the code does not match',
    unmatchedActions: { review: 'Send to review', area_pool: 'Choose from area managers' },
    managers: 'Area managers',
    addManager: 'Add manager',
    chooseManager: 'Choose a manager',
    notCovering: 'does not cover this city',
    remove: 'Remove',
    linkEnabled: 'Assign to this manager',
    areaOrders: 'Area order limit',
    areaDevices: 'Area device limit',
    priority: 'Priority (lowest first)',
    globalOrders: 'Daily order cap (all areas)',
    globalDevices: 'Daily device cap (all areas)',
    used: 'Used',
    remaining: 'Remaining',
    overLimit: 'Over the current limit',
    orders: 'orders',
    devices: 'devices',
    areaLoad: 'In this area',
    globalLoad: 'Total',
    reason: 'Reason for the change (kept in the log)',
    save: 'Save policy',
    saving: 'Saving...',
    cancel: 'Cancel',
    discardConfirm: 'You have unsaved changes. Discard them?',
    saved: 'Policy saved.',
    saveError: 'Could not save the policy.',
    errors: {
      required: 'Required.',
      beforeStart: 'The end date is before the start date.',
      enabledRequired: 'An enabled policy needs at least one enabled manager.',
      limit: 'Enter a whole number (zero means not allowed).',
      notCovering: 'This manager does not cover the city; choosing them does not widen coverage.',
      trim: 'Remove leading and trailing spaces from the district.',
    },
    serverErrors: {
      ASSIGNMENT_POLICY_VERSION_CONFLICT: 'Someone else changed the policies. Refresh, then redo your edit.',
      ASSIGNMENT_POLICY_OVERLAP: 'An enabled policy already covers this area in an overlapping period.',
      MANAGER_NOT_COVERING_CITY: 'An enabled manager does not cover the city.',
      ASSIGNMENT_POLICY_MANAGER_INVALID: 'Every manager must be an active top-level manager.',
      ASSIGNMENT_POLICY_MANAGER_REQUIRED: 'An enabled policy needs an enabled manager.',
      ASSIGNMENT_POLICY_CITY_INVALID: 'The city is not an active catalog city.',
      ASSIGNMENT_POLICY_LIMITS_REQUIRED: 'Enter the daily cap for every manager.',
      ASSIGNMENT_ACCESS_DENIED: 'You are not allowed to change policies.',
    },
  },
};

export const getAssignmentPoliciesCopy = (lang = 'ar') => copyByLanguage[lang] || copyByLanguage.en;

function CapacityLine({ copy, label, value }) {
  const over = (value.remainingOrders != null && value.remainingOrders < 0) || (value.remainingDevices != null && value.remainingDevices < 0);
  const remaining = (number) => (number == null ? '—' : number);
  return (
    <span className={`assignment-capacity-line${over ? ' is-over' : ''}`}>
      <strong>{label}:</strong>{' '}
      {copy.used} {value.usedOrders} {copy.orders} / {value.usedDevices} {copy.devices} · {copy.remaining}{' '}
      {remaining(value.remainingOrders)} {copy.orders} / {remaining(value.remainingDevices)} {copy.devices}
      {over ? <em> — {copy.overLimit}</em> : null}
    </span>
  );
}

function FieldError({ copy, code }) {
  return code ? <small className="error-text" role="alert">{copy.errors[code] || code}</small> : null;
}

function PolicyEditor({ copy, data, draft, errors, lang, onCancel, onChange, onSave, reason, saving, serverError, setReason }) {
  const cityName = (code) => {
    const city = data.cities.find((item) => item.code === code);
    return city ? (lang === 'ar' ? city.nameAr || city.nameEn : city.nameEn || city.nameAr) || code : code;
  };
  const loadsById = new Map(data.capacity.loads.map((load) => [Number(load.managerId), load]));
  const linkedIds = new Set(draft.managers.map((link) => link.managerId));
  const available = data.managers.filter((manager) => !linkedIds.has(manager.id));
  const update = (patch) => onChange({ ...draft, ...patch });
  const updateLink = (managerId, patch) => update({
    managers: draft.managers.map((link) => (link.managerId === managerId ? { ...link, ...patch } : link)),
  });
  const addManager = (managerId) => {
    if (!managerId) return;
    update({ managers: [...draft.managers, createManagerLink(managerId, data.managerLimits, draft.managers.length)] });
  };

  return (
    <form className="assignment-policy-editor" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
      {serverError ? <div className="technician-order-alert" role="alert">{serverError}</div> : null}
      <div className="admin-settings-field-grid">
        <label className="admin-settings-field">
          <span>{copy.city}</span>
          <select className="input" disabled={!draft.isNew} value={draft.cityCode} onChange={(event) => update({ cityCode: event.target.value })}>
            <option value="">{copy.chooseCity}</option>
            {data.cities.map((city) => <option key={city.code} value={city.code}>{cityName(city.code)}</option>)}
          </select>
          <FieldError copy={copy} code={errors.cityCode} />
        </label>
        <label className="admin-settings-field">
          <span>{copy.district}</span>
          <input className="input" disabled={!draft.isNew} placeholder={copy.allDistricts} value={draft.districtKey} onChange={(event) => update({ districtKey: event.target.value })} />
          <FieldError copy={copy} code={errors.districtKey} />
        </label>
        <label className="admin-settings-field">
          <span>{copy.validFrom}</span>
          <input className="input" type="date" value={draft.validFrom} onChange={(event) => update({ validFrom: event.target.value })} />
          <FieldError copy={copy} code={errors.validFrom} />
        </label>
        <label className="admin-settings-field">
          <span>{copy.validTo}</span>
          <input className="input" type="date" value={draft.validTo} onChange={(event) => update({ validTo: event.target.value })} />
          <FieldError copy={copy} code={errors.validTo} />
        </label>
        <label className="admin-settings-field">
          <span>{copy.strategy}</span>
          <select className="input" value={draft.strategy} onChange={(event) => update({ strategy: event.target.value })}>
            {Object.entries(copy.strategies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="admin-settings-field">
          <span>{copy.excelMode}</span>
          <select className="input" value={draft.excelMode} onChange={(event) => update({ excelMode: event.target.value })}>
            {Object.entries(copy.excelModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="admin-settings-field">
          <span>{copy.unmatchedAction}</span>
          <select className="input" disabled={draft.excelMode === 'disabled'} value={draft.unmatchedAction} onChange={(event) => update({ unmatchedAction: event.target.value })}>
            {Object.entries(copy.unmatchedActions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="admin-settings-assignment-option">
          <input checked={draft.enabled} onChange={(event) => update({ enabled: event.target.checked })} type="checkbox" />
          <span>{copy.policyEnabled}</span>
        </label>
      </div>

      <fieldset className="assignment-policy-managers">
        <legend>{copy.managers}</legend>
        <FieldError copy={copy} code={errors.managers} />
        {draft.managers.map((link) => {
          const manager = data.managers.find((item) => item.id === link.managerId);
          const capacity = describeManagerCapacity(link, loadsById.get(link.managerId), draft);
          const fieldError = (key) => errors[`manager.${link.managerId}.${key}`];
          const number = (key, label, max) => (
            <label className="admin-settings-field">
              <span>{label}</span>
              <input className="input" inputMode="numeric" max={max} min={0} type="number" value={link[key]} onChange={(event) => updateLink(link.managerId, { [key]: event.target.value })} />
              <FieldError copy={copy} code={fieldError(key)} />
            </label>
          );
          return (
            <article className="assignment-policy-manager" key={link.managerId}>
              <header>
                <strong>{manager?.name || `#${link.managerId}`}</strong>
                <label className="admin-settings-assignment-option">
                  <input checked={link.enabled} onChange={(event) => updateLink(link.managerId, { enabled: event.target.checked })} type="checkbox" />
                  <span>{copy.linkEnabled}</span>
                </label>
                <button aria-label={`${copy.remove} ${manager?.name || link.managerId}`} className="btn-light" onClick={() => update({ managers: draft.managers.filter((item) => item.managerId !== link.managerId) })} type="button">
                  <FiTrash2 aria-hidden="true" /> {copy.remove}
                </button>
              </header>
              <FieldError copy={copy} code={fieldError('coverage')} />
              <div className="admin-settings-field-grid">
                {number('dailyOrders', copy.areaOrders, 10000)}
                {number('dailyDevices', copy.areaDevices, 100000)}
                {draft.strategy === 'priority' ? number('priority', copy.priority, 1000) : null}
                {number('globalDailyOrders', copy.globalOrders, 10000)}
                {number('globalDailyDevices', copy.globalDevices, 100000)}
              </div>
              <div className="assignment-policy-capacity">
                <CapacityLine copy={copy} label={copy.areaLoad} value={capacity.area} />
                <CapacityLine copy={copy} label={copy.globalLoad} value={capacity.global} />
              </div>
            </article>
          );
        })}
        <label className="admin-settings-field">
          <span>{copy.addManager}</span>
          <select className="input" value="" onChange={(event) => addManager(Number(event.target.value))}>
            <option value="">{copy.chooseManager}</option>
            {available.map((manager) => {
              const covers = !draft.cityCode || manager.coverageCityCodes.includes(draft.cityCode);
              return (
                <option disabled={!covers} key={manager.id} value={manager.id}>
                  {manager.name}{covers ? '' : ` — ${copy.notCovering}`}
                </option>
              );
            })}
          </select>
        </label>
      </fieldset>

      <label className="admin-settings-field">
        <span>{copy.reason}</span>
        <textarea className="input" maxLength={500} rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
        <FieldError copy={copy} code={errors.reason} />
      </label>
      <div className="admin-settings-assignment-actions">
        <button className="btn-primary" disabled={saving} type="submit">
          <FiSave aria-hidden="true" /> {saving ? copy.saving : copy.save}
        </button>
        <button className="btn-light" disabled={saving} onClick={onCancel} type="button">
          <FiX aria-hidden="true" /> {copy.cancel}
        </button>
      </div>
    </form>
  );
}

export default function AssignmentPoliciesPanel({ initialDate, lang = 'ar', onLoaded, onDirtyChange }) {
  const copy = getAssignmentPoliciesCopy(lang);
  const [date, setDate] = useState(initialDate);
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const [editing, setEditing] = useState(null);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setState((current) => ({ ...current, loading: true, error: null }));
    try {
      const data = await coreRepository.operations.getAssignmentPolicies(date);
      setState({ data, loading: false, error: null });
      onLoaded?.(data);
    } catch (error) {
      setState((current) => ({ ...current, loading: false, error }));
    }
  }, [date, onLoaded]);

  useEffect(() => {
    load();
  }, [load]);

  const dirty = Boolean(editing) && (isPolicyDraftDirty(editing.draft, editing.original) || reason.trim() !== '');

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const startEditing = (draft) => {
    if (dirty && !window.confirm(copy.discardConfirm)) return;
    setEditing({ draft, original: draft });
    setReason('');
    setErrors({});
    setServerError('');
  };

  const cancelEditing = () => {
    if (dirty && !window.confirm(copy.discardConfirm)) return;
    setEditing(null);
    setErrors({});
    setServerError('');
  };

  const save = async () => {
    const nextErrors = validatePolicyDraft(editing.draft, { reason, managers: state.data.managers });
    setErrors(nextErrors);
    setServerError('');
    if (Object.keys(nextErrors).length) return;
    setSaving(true);
    try {
      await coreRepository.operations.saveAssignmentPolicy(draftToSaveCommand(editing.draft, { expectedVersion: state.data.version, reason }));
      toast.success(copy.saved);
      setEditing(null);
      setReason('');
      await load();
    } catch (error) {
      const code = error?.response?.data?.code;
      setServerError(copy.serverErrors[code] || error?.response?.data?.message || copy.saveError);
    } finally {
      setSaving(false);
    }
  };

  const data = state.data;
  const managerName = useMemo(() => {
    const names = new Map((data?.managers || []).map((manager) => [manager.id, manager.name]));
    return (id) => names.get(Number(id)) || `#${id}`;
  }, [data]);

  if (state.error && !data) {
    return (
      <div className="technician-order-alert" role="alert">
        {copy.loadError}
        <button className="btn-light" onClick={load} type="button">{copy.retry}</button>
      </div>
    );
  }

  return (
    <section className="panel assignment-policies-panel" aria-busy={state.loading}>
      <div className="panel-header">
        <div>
          <h3>{copy.title}</h3>
          <p>{copy.hint}</p>
        </div>
        <div className="assignment-policies-toolbar">
          <label className="admin-settings-field">
            <span>{copy.capacityDate}</span>
            <input className="input" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
          <button className="btn-light" disabled={state.loading} onClick={load} type="button">
            <FiRefreshCw aria-hidden="true" /> {copy.refresh}
          </button>
          <button className="btn-primary" disabled={!data || Boolean(editing)} onClick={() => startEditing(createEmptyPolicyDraft({ validFrom: date, validTo: date }))} type="button">
            <FiPlus aria-hidden="true" /> {copy.newPolicy}
          </button>
        </div>
      </div>

      {data ? (
        <div className="assignment-policies-notes" role="status">
          <strong>{copy.engineState}:</strong>{' '}
          {data.engine.httpEnabled ? copy.engineOn : copy.engineOff}
          {data.engine.httpEnabled && !data.engine.writesEnabled ? ` ${copy.writesOff}` : ''}{' '}
          {copy.previewNote}
          {data.capacity.incompleteCount ? <p className="muted">{copy.incomplete.replace('{count}', data.capacity.incompleteCount)}</p> : null}
        </div>
      ) : null}

      {editing && data ? (
        <PolicyEditor
          copy={copy}
          data={data}
          draft={editing.draft}
          errors={errors}
          lang={lang}
          onCancel={cancelEditing}
          onChange={(draft) => setEditing((current) => ({ ...current, draft }))}
          onSave={save}
          reason={reason}
          saving={saving}
          serverError={serverError}
          setReason={setReason}
        />
      ) : null}

      {data && !data.policies.length && !editing ? <div className="tech-empty-state">{copy.empty}</div> : null}

      <div className="assignment-policy-list">
        {(data?.policies || []).map((policy) => {
          const city = data.cities.find((item) => item.code === policy.city_code);
          const cityLabel = city ? (lang === 'ar' ? city.nameAr || city.nameEn : city.nameEn || city.nameAr) : policy.city_code;
          return (
            <article className={`assignment-policy-card${policy.enabled ? ' is-enabled' : ''}`} key={policy.policy_key}>
              <header>
                <strong>{cityLabel} · {policy.district_key || copy.allDistricts}</strong>
                <span className={`status-badge ${policy.enabled ? 'success' : 'pending'}`}>{policy.enabled ? copy.enabled : copy.disabled}</span>
              </header>
              <p className="muted">
                {String(policy.valid_from).slice(0, 10)} → {String(policy.valid_to).slice(0, 4) >= '2099' ? copy.standing : String(policy.valid_to).slice(0, 10)} · {copy.strategies[policy.strategy]} · {copy.excelMode}: {copy.excelModes[policy.excel_mode]}
              </p>
              <ul>
                {(policy.managers || []).map((manager) => (
                  <li key={manager.manager_id}>
                    {managerName(manager.manager_id)} — {manager.enabled ? copy.enabled : copy.disabled} · {manager.daily_orders} {copy.orders} / {manager.daily_devices} {copy.devices}
                  </li>
                ))}
              </ul>
              <button className="btn-light" disabled={Boolean(editing)} onClick={() => startEditing(buildPolicyDraft(policy, data.managerLimits))} type="button">
                <FiEdit2 aria-hidden="true" /> {copy.edit}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
