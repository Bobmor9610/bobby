import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FiEdit2, FiPlus, FiRefreshCw, FiTrash2, FiUsers, FiX } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const copy = {
  ar: {
    title: 'إدارة فريق الفنيين', hint: 'أضف فنيي فريقك وعدّل بياناتهم وتابع حملهم التشغيلي من مكان واحد.', loading: 'جارٍ تحميل الفريق...', retry: 'إعادة المحاولة', failed: 'تعذر تحميل الفريق.', denied: 'هذا الحساب لا يملك صلاحية إدارة فريق الفنيين.', empty: 'لا يوجد فنيون مرتبطون بهذا المدير.', technician: 'الفني', coverage: 'نطاق التغطية', ordinaryOrders: 'الطلبات العادية', followUp: 'المتابعة', projectOrders: 'طلبات المشاريع', add: 'إضافة فني', edit: 'تعديل', remove: 'حذف', cancel: 'إلغاء', save: 'حفظ التعديلات', create: 'إنشاء الحساب', firstName: 'الاسم الأول', lastName: 'اسم العائلة', email: 'البريد الإلكتروني', phone: 'رقم الجوال', password: 'كلمة المرور المؤقتة', passwordEdit: 'كلمة مرور مؤقتة جديدة (اختياري)', status: 'الحالة', available: 'متاح', busy: 'مشغول', notes: 'ملاحظات', required: 'أكمل جميع الحقول المطلوبة. كلمة المرور لا تقل عن 12 حرفًا.', confirmDelete: 'هل تريد حذف هذا الفني من فريقك؟', saved: 'تم حفظ بيانات الفريق.', deleted: 'تم حذف الفني.', passwordHint: 'سيُطلب من الفني اختيار كلمة مرور شخصية عند أول دخول، ولن تُطلب مرة أخرى بعد حفظها.'
  },
  en: {
    title: 'Technician team', hint: 'Add team technicians, edit their profiles, and monitor operational load in one place.', loading: 'Loading team...', retry: 'Retry', failed: 'Could not load the team.', denied: 'This account cannot manage a technician team.', empty: 'No technicians are linked to this manager.', technician: 'Technician', coverage: 'Coverage', ordinaryOrders: 'Ordinary orders', followUp: 'Follow-up', projectOrders: 'Project orders', add: 'Add technician', edit: 'Edit', remove: 'Delete', cancel: 'Cancel', save: 'Save changes', create: 'Create account', firstName: 'First name', lastName: 'Last name', email: 'Email', phone: 'Mobile number', password: 'Temporary password', passwordEdit: 'New temporary password (optional)', status: 'Status', available: 'Available', busy: 'Busy', notes: 'Notes', required: 'Complete all required fields. Password must be at least 12 characters.', confirmDelete: 'Delete this technician from your team?', saved: 'Team details saved.', deleted: 'Technician deleted.', passwordHint: 'The technician will choose a personal password on first sign-in and will not be asked again after saving it.'
  },
};

const emptyForm = { firstName: '', lastName: '', email: '', phone: '', password: '', status: 'available', notes: '' };
const statusOf = (error) => Number(error?.response?.status || error?.status || 0);
const splitName = (name = '') => { const parts = String(name).trim().split(/\s+/).filter(Boolean); return { firstName: parts.slice(0, -1).join(' ') || parts[0] || '', lastName: parts.length > 1 ? parts.at(-1) : '' }; };

export default function TechnicianTeamManagement({ lang = 'en', navigate }) {
  const ui = copy[lang] || copy.en;
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState('');
  const [generation, setGeneration] = useState(0);
  const [editingId, setEditingId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const requestGeneration = useRef(0);
  const retry = useCallback(() => setGeneration((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const current = ++requestGeneration.current;
    setLoading(true); setError(null);
    coreRepository.technicians.getTeamSummary({ signal: controller.signal }).then(
      (result) => { if (current !== requestGeneration.current) return; setMembers(Array.isArray(result?.members) ? result.members : []); setLoading(false); },
      (nextError) => { if (controller.signal.aborted || current !== requestGeneration.current) return; setError(nextError); setLoading(false); }
    );
    return () => controller.abort();
  }, [generation]);

  const closeForm = () => { setShowForm(false); setEditingId(''); setForm(emptyForm); setError(null); };
  const startCreate = () => { setEditingId(''); setForm(emptyForm); setShowForm(true); setNotice(''); };
  const startEdit = (member) => { const names = splitName(member.name); setEditingId(String(member.technicianId)); setForm({ ...emptyForm, ...names, email: member.email || '', phone: member.phone || '', status: member.status || 'available', notes: member.notes || '' }); setShowForm(true); setNotice(''); };
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault(); setError(null); setNotice('');
    if (!form.firstName.trim() || !form.lastName.trim() || !form.email.trim() || !form.phone.trim() || (!editingId && form.password.length < 12)) { setError(new Error(ui.required)); return; }
    setSaving(true);
    try {
      const payload = { ...form, firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: form.email.trim().toLowerCase(), phone: form.phone.trim(), ...(form.password ? { password: form.password } : {}) };
      if (editingId) await coreRepository.technicians.update(editingId, payload);
      else await coreRepository.technicians.create(payload);
      closeForm(); setNotice(ui.saved); retry();
    } catch (nextError) { setError(nextError); }
    finally { setSaving(false); }
  };

  const remove = async (member) => {
    if (!window.confirm(ui.confirmDelete)) return;
    setError(null); setNotice(''); setSaving(true);
    try { await coreRepository.technicians.delete(member.technicianId); setNotice(ui.deleted); retry(); }
    catch (nextError) { setError(nextError); }
    finally { setSaving(false); }
  };

  const teamMembers = members.filter((member) => member.teamRole === 'member');
  return (
    <section className="technician-team-management" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="technician-team-header"><div><h2><FiUsers /> {ui.title}</h2><p>{ui.hint}</p></div><div className="technician-team-header-actions"><button className="btn-secondary" onClick={startCreate} type="button"><FiPlus /> {ui.add}</button><button aria-label={ui.retry} className="btn-light" disabled={loading} onClick={retry} type="button"><FiRefreshCw /></button></div></header>
      {notice ? <div className="technician-team-notice" role="status">{notice}</div> : null}
      {error ? <div className="technician-team-alert" role="alert"><p>{statusOf(error) === 403 ? ui.denied : error?.response?.data?.message || error?.message || ui.failed}</p>{!showForm ? <button className="btn-light" onClick={retry} type="button"><FiRefreshCw /> {ui.retry}</button> : null}</div> : null}
      {showForm ? <form className="technician-team-form" onSubmit={submit}><div className="technician-team-form-head"><h3>{editingId ? ui.edit : ui.add}</h3><button aria-label={ui.cancel} className="btn-light" onClick={closeForm} type="button"><FiX /></button></div><div className="technician-team-form-grid"><label><span>{ui.firstName}</span><input className="input" onChange={update('firstName')} required value={form.firstName} /></label><label><span>{ui.lastName}</span><input className="input" onChange={update('lastName')} required value={form.lastName} /></label><label><span>{ui.email}</span><input autoComplete="off" className="input" onChange={update('email')} required type="email" value={form.email} /></label><label><span>{ui.phone}</span><input className="input" inputMode="tel" onChange={update('phone')} required value={form.phone} /></label><label><span>{editingId ? ui.passwordEdit : ui.password}</span><input autoComplete="new-password" className="input" minLength={12} onChange={update('password')} required={!editingId} type="password" value={form.password} /></label><label><span>{ui.status}</span><select className="input" onChange={update('status')} value={form.status}><option value="available">{ui.available}</option><option value="busy">{ui.busy}</option></select></label><label className="technician-team-notes"><span>{ui.notes}</span><textarea className="input" onChange={update('notes')} rows={3} value={form.notes} /></label></div><p className="muted">{ui.passwordHint}</p><div className="technician-team-form-actions"><button className="btn-light" onClick={closeForm} type="button">{ui.cancel}</button><button className="btn-primary" disabled={saving} type="submit">{editingId ? ui.save : ui.create}</button></div></form> : null}
      {loading && !members.length ? <div className="technician-team-state">{ui.loading}</div> : null}
      {!loading && !teamMembers.length && !error ? <div className="technician-team-state">{ui.empty}</div> : null}
      {teamMembers.length ? <div className="technician-team-table-wrap"><table className="technician-team-table"><thead><tr><th>{ui.technician}</th><th>{ui.coverage}</th><th>{ui.followUp}</th><th>{ui.ordinaryOrders}</th><th>{ui.projectOrders}</th><th>{ui.edit}</th></tr></thead><tbody>{teamMembers.map((member) => <tr key={member.technicianId}><td className="technician-team-identity"><strong>{member.name || `#${member.technicianId}`}</strong><small>{member.email || member.phone || '—'}</small></td><td className="technician-team-coverage">{(member.coverageKeys || []).join('، ') || '—'}</td><td className="technician-team-counts">{Number(member.followUpOrderCount || 0)}</td><td className="technician-team-actions"><button onClick={() => navigate(`/technician?technicianId=${member.technicianId}`)} type="button">{ui.ordinaryOrders}: {Number(member.activeOrderCount || 0)}</button></td><td className="technician-team-actions"><button onClick={() => navigate(`/technician/projects?technicianId=${member.technicianId}`)} type="button">{ui.projectOrders}: {Number(member.projectSiteCount || 0)}</button></td><td><div className="technician-team-row-actions"><button aria-label={ui.edit} className="btn-light" onClick={() => startEdit(member)} type="button"><FiEdit2 /></button><button aria-label={ui.remove} className="btn-light danger" disabled={saving} onClick={() => remove(member)} type="button"><FiTrash2 /></button></div></td></tr>)}</tbody></table></div> : null}
    </section>
  );
}
