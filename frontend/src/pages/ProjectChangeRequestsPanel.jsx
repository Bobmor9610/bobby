import React, { useCallback, useEffect, useMemo, useState } from 'react';
import coreRepository from '../repositories/coreRepository';
import useProjectQuery from '../hooks/useProjectQuery';

const copy = {
  en: {
    title: 'Change requests', subtitle: 'Review impact before a baseline change is approved and applied.', loading: 'Loading change requests...', retry: 'Retry', newRequest: 'New change request', type: 'Change type', base: 'Base version ID', proposed: 'Proposed version ID', reason: 'Reason', impact: 'Expected impact', before: 'Before', after: 'After', save: 'Save request draft', edit: 'Edit draft', proposeAction: 'Propose request', approve: 'Approve', reject: 'Reject', apply: 'Apply approved change', empty: 'No change requests.', status: 'Status', version: 'Version', confirmApprove: 'Approve this change request?', confirmReject: 'Reject this change request?', confirmApply: 'Apply this approved request and publish its configuration?', rejectionReason: 'Enter the rejection reason', saved: 'Change request saved.', proposedMessage: 'Change request proposed.', approved: 'Change request approved.', rejected: 'Change request rejected.', applied: 'Approved change applied.', conflict: 'This request changed on the server. Your draft inputs remain available; review before/after and retry.',
  },
  ar: {
    title: 'طلبات التغيير', subtitle: 'مراجعة الأثر قبل اعتماد وتطبيق أي تغيير على خط الأساس.', loading: 'جارٍ تحميل طلبات التغيير...', retry: 'إعادة المحاولة', newRequest: 'طلب تغيير جديد', type: 'نوع التغيير', base: 'معرف الإصدار الأساسي', proposed: 'معرف الإصدار المقترح', reason: 'السبب', impact: 'الأثر المتوقع', before: 'قبل', after: 'بعد', save: 'حفظ مسودة الطلب', edit: 'تعديل المسودة', proposeAction: 'اقتراح الطلب', approve: 'اعتماد', reject: 'رفض', apply: 'تطبيق التغيير المعتمد', empty: 'لا توجد طلبات تغيير.', status: 'الحالة', version: 'الإصدار', confirmApprove: 'هل تريد اعتماد طلب التغيير؟', confirmReject: 'هل تريد رفض طلب التغيير؟', confirmApply: 'هل تريد تطبيق الطلب ونشر إصداره؟', rejectionReason: 'أدخل سبب الرفض', saved: 'حُفظ طلب التغيير.', proposedMessage: 'أُرسل طلب التغيير.', approved: 'اعتُمد طلب التغيير.', rejected: 'رُفض طلب التغيير.', applied: 'طُبق التغيير المعتمد.', conflict: 'تغير الطلب في الخادم. بقيت مدخلات المسودة؛ راجع قبل وبعد ثم أعد المحاولة.',
  },
};

const emptyDraft = { changeRequestId: null, expectedVersion: 0, requestType: 'quantity', baseConfigurationVersionId: '', proposedConfigurationVersionId: '', reason: '', expectedImpact: '', before: {}, after: {} };

export default function ProjectChangeRequestsPanel({ projectId, role, lang = 'en' }) {
  const ui = copy[lang] || copy.en;
  const isAdmin = role === 'admin';
  const [draft, setDraft] = useState(emptyDraft);
  const [requests, setRequests] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const load = useCallback((signal, id) => coreRepository.projects.listChangeRequests(id, { page: 1, pageSize: 100 }, { signal }), []);
  const query = useProjectQuery(load, [projectId]);

  useEffect(() => { if (query.data) setRequests((query.data.changeRequests || []).map(normalizeRequest)); }, [query.data]);
  const ordered = useMemo(() => [...requests].sort((left, right) => Number(right.id) - Number(left.id)), [requests]);

  const run = async (key, operation, successMessage) => {
    setBusy(key); setError(''); setMessage('');
    try { await operation(); setMessage(successMessage); await query.reload(); }
    catch (nextError) {
      const conflict = Number(nextError?.response?.status || 0) === 409;
      setError(conflict ? ui.conflict : errorMessage(nextError));
      if (conflict) await query.reload();
    }
    finally { setBusy(''); }
  };

  const save = () => run('save', async () => {
    const baseConfigurationVersionId = Number(draft.baseConfigurationVersionId);
    const proposedConfigurationVersionId = Number(draft.proposedConfigurationVersionId);
    const comparison = await coreRepository.projects.compareVersions(projectId, {
      baseVersionId: baseConfigurationVersionId,
      targetVersionId: proposedConfigurationVersionId,
    }, {});
    const result = await coreRepository.projects.saveChangeRequest(projectId, {
      ...draft,
      expectedVersion: Number(draft.expectedVersion),
      baseConfigurationVersionId,
      proposedConfigurationVersionId,
      before: summarizeSnapshot(comparison.before),
      after: { ...summarizeSnapshot(comparison.after), changes: comparisonDelta(comparison.before, comparison.after) },
    });
    setDraft(requestToDraft(normalizeRequest(result)));
  }, ui.saved);
  const propose = (request) => run(`propose-${request.id}`, () => coreRepository.projects.proposeChangeRequest(projectId, request.id, { expectedVersion: request.version }, commandKey()), ui.proposedMessage);
  const decide = (request, decision) => {
    const decisionReason = decision === 'rejected' ? String(window.prompt(ui.rejectionReason) || '').trim() : '';
    if (decision === 'rejected' && !decisionReason) return;
    if (!window.confirm(decision === 'approved' ? ui.confirmApprove : ui.confirmReject)) return;
    void run(`${decision}-${request.id}`, () => coreRepository.projects.decideChangeRequest(projectId, request.id, { expectedVersion: request.version, decision, decisionReason }, commandKey()), decision === 'approved' ? ui.approved : ui.rejected);
  };
  const apply = (request) => {
    if (!window.confirm(ui.confirmApply)) return;
    void run(`apply-${request.id}`, async () => {
      const snapshot = await coreRepository.projects.getConfiguration(projectId, { configurationVersionId: request.proposedConfigurationVersionId }, {});
      await coreRepository.projects.applyChangeRequest(projectId, request.id, { expectedVersion: request.version, expectedConfigurationVersion: snapshot.configuration.version }, commandKey());
    }, ui.applied);
  };

  if (query.loading && !requests.length) return <section className="project-change-requests project-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'} role="status">{ui.loading}</section>;
  if (query.error && !requests.length) return <section className="project-change-requests project-panel" dir={lang === 'ar' ? 'rtl' : 'ltr'}><p role="alert">{errorMessage(query.error)}</p><button type="button" onClick={query.reload}>{ui.retry}</button></section>;

  return <section className="project-change-requests" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
    <header className="project-panel project-change-header"><div><h2>{ui.title}</h2><p>{ui.subtitle}</p></div></header>
    {error ? <p className="project-configuration-alert" role="alert">{error}</p> : null}{message ? <p className="project-configuration-message" role="status">{message}</p> : null}
    <section className="project-panel project-change-form"><h3>{ui.newRequest}</h3><div className="project-change-form-grid">
      <label>{ui.type}<select value={draft.requestType} onChange={(event) => setDraft((current) => ({ ...current, requestType: event.target.value }))}><option value="quantity">quantity</option><option value="area">area</option><option value="equipment">equipment</option><option value="date">date</option><option value="capacity">capacity</option><option value="site">site</option><option value="grouped">grouped</option></select></label>
      <label>{ui.base}<input type="number" min="1" value={draft.baseConfigurationVersionId} onChange={(event) => setDraft((current) => ({ ...current, baseConfigurationVersionId: event.target.value }))} /></label>
      <label>{ui.proposed}<input type="number" min="1" value={draft.proposedConfigurationVersionId} onChange={(event) => setDraft((current) => ({ ...current, proposedConfigurationVersionId: event.target.value }))} /></label>
      <label className="project-change-wide">{ui.reason}<textarea maxLength="1000" value={draft.reason} onChange={(event) => setDraft((current) => ({ ...current, reason: event.target.value }))} /></label>
      <label className="project-change-wide">{ui.impact}<textarea maxLength="2000" value={draft.expectedImpact} onChange={(event) => setDraft((current) => ({ ...current, expectedImpact: event.target.value }))} /></label>
    </div><div className="project-configuration-actions"><button type="button" disabled={Boolean(busy) || !draft.reason.trim() || !Number(draft.baseConfigurationVersionId) || !Number(draft.proposedConfigurationVersionId)} onClick={save}>{ui.save}</button></div></section>
    <div className="project-change-list">{ordered.length ? ordered.map((request) => <article className="project-panel project-change-card project-long-row" key={request.id}>
      <header><div><strong>#{request.id} · {request.requestType}</strong><span>{ui.status}: {request.status} · {ui.version}: {request.version}</span></div></header><p>{request.reason}</p><small>{request.expectedImpact}</small>
      <div className="project-change-comparison"><div><h4>{ui.before}</h4><pre>{JSON.stringify(request.before, null, 2)}</pre></div><div><h4>{ui.after}</h4><pre>{JSON.stringify(request.after, null, 2)}</pre></div></div>
      <div className="project-configuration-actions">
        {request.status === 'draft' ? <><button type="button" disabled={Boolean(busy)} onClick={() => setDraft(requestToDraft(request))}>{ui.edit}</button><button type="button" disabled={Boolean(busy)} onClick={() => propose(request)}>{ui.proposeAction}</button></> : null}
        {isAdmin && request.status === 'proposed' ? <><button type="button" disabled={Boolean(busy)} onClick={() => decide(request, 'approved')}>{ui.approve}</button><button type="button" disabled={Boolean(busy)} onClick={() => decide(request, 'rejected')}>{ui.reject}</button></> : null}
        {isAdmin && request.status === 'approved' ? <button type="button" disabled={Boolean(busy)} onClick={() => apply(request)}>{ui.apply}</button> : null}
      </div>
    </article>) : <p className="project-panel">{ui.empty}</p>}</div>
  </section>;
}

function normalizeRequest(row) {
  return { id: Number(row.id || row.changeRequestId), requestType: row.requestType || row.request_type || '', baseConfigurationVersionId: Number(row.baseConfigurationVersionId || row.base_configuration_version_id), proposedConfigurationVersionId: Number(row.proposedConfigurationVersionId || row.proposed_configuration_version_id), reason: row.reason || '', expectedImpact: row.expectedImpact || row.expected_impact || '', before: row.before || row.before_json || {}, after: row.after || row.after_json || {}, status: row.status || '', version: Number(row.version || 0) };
}
function requestToDraft(request) { return { changeRequestId: request.id, expectedVersion: request.version, requestType: request.requestType, baseConfigurationVersionId: request.baseConfigurationVersionId, proposedConfigurationVersionId: request.proposedConfigurationVersionId, reason: request.reason, expectedImpact: request.expectedImpact, before: request.before, after: request.after }; }
function summarizeSnapshot(snapshot = {}) {
  const targets = snapshot.targets || [];
  const siteTargets = snapshot.siteTargets || [];
  return {
    configurationVersionId: Number(snapshot.version?.id || 0) || null,
    versionNumber: Number(snapshot.version?.versionNumber || 0),
    areaCount: (snapshot.areas || []).length,
    targetUnits: targets.reduce((total, item) => total + Number(item.targetUnits || 0), 0),
    targetSchools: targets.reduce((total, item) => total + Number(item.targetSchools || 0), 0),
    baselineUnits: siteTargets.reduce((total, item) => total + Number(item.baselineUnits || 0), 0),
    siteCount: new Set(siteTargets.map((item) => Number(item.siteId))).size,
  };
}
function comparisonDelta(before = {}, after = {}) {
  const targetKey = (item) => `${item.projectAreaId}:${item.equipmentTypeId}`;
  const beforeTargets = new Map((before.targets || []).map((item) => [targetKey(item), item]));
  const afterTargets = new Map((after.targets || []).map((item) => [targetKey(item), item]));
  const targetChanges = [];
  for (const key of new Set([...beforeTargets.keys(), ...afterTargets.keys()])) {
    const previous = beforeTargets.get(key);
    const next = afterTargets.get(key);
    const previousUnits = Number(previous?.targetUnits || 0);
    const nextUnits = Number(next?.targetUnits || 0);
    const previousSchools = Number(previous?.targetSchools || 0);
    const nextSchools = Number(next?.targetSchools || 0);
    if (!previous || !next || previousUnits !== nextUnits || previousSchools !== nextSchools) {
      targetChanges.push({ key, previousUnits, nextUnits, previousSchools, nextSchools });
    }
  }
  return { targetChanges: targetChanges.slice(0, 100), omittedTargetChanges: Math.max(0, targetChanges.length - 100) };
}
function commandKey() { return window.crypto?.randomUUID?.() || `change-${Date.now()}-${Math.random().toString(16).slice(2)}`; }
function errorMessage(error) { return error?.response?.data?.message || error?.message || 'Unable to process change requests.'; }
