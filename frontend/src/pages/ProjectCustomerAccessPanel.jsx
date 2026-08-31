import React, { useCallback, useEffect, useState } from 'react';
import { FiEye, FiUserCheck } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const copy = {
  ar: { title: 'صلاحيات عميل المشروع', hint: 'اربط حساب عميل موجود بهذا المشروع ليشاهد النسب والمراحل والأدلة المسموح بها فقط. إنشاء الحسابات وإدارة كلمات المرور يبقيان في إدارة الحسابات.', account: 'حساب العميل', choose: 'اختر حسابًا', evidence: 'السماح بعرض أدلة العميل', grant: 'ربط الحساب', active: 'نشط', revoked: 'ملغي', revoke: 'إلغاء الربط', restore: 'إعادة التفعيل', empty: 'لا توجد حسابات عميل مرتبطة.', failed: 'تعذر تحميل أو تحديث صلاحيات العميل.' },
  en: { title: 'Project customer access', hint: 'Link an existing customer account to this project so it sees only progress, stages, and permitted evidence. Account creation and passwords remain in account administration.', account: 'Customer account', choose: 'Choose account', evidence: 'Allow customer-visible evidence', grant: 'Link account', active: 'Active', revoked: 'Revoked', revoke: 'Revoke', restore: 'Restore', empty: 'No customer accounts are linked.', failed: 'Could not load or update customer access.' },
};

export default function ProjectCustomerAccessPanel({ projectId, lang = 'en' }) {
  const ui = copy[lang] || copy.en;
  const [access, setAccess] = useState([]); const [customers, setCustomers] = useState([]); const [userId, setUserId] = useState('');
  const [canViewEvidence, setCanViewEvidence] = useState(true); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setError('');
    try {
      const accessData = await coreRepository.projects.listCustomerAccess(projectId);
      setAccess(accessData.access || []);
      setCustomers(accessData.customers || []);
    } catch (nextError) { setError(nextError?.response?.data?.message || ui.failed); }
  }, [projectId, ui.failed]);
  useEffect(() => { void load(); }, [load]);

  const update = async (nextUserId, status, evidence = true) => {
    setBusy(true); setError('');
    try { await coreRepository.projects.setCustomerAccess(projectId, { userId: Number(nextUserId), status, canViewEvidence: evidence }); await load(); }
    catch (nextError) { setError(nextError?.response?.data?.message || ui.failed); }
    finally { setBusy(false); }
  };

  return <section className="project-panel project-customer-access">
    <div className="project-section-heading"><div><p><FiEye /> {ui.account}</p><h2>{ui.title}</h2></div><span>{ui.hint}</span></div>
    {error ? <p className="project-form-error" role="alert">{error}</p> : null}
    <form onSubmit={(event) => { event.preventDefault(); if (userId) void update(userId, 'active', canViewEvidence); }}>
      <label><span>{ui.account}</span><select required value={userId} onChange={(event) => setUserId(event.target.value)}><option value="">{ui.choose}</option>{customers.map((user) => <option key={user.id} value={user.id}>{user.name} — {user.email}</option>)}</select></label>
      <label className="project-execution-check"><input checked={canViewEvidence} type="checkbox" onChange={(event) => setCanViewEvidence(event.target.checked)} /> {ui.evidence}</label>
      <button disabled={busy || !userId} type="submit"><FiUserCheck /> {ui.grant}</button>
    </form>
    <div className="project-customer-access-list">{access.length ? access.map((item) => <article key={item.id}><div><strong>{item.users?.name || item.user_id}</strong><span>{item.users?.email || ''}</span></div><span className={`project-status project-status-${item.status === 'active' ? 'active' : 'canceled'}`}>{item.status === 'active' ? ui.active : ui.revoked}</span><button disabled={busy} type="button" onClick={() => update(item.user_id, item.status === 'active' ? 'revoked' : 'active', item.can_view_evidence)}>{item.status === 'active' ? ui.revoke : ui.restore}</button></article>) : <p className="project-muted">{ui.empty}</p>}</div>
  </section>;
}
