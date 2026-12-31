import React, { useRef, useState } from 'react';
import { newRequestId, validateSiteDraft, workProjectsApi, workProjectsErrorMessage } from '../../services/workProjectsApi';
import { asciiDigits, PRECISION_LABELS, SITE_TYPE_LABELS } from './labels';
import './workProjects.css';

// The fields of work_sites (design §6) that update_work_site accepts; quantities go through setLine.
const FIELDS = ['areaId', 'siteType', 'siteCode', 'name', 'address', 'latitude', 'longitude', 'locationPrecision', 'workWindow', 'notes'];
const REASON_MAX = 500;

const text = (value) => (value === null || value === undefined ? '' : String(value));
const optional = (value) => value.trim() || null;
// Plain numbers go as numbers; anything else goes as typed and validateSiteDraft names the problem.
const numberOrText = (value, pattern) => {
  const plain = asciiDigits(value).trim();
  return pattern.test(plain) ? Number(plain) : value.trim();
};
const quantity = (value) => numberOrText(value, /^\d+$/);
const coordinate = (value) => (value.trim() ? numberOrText(value, /^-?\d+(\.\d+)?$/) : null);

let contactKeys = 0;
const contactRow = (stored = null) => ({
  key: (contactKeys += 1),
  roleLabel: text(stored?.roleLabel),
  name: text(stored?.name),
  phone: stored ? text(stored.phoneDisplay ?? stored.phoneE164) : '',
  // Until the number is edited, a stored contact goes back as stored (phoneE164 kept when it has no typed text).
  typed: !stored,
  stored,
});

function toForm(detail, equipmentTypes) {
  const site = detail?.site || {};
  return {
    areaId: text(site.areaId),
    siteType: site.siteType || 'school',
    siteCode: text(site.siteCode),
    name: text(site.name),
    address: text(site.address),
    latitude: text(site.latitude),
    longitude: text(site.longitude),
    locationPrecision: site.locationPrecision || 'unknown',
    workWindow: text(site.workWindow),
    notes: text(site.notes),
    contacts: (detail?.contacts || []).map(contactRow),
    lines: Object.fromEntries(equipmentTypes.map(({ code }) => {
      const line = (detail?.lines || []).find((item) => item.code === code);
      return [code, line ? String(line.plannedQty) : ''];
    })),
  };
}

function fieldValue(key, form) {
  if (key === 'areaId') return form.areaId ? Number(form.areaId) : null;
  if (key === 'siteType' || key === 'locationPrecision') return form[key];
  if (key === 'latitude' || key === 'longitude') return coordinate(form[key]);
  return optional(form[key]);
}

// Only the typed number is sent once it is edited (the server derives E.164); an emptied field clears it.
function contactBody(contact) {
  const base = { roleLabel: contact.roleLabel.trim(), name: optional(contact.name) };
  if (contact.typed) return { ...base, phoneDisplay: contact.phone.trim() };
  const { phoneDisplay = null, phoneE164 } = contact.stored;
  return { ...base, phoneDisplay, ...(phoneE164 ? { phoneE164 } : {}) };
}

const fieldsOf = (form) => ({
  ...Object.fromEntries(FIELDS.map((key) => [key, fieldValue(key, form)])),
  contacts: form.contacts.map(contactBody),
});

// What the edit changes against the last saved state; latitude and longitude change together.
function siteChanges(form, saved) {
  const now = fieldsOf(form);
  const before = fieldsOf(saved);
  const changes = {};
  FIELDS.forEach((key) => { if (now[key] !== before[key]) changes[key] = now[key]; });
  if ('latitude' in changes || 'longitude' in changes) Object.assign(changes, { latitude: now.latitude, longitude: now.longitude });
  if (JSON.stringify(now.contacts) !== JSON.stringify(before.contacts)) changes.contacts = now.contacts;
  return changes;
}

export default function WorkSiteForm({ projectId, areas, equipmentTypes, detail = null, onSaved, onCancel }) {
  const editing = Boolean(detail);
  const codes = equipmentTypes.map((type) => type.code);
  const [form, setForm] = useState(() => toForm(detail, equipmentTypes));
  const [saved, setSaved] = useState(form);
  const [version, setVersion] = useState(detail?.site?.version ?? null);
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  // One id per command body: a retry of the same body repeats it, a changed body gets a new one.
  const sent = useRef(new Map());
  const requestId = (key, body) => {
    const serialized = JSON.stringify(body);
    const last = sent.current.get(key);
    if (last?.serialized === serialized) return last.id;
    const id = newRequestId();
    sent.current.set(key, { serialized, id });
    return id;
  };

  const set = (name, value) => setForm((current) => ({ ...current, [name]: value }));
  const change = (event) => set(event.target.name, event.target.value);
  const setLineText = (code, value) => setForm((current) => ({ ...current, lines: { ...current.lines, [code]: value } }));
  const setContact = (key, name, value) => setForm((current) => ({
    ...current,
    contacts: current.contacts.map((contact) => (contact.key !== key ? contact
      : { ...contact, [name]: value, ...(name === 'phone' ? { typed: true } : {}) })),
  }));
  const addContact = () => set('contacts', [...form.contacts, contactRow()]);
  const removeContact = (key) => set('contacts', form.contacts.filter((contact) => contact.key !== key));

  const changedLines = () => codes.filter((code) => form.lines[code] !== saved.lines[code]);

  const check = () => {
    const linesToCheck = editing ? changedLines() : codes.filter((code) => form.lines[code].trim());
    const draft = { ...fieldsOf(form), lines: linesToCheck.map((code) => ({ equipmentTypeCode: code, plannedQty: quantity(form.lines[code]) })) };
    // In an edit, quantities go one by one through setLine, so "at least one quantity" is not asked.
    const found = validateSiteDraft(draft, codes).filter((problem) => !(editing && problem.field === 'lines'));
    if (editing && !draft.siteCode) found.push({ field: 'siteCode', message: 'رمز الموقع مطلوب.' });
    return { draft, found: [...new Set(found.map((problem) => problem.message))] };
  };

  const fail = (failure) => setError(workProjectsErrorMessage(failure));

  const add = async (draft) => {
    const body = { sites: [draft], source: 'manual' };
    setSaving(true);
    try {
      await workProjectsApi.addSites(projectId, body.sites, body.source, { clientRequestId: requestId('add', { projectId, ...body }) });
      onSaved();
    } catch (failure) {
      fail(failure);
    }
    setSaving(false);
  };

  const reload = async (siteId) => {
    setNotice('تم حفظ الكمية، لكن الموقع عُدّل من شخص آخر قبل ذلك. راجع البيانات.');
    try {
      const fresh = await workProjectsApi.readSite(siteId);
      const next = toForm(fresh, equipmentTypes);
      setForm(next);
      setSaved(next);
      setVersion(fresh.site.version);
    } catch (failure) {
      fail(failure);
    }
  };

  // The fields first, so the server checks expectedVersion before anything is written; then the
  // quantities. set_work_site_line takes no version, so a step that jumps more than one version means
  // someone else saved in between: the user is told and the form reloads the site.
  const saveEdit = async (lineReason) => {
    const siteId = detail.site.id;
    const lines = changedLines();
    const changes = siteChanges(form, saved);
    let progress = { saved, version };
    let overtaken = false;
    setSaving(true);
    setNotice('');
    try {
      if (Object.keys(changes).length) {
        const clientRequestId = requestId('update', { siteId, expectedVersion: progress.version, changes });
        const result = await workProjectsApi.updateSite(siteId, progress.version, changes, { clientRequestId });
        progress = { saved: { ...form, lines: progress.saved.lines }, version: result.site.version };
      }
      for (const code of lines) {
        const plannedQty = quantity(form.lines[code]);
        const clientRequestId = requestId(`line:${code}`, { siteId, code, plannedQty, lineReason });
        const result = await workProjectsApi.setLine(siteId, code, plannedQty, lineReason, { clientRequestId });
        if (result.siteVersion !== progress.version + 1) overtaken = true;
        progress = { saved: { ...progress.saved, lines: { ...progress.saved.lines, [code]: form.lines[code] } }, version: result.siteVersion };
      }
      setReason('');
      if (!overtaken) onSaved();
    } catch (failure) {
      fail(failure);
    }
    setSaved(progress.saved);
    setVersion(progress.version);
    if (overtaken) await reload(siteId);
    setSaving(false);
  };

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    const { draft, found } = check();
    setProblems(found);
    if (found.length) return;
    if (!editing) {
      await add(draft);
      return;
    }
    if (!changedLines().length && !Object.keys(siteChanges(form, saved)).length) {
      setError('لا توجد تغييرات.');
      return;
    }
    if (changedLines().length) {
      setReasonError('');
      setAsking(true);
      return;
    }
    await saveEdit('');
  };

  const confirmReason = async () => {
    const trimmed = reason.trim();
    if (!trimmed) { setReasonError('سبب التغيير مطلوب.'); return; }
    if ([...trimmed].length > REASON_MAX) { setReasonError(`السبب: الحد الأقصى ${REASON_MAX} حرف.`); return; }
    setAsking(false);
    await saveEdit(trimmed);
  };

  const installed = (code) => (detail?.lines || []).find((line) => line.code === code)?.installedQty;

  return (
    <form className="panel work-form work-site-form" noValidate onSubmit={submit}>
      <h2>{editing ? 'تعديل موقع' : 'إضافة موقع'}</h2>
      <div className="work-form-row">
        <label>
          المنطقة
          <select name="areaId" onChange={change} value={form.areaId}>
            <option value="">اختر المنطقة</option>
            {areas.map((area) => <option key={area.id} value={String(area.id)}>{area.name}</option>)}
          </select>
        </label>
        <label>
          نوع الموقع
          <select name="siteType" onChange={change} value={form.siteType}>
            {Object.entries(SITE_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>
          رمز الموقع (الرقم الوزاري)
          <input maxLength={40} name="siteCode" onChange={change} placeholder={editing ? '' : 'يُعطى رمز تلقائي إن تُرك فارغاً'} value={form.siteCode} />
        </label>
      </div>
      <label>
        اسم الموقع
        <input maxLength={200} name="name" onChange={change} value={form.name} />
      </label>
      <label>
        العنوان
        <input maxLength={500} name="address" onChange={change} value={form.address} />
      </label>
      <div className="work-form-row">
        <label>
          خط العرض
          <input dir="ltr" inputMode="decimal" name="latitude" onChange={change} value={form.latitude} />
        </label>
        <label>
          خط الطول
          <input dir="ltr" inputMode="decimal" name="longitude" onChange={change} value={form.longitude} />
        </label>
        <label>
          دقة الموقع
          <select name="locationPrecision" onChange={change} value={form.locationPrecision}>
            {Object.entries(PRECISION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <label>
        وقت العمل
        <input maxLength={120} name="workWindow" onChange={change} value={form.workWindow} />
      </label>
      <label>
        ملاحظات
        <textarea maxLength={2000} name="notes" onChange={change} rows={3} value={form.notes} />
      </label>

      <fieldset className="work-fieldset">
        <legend>الكميات</legend>
        <div className="work-form-row">
          {equipmentTypes.map((type) => (
            <label key={type.code}>
              {type.labelAr}
              <input inputMode="numeric" name={`qty-${type.code}`} onChange={(event) => setLineText(type.code, event.target.value)} value={form.lines[type.code]} />
              {installed(type.code) ? <small className="work-muted">المركب: {installed(type.code)}</small> : null}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="work-fieldset">
        <legend>جهات الاتصال</legend>
        {form.contacts.map((contact, index) => (
          <div className="work-contact-row" key={contact.key}>
            <label>
              الصفة
              <input maxLength={60} name={`contacts.${index}.roleLabel`} onChange={(event) => setContact(contact.key, 'roleLabel', event.target.value)} value={contact.roleLabel} />
            </label>
            <label>
              الاسم
              <input maxLength={120} name={`contacts.${index}.name`} onChange={(event) => setContact(contact.key, 'name', event.target.value)} value={contact.name} />
            </label>
            <label>
              الجوال
              <input dir="ltr" inputMode="tel" maxLength={40} name={`contacts.${index}.phone`} onChange={(event) => setContact(contact.key, 'phone', event.target.value)} value={contact.phone} />
            </label>
            <button className="btn-light" onClick={() => removeContact(contact.key)} type="button">حذف</button>
          </div>
        ))}
        <button className="btn-light" disabled={form.contacts.length >= 20} onClick={addContact} type="button">إضافة جهة اتصال</button>
      </fieldset>

      {problems.length ? <ul className="work-error" role="alert">{problems.map((message) => <li key={message}>{message}</li>)}</ul> : null}
      {error ? <p className="work-error" role="alert">{error}</p> : null}
      {notice ? <p className="work-notice" role="status">{notice}</p> : null}

      {asking ? (
        <div aria-label="سبب تغيير الكمية" className="work-dialog" role="dialog">
          <label>
            سبب تغيير الكمية
            <textarea maxLength={REASON_MAX} name="lineReason" onChange={(event) => setReason(event.target.value)} rows={3} value={reason} />
          </label>
          {reasonError ? <p className="work-error">{reasonError}</p> : null}
          <div className="work-actions">
            <button className="btn-primary" onClick={confirmReason} type="button">تأكيد</button>
            <button className="btn-light" onClick={() => setAsking(false)} type="button">رجوع</button>
          </div>
        </div>
      ) : null}

      <div className="work-actions">
        <button className="btn-primary" disabled={saving || asking} type="submit">{saving ? 'جارٍ الحفظ...' : 'حفظ'}</button>
        <button className="btn-light" onClick={onCancel} type="button">إلغاء</button>
      </div>
    </form>
  );
}
