import React, { useCallback, useEffect, useState } from 'react';
import { FiShield, FiUploadCloud, FiUserCheck } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';

const copy = {
  ar: {
    accessTitle: 'صلاحيات رافع ملفات المشروع', accessHint: 'اربط حساب رافع Excel بهذا المشروع للمعاينة والتحقق فقط دون اعتماد الاستيراد.',
    choose: 'اختر حساب رافع ملفات', grant: 'منح الصلاحية', active: 'نشط', revoked: 'مسحوب', revoke: 'سحب', restore: 'إعادة التفعيل',
    auditTitle: 'سجل تدقيق المشروع', auditHint: 'أحداث هذا المشروع فقط، مفلترة بمعرّف المشروع المنظم.', action: 'الإجراء', allActions: 'كل الإجراءات', apply: 'تطبيق', emptyAccess: 'لا توجد صلاحيات رفع مرتبطة.', emptyAudit: 'لا توجد أحداث تدقيق مطابقة.', failed: 'تعذر تحميل أو تحديث صلاحيات المشروع وسجل التدقيق.',
  },
  en: {
    accessTitle: 'Project uploader access', accessHint: 'Link an Excel uploader to this project for preview and validation only, never import commit.',
    choose: 'Choose uploader account', grant: 'Grant access', active: 'Active', revoked: 'Revoked', revoke: 'Revoke', restore: 'Restore',
    auditTitle: 'Project audit trail', auditHint: 'Only this project’s events, filtered by the structured project identifier.', action: 'Action', allActions: 'All actions', apply: 'Apply', emptyAccess: 'No uploader access is linked.', emptyAudit: 'No matching project audit events.', failed: 'Could not load or update project access and audit.',
  },
};

export default function ProjectAccessAuditPanel({ projectId, lang = 'en' }) {
  const ui = copy[lang] || copy.en;
  const [accessData, setAccessData] = useState({ access: [], uploaders: [] });
  const [auditData, setAuditData] = useState({ auditEntries: [], page: 1, totalPages: 0 });
  const [userId, setUserId] = useState('');
  const [actionDraft, setActionDraft] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [nextAccess, nextAudit] = await Promise.all([
        coreRepository.projects.listUploaderAccess(projectId),
        coreRepository.projects.listProjectAudit(projectId, { page, pageSize: 50, action }),
      ]);
      setAccessData({ access: nextAccess.access || [], uploaders: nextAccess.uploaders || [] });
      setAuditData(nextAudit);
    } catch (nextError) {
      setError(nextError?.response?.data?.message || ui.failed);
    }
  }, [action, page, projectId, ui.failed]);

  useEffect(() => { void load(); }, [load]);

  const update = async ({ nextUserId, status, expectedVersion }) => {
    setBusy(true);
    setError('');
    try {
      await coreRepository.projects.setUploaderAccess(projectId, {
        userId: Number(nextUserId),
        status,
        expectedVersion: Number(expectedVersion),
      });
      await load();
    } catch (nextError) {
      setError(nextError?.response?.data?.message || ui.failed);
    } finally {
      setBusy(false);
    }
  };

  return <section className="project-access-audit-grid">
    <article className="project-panel project-customer-access">
      <div className="project-section-heading"><div><p><FiUploadCloud /> Excel</p><h2>{ui.accessTitle}</h2></div><span>{ui.accessHint}</span></div>
      {error ? <p className="project-form-error" role="alert">{error}</p> : null}
      <form onSubmit={(event) => { event.preventDefault(); if (userId) { const existing = accessData.access.find((item) => String(item.user_id) === String(userId)); void update({ nextUserId: userId, status: 'active', expectedVersion: existing?.version || 0 }); } }}>
        <label><span>{ui.choose}</span><select value={userId} onChange={(event) => setUserId(event.target.value)}><option value="">{ui.choose}</option>{accessData.uploaders.map((user) => <option key={user.id} value={user.id}>{user.name} — {user.email}</option>)}</select></label>
        <button disabled={busy || !userId} type="submit"><FiUserCheck /> {ui.grant}</button>
      </form>
      <div className="project-customer-access-list">{accessData.access.length ? accessData.access.map((item) => <article key={item.id}><div><strong>{item.users?.name || item.user_id}</strong><span>{item.users?.email || ''}</span></div><span className={`project-status project-status-${item.status === 'active' ? 'active' : 'canceled'}`}>{item.status === 'active' ? ui.active : ui.revoked}</span><button disabled={busy} type="button" onClick={() => void update({ nextUserId: item.user_id, status: item.status === 'active' ? 'revoked' : 'active', expectedVersion: item.version })}>{item.status === 'active' ? ui.revoke : ui.restore}</button></article>) : <p className="project-muted">{ui.emptyAccess}</p>}</div>
    </article>
    <article className="project-panel project-audit-panel">
      <div className="project-section-heading"><div><p><FiShield /> Audit</p><h2>{ui.auditTitle}</h2></div><span>{ui.auditHint}</span></div>
      <form onSubmit={(event) => { event.preventDefault(); setPage(1); setAction(actionDraft.trim()); }}><label><span>{ui.action}</span><input value={actionDraft} placeholder={ui.allActions} onChange={(event) => setActionDraft(event.target.value)} /></label><button type="submit">{ui.apply}</button></form>
      <div className="project-customer-access-list">{(auditData.auditEntries || []).length ? auditData.auditEntries.map((entry) => <article key={entry.id}><div><strong>{entry.action || entry.event_type}</strong><span>{entry.target_label || entry.target_type || '—'}</span><small>{entry.actor_name || entry.actor_email || '—'}</small></div></article>) : <p className="project-muted">{ui.emptyAudit}</p>}</div>
      <nav className="project-registry-pagination" aria-label={ui.auditTitle}><button disabled={page <= 1} type="button" onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</button><span aria-current="page">{page}</span><button disabled={page >= Number(auditData.totalPages || 0)} type="button" onClick={() => setPage((value) => value + 1)}>›</button></nav>
    </article>
  </section>;
}
