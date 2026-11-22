import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { schoolOperationsApi } from '../services/schoolOperationsApi';
import './SchoolOperationsWorkspace.css';

export const riyadhToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export function shiftDate(date, days) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
const count = (value, unknown) => value == null ? unknown : value;
const newKey = () => window.crypto?.randomUUID?.() || `school-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const errorText = (error) => error?.response?.data?.error?.message || error?.response?.data?.message || error?.message;

export default function SchoolOperationsWorkspace({ projectId, role, lang = 'ar' }) {
  const ar = lang === 'ar';
  const t = (arabic, english) => ar ? arabic : english;
  const customer = role === 'customer' || role === 'client';
  const manager = ['admin', 'operations_manager'].includes(role);
  const [params, setParams] = useSearchParams();
  const value = (key, fallback = '') => params.get(`school_${key}`) || fallback;
  const view = ['schools', 'visits', 'activity'].includes(value('view')) ? value('view') : 'schools';
  const date = value('date', riyadhToday());
  const offset = Math.max(0, Number(value('offset', '0')) || 0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const request = useRef(0);
  const savingRef = useRef(false);
  const dialogRef = useRef(null);
  const search = value('search');
  const city = value('city');
  const teamId = value('teamId');
  const installationStatus = value('installationStatus');
  const sort = value('sort', 'name');
  const siteId = value('siteId');
  const patch = (changes) => setParams((current) => {
    const next = new URLSearchParams(current);
    next.delete('school_offset');
    Object.entries(changes).forEach(([key, entry]) => entry === '' ? next.delete(`school_${key}`) : next.set(`school_${key}`, String(entry)));
    return next;
  });

  useEffect(() => { setForm(null); }, [projectId, role]);
  const formType = form?.type;
  useEffect(() => {
    if (!formType) return undefined;
    const previous = document.activeElement;
    const dialog = dialogRef.current;
    dialog?.querySelector('input, select, textarea, button')?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape' && !savingRef.current) setForm(null);
      if (event.key !== 'Tab') return;
      const controls = [...dialog.querySelectorAll('input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)')];
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    dialog?.addEventListener('keydown', onKey);
    return () => { dialog?.removeEventListener('keydown', onKey); previous?.focus(); };
  }, [formType]);
  useEffect(() => {
    const generation = ++request.current;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setData(null);
    schoolOperationsApi.read(projectId, {
      view, search, city, teamId, installationStatus, sort, siteId, limit: 25, offset,
      ...(view === 'visits' ? { date } : {}),
    }, { customer, signal: controller.signal }).then((response) => {
      if (request.current === generation) setData(response.data);
    }).catch((err) => {
      if (!controller.signal.aborted && request.current === generation) setError(errorText(err));
    }).finally(() => {
      if (request.current === generation) setLoading(false);
    });
    return () => { controller.abort(); request.current += 1; };
  }, [projectId, customer, view, search, city, teamId, installationStatus, sort, siteId, offset, date, refresh]);

  const editable = manager && data?.enabled === true && !loading;
  const unknown = t('غير مسجل', 'Not recorded');
  const statuses = { not_started: t('لم يبدأ', 'Not started'), partial: t('تركيب جزئي', 'Partial installation'), installed: t('مركب', 'Installed'), unknown: t('الكمية غير محددة', 'Quantity unknown') };
  const equipmentLabels = { split: t('سبلت', 'Split'), window: t('شباك', 'Window') };
  const workTypes = { installation: t('تركيب', 'Installation'), connection: t('توصيل', 'Connection'), inspection: t('فحص', 'Inspection'), maintenance: t('صيانة', 'Maintenance') };
  const visitStatuses = { assigned: t('مسندة', 'Assigned'), in_progress: t('قيد التنفيذ', 'In progress'), completed: t('منفذة', 'Completed'), not_done: t('لم تُنفذ', 'Not done'), cancelled: t('ملغاة', 'Cancelled') };
  const startForm = (type, site, visit, requestedEquipmentCode) => {
    const equipmentItems = site?.equipment || visit?.equipment || [];
    const equipment = equipmentItems.find((item) => item.code === requestedEquipmentCode)
      || equipmentItems.find((item) => Number(item.total || 0) > 0)
      || equipmentItems[0];
    setFormError('');
    setForm({ type, siteId: site?.id || visit?.siteId, schoolName: site?.name || visit?.schoolName, equipmentCode: equipment?.code || 'window', equipmentItems,
      expectedVersion: type === 'set_quantity' ? equipment?.version ?? 0 : visit?.version ?? 0,
      total: equipment?.total ?? '', installed: 0, connected: 0, inspected: 0,
      reason: '', note: '', result: 'completed', teamId: visit?.teamId || site?.teamId || '',
      date: visit?.date || date, actualDate: riyadhToday(), sequence: visit?.sequence || 1,
      quantity: visit?.quantity ?? '', workType: visit?.workType || 'installation', visitId: visit?.id,
      idempotencyKey: newKey(),
    });
  };
  const changeForm = (key, next) => setForm((current) => ({ ...current, [key]: next, idempotencyKey: newKey() }));
  const submit = async (event) => {
    event.preventDefault();
    if (!editable || savingRef.current) return;
    const payload = { type: form.type, siteId: form.siteId, expectedVersion: form.expectedVersion };
    if (form.type === 'set_quantity') Object.assign(payload, { equipmentCode: form.equipmentCode, total: Number(form.total), reason: form.reason.trim() });
    if (form.type === 'save_visit') Object.assign(payload, { ...(form.visitId ? { visitId: form.visitId } : {}), teamId: form.teamId, date: form.date, sequence: Number(form.sequence), workType: form.workType, quantity: form.quantity === '' ? null : Number(form.quantity), reason: form.reason.trim() });
    if (form.type === 'record_work') Object.assign(payload, { visitId: form.visitId, equipmentCode: form.equipmentCode, installed: Number(form.installed), connected: Number(form.connected), inspected: Number(form.inspected), actualDate: form.actualDate, note: form.note.trim(), result: form.result, reason: form.reason.trim() });
    savingRef.current = true;
    setSaving(true);
    setFormError('');
    try {
      await schoolOperationsApi.command(projectId, payload, form.idempotencyKey);
      setForm(null);
      setRefresh((current) => current + 1);
    } catch (err) {
      setFormError(errorText(err) || t('تعذر الحفظ', 'Unable to save'));
    } finally { setSaving(false); savingRef.current = false; }
  };
  const field = (key, label, type = 'text', extra = {}) => <label>{label}<input name={key} type={type} value={form[key]} onChange={(event) => changeForm(key, event.target.value)} required {...extra} /></label>;

  return <section className="school-operations" dir={ar ? 'rtl' : 'ltr'} aria-label={t('إدارة تنفيذ المدارس', 'School operations')}>
    <header className="school-operations__header"><div><h2>{customer ? t('متابعة أعمال المدارس', 'School delivery overview') : t('إدارة تنفيذ المدارس', 'School operations')}</h2><p>{data?.project?.name}</p></div><button onClick={() => setRefresh((current) => current + 1)} disabled={loading}>{t('تحديث', 'Refresh')}</button></header>
    <nav className="school-operations__tabs" aria-label={t('أقسام المدارس', 'School sections')}>
      {[['schools', t('المدارس', 'Schools')], ...(!customer ? [['visits', t('العمليات اليومية', 'Daily operations')]] : []), ['activity', t('سجل أعمال العمليات', 'Operations activity')]].map(([key, label]) => <button key={key} aria-current={view === key ? 'page' : undefined} onClick={() => patch({ view: key, siteId: '' })}>{label}</button>)}
    </nav>
    {data?.enabled === false && <p className="school-operations__notice" role="status">{t('النظام التشغيلي الجديد في مرحلة التحضير. البيانات للعرض فقط حتى اكتمال المطابقة والتفعيل.', 'The new operations workspace is being prepared. Data is read-only until reconciliation and activation.')}</p>}
    {data?.summary && <div className="school-operations__summary" aria-label={t('الوضع الحالي ضمن الفلاتر', 'Current position within filters')}>
      {Object.entries({ schools: t('المدارس', 'Schools'), installedSchools: t('مكتملة تركيبًا', 'Installed schools'), partialSchools: t('تركيب جزئي', 'Partially installed'), notStartedSchools: t('لم يبدأ', 'Not started'), installedUnits: t('وحدات مركبة', 'Installed units'), connectedUnits: t('وحدات موصلة', 'Connected units') }).map(([key, label]) => <div key={key}><span>{label}</span><strong>{count(data.summary[key], unknown)}</strong></div>)}
    </div>}
    <div className="school-operations__filters">
      <label>{t('البحث', 'Search')}<input type="search" value={search} placeholder={t('اسم المدرسة أو الرقم الوزاري', 'School name or ministry code')} onChange={(event) => patch({ search: event.target.value })} /></label>
      <label>{t('المدينة', 'City')}<select value={city} onChange={(event) => patch({ city: event.target.value })}><option value="">{t('كل المدن', 'All cities')}</option>{(data?.filters?.cities || (city ? [city] : [])).map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>{t('الفريق', 'Team')}<select value={teamId} onChange={(event) => patch({ teamId: event.target.value })}><option value="">{t('كل الفرق', 'All teams')}</option>{(data?.teams || []).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
      {view === 'schools' && <><label>{t('حالة التركيب', 'Installation status')}<select value={installationStatus} onChange={(event) => patch({ installationStatus: event.target.value })}><option value="">{t('كل الحالات', 'All statuses')}</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label>{t('الفرز', 'Sort')}<select value={sort} onChange={(event) => patch({ sort: event.target.value })}><option value="name">{t('الاسم', 'Name')}</option><option value="updated">{t('آخر تحديث', 'Last update')}</option></select></label></>}
      {view === 'visits' && <div className="school-operations__date"><button onClick={() => patch({ date: shiftDate(date, -1) })}>{t('السابق', 'Previous day')}</button><label>{t('تاريخ الزيارة', 'Visit date')}<input type="date" value={date} onChange={(event) => event.target.value && patch({ date: event.target.value })} /></label><button onClick={() => patch({ date: riyadhToday() })}>{t('اليوم', 'Today')}</button><button onClick={() => patch({ date: shiftDate(date, 1) })}>{t('التالي', 'Next day')}</button></div>}
      <button onClick={() => patch({ search: '', city: '', teamId: '', installationStatus: '', siteId: '' })}>{t('مسح الفلاتر', 'Clear filters')}</button>
    </div>
    {siteId && <p>{t('عرض مدرسة محددة', 'Showing one school')} <button onClick={() => patch({ siteId: '' })}>{t('عرض الجميع', 'Show all')}</button></p>}
    {loading && <p role="status">{t('جارٍ تحميل البيانات…', 'Loading…')}</p>}
    {error && <p role="alert" className="school-operations__error">{error}</p>}
    {!loading && data && <>
      {view === 'schools' && <div className="school-operations__table"><table><thead><tr>{[t('المدرسة / الرقم الوزاري', 'School / Ministry code'), t('المدينة', 'City'), t('المكيفات', 'Equipment'), t('الحالة', 'Status'), t('الفريق', 'Team'), t('الإجراءات', 'Actions')].map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>{(data.sites || []).map((site) => { const equipmentItems = (site.equipment || []).filter((item) => Number(item.total || 0) > 0); const visibleEquipment = equipmentItems.length ? equipmentItems : (site.equipment || []); return <tr key={site.id}><td><strong>{site.name}</strong><small>{site.siteCode}</small></td><td>{site.city || unknown}</td><td>{visibleEquipment.length ? visibleEquipment.map((equipment) => <div key={equipment.code}><strong>{equipmentLabels[equipment.code] || equipment.code}</strong>: {count(equipment.total, unknown)} · {t('مركب', 'installed')} {count(equipment.installed, unknown)} · {t('موصل', 'connected')} {count(equipment.connected, unknown)}</div>) : unknown}</td><td><span className={`school-operations__status school-operations__status--${site.installationStatus}`}>{statuses[site.installationStatus] || unknown}</span></td><td>{site.teamName || t('غير مسندة', 'Unassigned')}</td><td><div className="school-operations__actions"><button onClick={() => patch({ view: 'activity', siteId: site.id })}>{t('سجل الأعمال', 'Activity')}</button>{editable && <><button onClick={() => startForm('save_visit', site)}>{t('إسناد زيارة', 'Assign visit')}</button>{visibleEquipment.map((equipment) => <button key={equipment.code} onClick={() => startForm('set_quantity', site, null, equipment.code)}>{t('تعديل', 'Edit')} {equipmentLabels[equipment.code] || equipment.code}</button>)}</>}</div></td></tr>; })}</tbody></table>{!data.sites?.length && <p>{t('لا توجد مدارس مطابقة للفلاتر.', 'No matching schools.')}</p>}</div>}
      {view === 'visits' && <div className="school-operations__visits">{!data.visits?.length && <p>{t('لا توجد زيارات في هذا التاريخ ضمن الفلاتر.', 'No visits for this date and filters.')}</p>}{(data.visits || []).map((visit) => <article key={visit.id}><div><h3>{visit.sequence}. {visit.schoolName}</h3><p>{visit.teamName || t('غير مسندة', 'Unassigned')} · {workTypes[visit.workType]} · {count(visit.quantity, unknown)}</p><span>{visitStatuses[visit.status] || visit.status}</span></div>{editable && !['completed', 'cancelled'].includes(visit.status) && <div className="school-operations__actions"><button onClick={() => startForm('save_visit', null, visit)}>{t('تعديل الزيارة', 'Edit visit')}</button><button onClick={() => startForm('record_work', null, visit)}>{t('تسجيل نتيجة الزيارة', 'Record visit result')}</button></div>}</article>)}</div>}
      {view === 'activity' && <ol className="school-operations__activity">{!data.events?.length && <li>{t('لا توجد إجراءات مطابقة.', 'No matching activity.')}</li>}{(data.events || []).map((entry) => <li key={entry.id}><strong>{entry.schoolName}</strong><p>{entry.actorName || t('مستخدم النظام', 'System user')} · <time>{entry.occurredAt ? new Date(entry.occurredAt).toLocaleString(ar ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh' }) : unknown}</time></p><p>{({ set_quantity: t('تصحيح كمية', 'Quantity correction'), save_visit: t('إسناد أو تعديل زيارة', 'Visit assignment or update'), record_work: t('تسجيل عمل', 'Work recorded') })[entry.type] || entry.type}</p>{entry.before && <p>{t('قبل', 'Before')}: {JSON.stringify(entry.before)}</p>}{entry.after && <p>{t('بعد', 'After')}: {JSON.stringify(entry.after)}</p>}{entry.note && <p>{entry.note}</p>}</li>)}</ol>}
      <footer className="school-operations__pagination"><span>{t('عدد النتائج', 'Results')}: {data.total ?? 0}</span><button disabled={offset === 0} onClick={() => patch({ offset: Math.max(0, offset - 25) })}>{t('السابق', 'Previous')}</button><button disabled={offset + 25 >= (data.total || 0)} onClick={() => patch({ offset: offset + 25 })}>{t('التالي', 'Next')}</button></footer>
    </>}
    {form && <div className="school-operations__backdrop"><section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="school-command-title" className="school-operations__dialog"><h3 id="school-command-title">{form.type === 'set_quantity' ? `${t('تعديل إجمالي', 'Correct total')} ${equipmentLabels[form.equipmentCode] || form.equipmentCode}` : form.type === 'save_visit' ? t('إسناد / تعديل زيارة', 'Assign / edit visit') : t('تسجيل نتيجة الزيارة', 'Record visit result')}</h3><p>{form.schoolName}</p><form onSubmit={submit}><fieldset disabled={saving}>
      {form.type === 'set_quantity' && <>{field('total', t('الإجمالي الجديد', 'New total'), 'number', { min: 0, step: 1 })}<p>{t('هذا تصحيح للإجمالي، ولا يسجل تركيب وحدات جديدة.', 'This corrects the total; it does not record newly installed units.')}</p></>}
      {form.type === 'save_visit' && <><label>{t('الفريق', 'Team')}<select required value={form.teamId} onChange={(event) => changeForm('teamId', event.target.value)}><option value="">{t('اختر الفريق', 'Select team')}</option>{(data?.teams || []).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>{field('date', t('تاريخ الزيارة', 'Visit date'), 'date')}{field('sequence', t('ترتيب الزيارة', 'Visit order'), 'number', { min: 1, step: 1 })}<label>{t('نوع العمل', 'Work type')}<select value={form.workType} onChange={(event) => changeForm('workType', event.target.value)}>{Object.entries(workTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>{field('quantity', t('كمية الزيارة (اختياري)', 'Visit quantity (optional)'), 'number', { min: 0, step: 1, required: false })}</>}
      {form.type === 'record_work' && <><p>{t('أدخل ما نُفذ في هذه الزيارة فقط، وليس إجمالي المدرسة.', 'Enter quantities completed during this visit only, not school totals.')}</p><label>{t('نوع المكيف', 'Equipment type')}<select value={form.equipmentCode} onChange={(event) => changeForm('equipmentCode', event.target.value)}>{(form.equipmentItems || []).filter((item) => Number(item.total || 0) > 0).map((item) => <option key={item.code} value={item.code}>{equipmentLabels[item.code] || item.code}</option>)}</select></label>{field('actualDate', t('تاريخ التنفيذ الفعلي', 'Actual work date'), 'date')}{field('installed', t('تم تركيب', 'Installed'), 'number', { min: 0, step: 1 })}{field('connected', t('تم توصيل', 'Connected'), 'number', { min: 0, step: 1 })}{field('inspected', t('تم فحص', 'Inspected'), 'number', { min: 0, step: 1 })}<label>{t('نتيجة الزيارة', 'Visit result')}<select value={form.result} onChange={(event) => changeForm('result', event.target.value)}><option value="completed">{t('منفذة', 'Completed')}</option><option value="not_done">{t('لم تُنفذ', 'Not done')}</option></select></label><label>{t('ملاحظة العمل', 'Work note')}<textarea value={form.note} onChange={(event) => changeForm('note', event.target.value)} /></label></>}
      <label>{t('السبب (20 حرفًا على الأقل)', 'Reason (at least 20 characters)')}<textarea required minLength={20} value={form.reason} onChange={(event) => changeForm('reason', event.target.value)} /></label>
    </fieldset>{formError && <p role="alert" className="school-operations__error">{formError}</p>}<div className="school-operations__actions"><button type="button" disabled={saving} onClick={() => setForm(null)}>{t('إلغاء', 'Cancel')}</button><button type="submit" disabled={saving || !editable}>{saving ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ', 'Save')}</button></div></form></section></div>}
  </section>;
}
