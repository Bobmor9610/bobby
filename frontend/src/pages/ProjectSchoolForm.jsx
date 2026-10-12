import React, { useCallback, useEffect, useMemo, useState } from 'react';
import coreRepository from '../repositories/coreRepository';

const copy = {
  ar: {
    createTitle: 'إضافة مدرسة', editTitle: 'تعديل بيانات المدرسة', basic: 'البيانات الأساسية', location: 'الموقع',
    contacts: 'جهات الاتصال', quantities: 'الكميات', name: 'اسم المدرسة', siteCode: 'الرقم الوزاري',
    siteCodeHint: 'اتركه فارغاً ليُعطى رقماً مؤقتاً يمكن تعديله لاحقاً', area: 'المنطقة', city: 'المدينة',
    noCity: 'بدون مدينة', office: 'مكتب التعليم', address: 'العنوان', latitude: 'خط العرض', longitude: 'خط الطول',
    checkMap: 'التحقق على الخريطة', contactName: 'مسؤول المدرسة', contactPhone: 'جوال مسؤول المدرسة',
    engineerName: 'المهندس', engineerPhone: 'جوال المهندس', supervisorName: 'المشرف', supervisorPhone: 'جوال المشرف',
    guardName: 'الحارس', guardPhone: 'جوال الحارس', notes: 'ملاحظات', installed: 'المنفّذ: {n} (الحد الأدنى)',
    reason: 'سبب التعديل', reasonHint: 'مطلوب عند الإضافة أو تغيير الكميات (10 أحرف على الأقل)', save: 'حفظ',
    saving: 'جارٍ الحفظ...', cancel: 'إلغاء', loading: 'جارٍ التحميل...', provisional: 'رقم مؤقت',
    deactivate: 'تعطيل المدرسة', reactivate: 'إعادة تفعيل المدرسة', statusReason: 'سبب التعطيل أو إعادة التفعيل',
    hasExecutionHint: 'لا يمكن تعطيل مدرسة مسندة لفريق أو فيها تسليم أو تركيب.', reload: 'إعادة التحميل',
    nothingChanged: 'لا توجد تغييرات للحفظ.', loadFailed: 'تعذر تحميل بيانات المدرسة.', saveFailed: 'تعذر الحفظ. حاول مرة أخرى.',
    errors: {
      PROJECT_SCHOOL_REASON_REQUIRED: 'اكتب سبباً من 10 أحرف على الأقل.',
      PROJECT_SCHOOL_NAME_REQUIRED: 'اسم المدرسة مطلوب.',
      PROJECT_SCHOOL_AREA_INVALID: 'اختر المنطقة.',
      PROJECT_SCHOOL_CITY_INVALID: 'المدينة لا تتبع هذه المنطقة.',
      PROJECT_SCHOOL_LOCATION_INVALID: 'أدخل خط العرض وخط الطول معاً وبقيم صحيحة.',
      PROJECT_SCHOOL_PHONE_INVALID: 'رقم الجوال غير صحيح.',
      PROJECT_SCHOOL_CODE_DUPLICATE: 'الرقم الوزاري مستخدم لمدرسة أخرى في المشروع.',
      PROJECT_SCHOOL_QUANTITY_BELOW_EXECUTED: 'لا يمكن أن تقل الكمية عن المنفّذ فعلياً.',
      PROJECT_SCHOOL_QUANTITIES_INVALID: 'الكميات غير صحيحة.',
      PROJECT_SCHOOL_HAS_EXECUTION: 'لا يمكن تعطيل مدرسة فيها تسليم أو تركيب.',
      PROJECT_SCHOOL_ASSIGNED: 'لا يمكن تعطيل مدرسة مسندة لفريق.',
      PROJECT_SCHOOL_VERSION_CONFLICT: 'عدّل شخص آخر هذه المدرسة. أعد التحميل ثم كرر التعديل.',
      PROJECT_SCHOOL_CONFIGURATION_DRIFT: 'يوجد استيراد Excel غير منشور. انشر إعدادات المشروع أولاً.',
      PROJECT_SCHOOL_ACCESS_DENIED: 'لا تملك صلاحية هذا الإجراء.',
    },
  },
  en: {
    createTitle: 'Add school', editTitle: 'Edit school details', basic: 'Basic details', location: 'Location',
    contacts: 'Contacts', quantities: 'Quantities', name: 'School name', siteCode: 'Ministry code',
    siteCodeHint: 'Leave empty to assign a provisional code you can change later', area: 'Area', city: 'City',
    noCity: 'No city', office: 'Education office', address: 'Address', latitude: 'Latitude', longitude: 'Longitude',
    checkMap: 'Check on map', contactName: 'School contact', contactPhone: 'School contact phone',
    engineerName: 'Engineer', engineerPhone: 'Engineer phone', supervisorName: 'Supervisor', supervisorPhone: 'Supervisor phone',
    guardName: 'Guard', guardPhone: 'Guard phone', notes: 'Notes', installed: 'Executed: {n} (minimum)',
    reason: 'Reason', reasonHint: 'Required when adding or changing quantities (at least 10 characters)', save: 'Save',
    saving: 'Saving...', cancel: 'Cancel', loading: 'Loading...', provisional: 'Provisional code',
    deactivate: 'Deactivate school', reactivate: 'Reactivate school', statusReason: 'Deactivation or reactivation reason',
    hasExecutionHint: 'A school assigned to a team or with deliveries or installations cannot be deactivated.', reload: 'Reload',
    nothingChanged: 'Nothing to save.', loadFailed: 'Could not load the school.', saveFailed: 'Could not save. Try again.',
    errors: {
      PROJECT_SCHOOL_REASON_REQUIRED: 'Enter a reason of at least 10 characters.',
      PROJECT_SCHOOL_NAME_REQUIRED: 'School name is required.',
      PROJECT_SCHOOL_AREA_INVALID: 'Choose an area.',
      PROJECT_SCHOOL_CITY_INVALID: 'The city does not belong to this area.',
      PROJECT_SCHOOL_LOCATION_INVALID: 'Enter both latitude and longitude with valid values.',
      PROJECT_SCHOOL_PHONE_INVALID: 'Phone number is invalid.',
      PROJECT_SCHOOL_CODE_DUPLICATE: 'This ministry code is already used in the project.',
      PROJECT_SCHOOL_QUANTITY_BELOW_EXECUTED: 'Quantity cannot be below executed units.',
      PROJECT_SCHOOL_QUANTITIES_INVALID: 'Quantities are invalid.',
      PROJECT_SCHOOL_HAS_EXECUTION: 'A school with deliveries or installations cannot be deactivated.',
      PROJECT_SCHOOL_ASSIGNED: 'A school assigned to a team cannot be deactivated.',
      PROJECT_SCHOOL_VERSION_CONFLICT: 'Someone else changed this school. Reload and try again.',
      PROJECT_SCHOOL_CONFIGURATION_DRIFT: 'An Excel import is not published yet. Publish the project configuration first.',
      PROJECT_SCHOOL_ACCESS_DENIED: 'You do not have permission for this action.',
    },
  },
};

const DETAIL_KEYS = ['name', 'siteCode', 'educationOffice', 'address', 'contactName', 'contactPhone', 'engineerName',
  'engineerPhone', 'supervisorName', 'supervisorPhone', 'guardName', 'guardPhone', 'notes'];
const CONTACT_KEYS = ['contactName', 'contactPhone', 'engineerName', 'engineerPhone', 'supervisorName', 'supervisorPhone', 'guardName', 'guardPhone'];

function emptyForm() {
  return {
    name: '', siteCode: '', projectAreaId: '', projectAreaCityId: '', educationOffice: '', address: '',
    latitude: '', longitude: '', contactName: '', contactPhone: '', engineerName: '', engineerPhone: '',
    supervisorName: '', supervisorPhone: '', guardName: '', guardPhone: '', notes: '',
  };
}

function formFromSchool(school) {
  const form = emptyForm();
  DETAIL_KEYS.forEach((key) => { form[key] = school[key] || ''; });
  form.projectAreaId = String(school.projectAreaId || '');
  form.projectAreaCityId = school.projectAreaCityId ? String(school.projectAreaCityId) : '';
  form.latitude = school.latitude === null || school.latitude === undefined ? '' : String(school.latitude);
  form.longitude = school.longitude === null || school.longitude === undefined ? '' : String(school.longitude);
  return form;
}

function detailPayload(form) {
  const payload = {};
  DETAIL_KEYS.forEach((key) => { payload[key] = form[key].trim(); });
  payload.projectAreaCityId = form.projectAreaCityId ? Number(form.projectAreaCityId) : null;
  payload.latitude = form.latitude === '' ? null : Number(form.latitude);
  payload.longitude = form.longitude === '' ? null : Number(form.longitude);
  return payload;
}

function errorCode(error) {
  return error?.response?.data?.code || error?.code || '';
}

function newKey() {
  return window.crypto?.randomUUID?.() || `school-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function ProjectSchoolForm({ projectId, siteId = null, lang = 'ar', canManageSchools = false, onClose, onSaved }) {
  const ui = copy[lang] || copy.ar;
  const isCreate = siteId === null || siteId === undefined;
  const [options, setOptions] = useState({ equipmentTypes: [], areas: [] });
  const [school, setSchool] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [quantities, setQuantities] = useState({});
  const [reason, setReason] = useState('');
  const [statusReason, setStatusReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState({ code: '', text: '' });

  const load = useCallback(async () => {
    setLoading(true);
    setError({ code: '', text: '' });
    try {
      const [nextOptions, nextSchool] = await Promise.all([
        coreRepository.projects.getSchoolFormOptions(projectId),
        isCreate ? Promise.resolve(null) : coreRepository.projects.getSchool(projectId, siteId),
      ]);
      setOptions({ equipmentTypes: nextOptions.equipmentTypes || [], areas: nextOptions.areas || [] });
      setSchool(nextSchool);
      setForm(nextSchool ? formFromSchool(nextSchool) : emptyForm());
      const initial = {};
      (nextOptions.equipmentTypes || []).forEach((type) => {
        const current = nextSchool?.quantities?.find((item) => item.equipmentTypeId === type.id);
        initial[type.id] = String(current ? current.units : 0);
      });
      setQuantities(initial);
      setReason('');
      setStatusReason('');
    } catch {
      setError({ code: '', text: ui.loadFailed });
    } finally {
      setLoading(false);
    }
  }, [isCreate, projectId, siteId, ui.loadFailed]);

  useEffect(() => { load(); }, [load]);

  const selectedArea = options.areas.find((area) => String(area.id) === String(form.projectAreaId));
  const quantityList = options.equipmentTypes.map((type) => ({ equipmentTypeId: type.id, units: Number(quantities[type.id] || 0) }));
  const quantitiesChanged = useMemo(() => {
    if (isCreate || !school) return false;
    return quantityList.some((item) => {
      const current = school.quantities?.find((entry) => entry.equipmentTypeId === item.equipmentTypeId);
      return (current ? current.units : 0) !== item.units;
    });
  }, [isCreate, quantityList, school]);
  const detailsChanged = !isCreate && school
    && JSON.stringify(detailPayload(form)) !== JSON.stringify(detailPayload(formFromSchool(school)));
  const showReason = isCreate || (canManageSchools && quantitiesChanged);

  const fail = (caught) => {
    const code = errorCode(caught);
    setError({ code, text: ui.errors[code] || ui.saveFailed });
  };

  const update = (key) => (event) => setForm((current) => ({
    ...current,
    [key]: event.target.value,
    ...(key === 'projectAreaId' ? { projectAreaCityId: '' } : {}),
  }));

  async function handleSubmit(event) {
    event.preventDefault();
    setError({ code: '', text: '' });
    if (showReason && reason.trim().length < 10) {
      setError({ code: 'PROJECT_SCHOOL_REASON_REQUIRED', text: ui.errors.PROJECT_SCHOOL_REASON_REQUIRED });
      return;
    }
    setSaving(true);
    try {
      if (isCreate) {
        const result = await coreRepository.projects.createSchool(projectId, {
          ...detailPayload(form), projectAreaId: Number(form.projectAreaId), quantities: quantityList, reason: reason.trim(),
        }, newKey());
        onSaved?.(result);
        return;
      }
      if (!detailsChanged && !quantitiesChanged) {
        setError({ code: '', text: ui.nothingChanged });
        return;
      }
      let version = school.version;
      let result = null;
      if (detailsChanged) {
        result = await coreRepository.projects.updateSchool(projectId, siteId, { expectedVersion: version, ...detailPayload(form) }, newKey());
        version = result.version;
      }
      if (canManageSchools && quantitiesChanged) {
        result = await coreRepository.projects.setSchoolQuantities(projectId, siteId, {
          expectedVersion: version, quantities: quantityList, reason: reason.trim(),
        }, newKey());
      }
      onSaved?.(result);
    } catch (caught) {
      fail(caught);
    } finally {
      setSaving(false);
    }
  }

  async function handleStatus(nextAction) {
    setError({ code: '', text: '' });
    if (statusReason.trim().length < 10) {
      setError({ code: 'PROJECT_SCHOOL_REASON_REQUIRED', text: ui.errors.PROJECT_SCHOOL_REASON_REQUIRED });
      return;
    }
    setSaving(true);
    try {
      const payload = { expectedVersion: school.version, reason: statusReason.trim() };
      const result = nextAction === 'deactivate'
        ? await coreRepository.projects.deactivateSchool(projectId, siteId, payload, newKey())
        : await coreRepository.projects.reactivateSchool(projectId, siteId, { ...payload, quantities: quantityList }, newKey());
      onSaved?.(result);
    } catch (caught) {
      fail(caught);
    } finally {
      setSaving(false);
    }
  }

  const field = (key, props = {}) => (
    <label className="project-school-form-field">
      <span>{ui[key]}</span>
      <input name={key} value={form[key]} onChange={update(key)} {...props} />
    </label>
  );
  const mapUrl = form.latitude !== '' && form.longitude !== ''
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${form.latitude},${form.longitude}`)}`
    : '';

  return (
    <aside className="project-school-form-panel" role="dialog" aria-modal="true" aria-label={isCreate ? ui.createTitle : ui.editTitle}>
      <header>
        <h2>{isCreate ? ui.createTitle : ui.editTitle}</h2>
        {school?.siteCodeProvisional ? <span className="project-school-provisional">{ui.provisional}</span> : null}
      </header>
      {loading ? <p role="status">{ui.loading}</p> : (
        <form onSubmit={handleSubmit} noValidate>
          {error.text ? (
            <div className="project-form-error" role="alert">
              {error.text}
              {error.code === 'PROJECT_SCHOOL_VERSION_CONFLICT'
                ? <button type="button" data-testid="school-reload" onClick={load}>{ui.reload}</button>
                : null}
            </div>
          ) : null}
          <fieldset>
            <legend>{ui.basic}</legend>
            {field('name', { required: true, maxLength: 300 })}
            <label className="project-school-form-field">
              <span>{ui.siteCode}</span>
              <input name="siteCode" value={form.siteCode} onChange={update('siteCode')} maxLength={80} />
              <small>{ui.siteCodeHint}</small>
            </label>
            <label className="project-school-form-field">
              <span>{ui.area}</span>
              <select name="projectAreaId" value={form.projectAreaId} onChange={update('projectAreaId')} disabled={!isCreate} required>
                <option value="">—</option>
                {options.areas.map((area) => <option key={area.id} value={area.id}>{area.name || area.code}</option>)}
              </select>
            </label>
            <label className="project-school-form-field">
              <span>{ui.city}</span>
              <select name="projectAreaCityId" value={form.projectAreaCityId} onChange={update('projectAreaCityId')}>
                <option value="">{ui.noCity}</option>
                {(selectedArea?.cities || []).map((city) => (
                  <option key={city.id} value={city.id}>{lang === 'ar' ? city.nameAr || city.cityCode : city.nameEn || city.cityCode}</option>
                ))}
              </select>
            </label>
            {field('educationOffice', { maxLength: 200 })}
          </fieldset>
          <fieldset>
            <legend>{ui.location}</legend>
            {field('address', { maxLength: 500 })}
            {field('latitude', { type: 'number', step: 'any', min: -90, max: 90 })}
            {field('longitude', { type: 'number', step: 'any', min: -180, max: 180 })}
            {mapUrl ? <a href={mapUrl} target="_blank" rel="noreferrer">{ui.checkMap}</a> : null}
          </fieldset>
          <fieldset>
            <legend>{ui.contacts}</legend>
            {CONTACT_KEYS.map((key) => (
              <React.Fragment key={key}>{field(key, { maxLength: key.endsWith('Phone') ? 40 : 200, inputMode: key.endsWith('Phone') ? 'tel' : undefined })}</React.Fragment>
            ))}
            <label className="project-school-form-field">
              <span>{ui.notes}</span>
              <textarea name="notes" value={form.notes} onChange={update('notes')} maxLength={2000} />
            </label>
          </fieldset>
          {canManageSchools ? (
            <fieldset>
              <legend>{ui.quantities}</legend>
              {options.equipmentTypes.map((type) => {
                const minimum = school?.quantities?.find((item) => item.equipmentTypeId === type.id)?.executedMinimum || 0;
                return (
                  <label key={type.id} className="project-school-form-field">
                    <span>{lang === 'ar' ? type.nameAr || type.code : type.nameEn || type.code}</span>
                    <input
                      name={`quantity-${type.id}`}
                      type="number"
                      min={minimum}
                      step="1"
                      value={quantities[type.id] ?? '0'}
                      onChange={(event) => setQuantities((current) => ({ ...current, [type.id]: event.target.value }))}
                    />
                    {minimum > 0 ? <small>{ui.installed.replace('{n}', String(minimum))}</small> : null}
                  </label>
                );
              })}
            </fieldset>
          ) : null}
          {showReason ? (
            <label className="project-school-form-field">
              <span>{ui.reason}</span>
              <textarea name="reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} required />
              <small>{ui.reasonHint}</small>
            </label>
          ) : null}
          <div className="project-school-form-actions">
            <button type="submit" disabled={saving}>{saving ? ui.saving : ui.save}</button>
            <button type="button" onClick={onClose}>{ui.cancel}</button>
          </div>
          {!isCreate && canManageSchools && school ? (
            <section className="project-school-form-status">
              <label className="project-school-form-field">
                <span>{ui.statusReason}</span>
                <textarea name="statusReason" value={statusReason} onChange={(event) => setStatusReason(event.target.value)} maxLength={1000} />
              </label>
              {school.status === 'active' ? (
                <>
                  <button type="button" data-testid="school-deactivate" disabled={saving || school.hasExecution} onClick={() => handleStatus('deactivate')}>{ui.deactivate}</button>
                  {school.hasExecution ? <small>{ui.hasExecutionHint}</small> : null}
                </>
              ) : (
                <button type="button" data-testid="school-reactivate" disabled={saving} onClick={() => handleStatus('reactivate')}>{ui.reactivate}</button>
              )}
            </section>
          ) : null}
        </form>
      )}
    </aside>
  );
}
