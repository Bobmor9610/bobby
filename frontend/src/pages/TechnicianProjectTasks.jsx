import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FiBriefcase, FiCalendar, FiMapPin, FiPhone, FiRefreshCw, FiTool } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';
import EvidenceUploadPreview from '../components/EvidenceUploadPreview';
import EvidenceCategoryPicker from '../components/EvidenceCategoryPicker';
import { ACTION_LABELS, localizedLabel, newIdempotencyKey } from '../utils/projectExecution';
import './TechnicianProjectTasks.css';

const FIELD_ACTIONS = new Set(['confirm_delivery', 'record_installation', 'resubmit_correction']);

const copy = {
  en: {
    title: 'Project tasks', eyebrow: 'Assigned school execution', hint: 'Search only after entering a school name or code. Actions are limited by the server to schools assigned to you.',
    search: 'Search assigned project tasks', searchPlaceholder: 'School name or code', submit: 'Search', loading: 'Loading assigned project tasks...', failed: 'Could not load project tasks.', retry: 'Retry', empty: 'No assigned project school matches this view.', devices: 'devices', date: 'Latest execution date', map: 'Open map', action: 'Complete field action', evidence: 'Installation evidence', evidenceHint: 'A photo or PDF is required for installation and correction.', cancel: 'Cancel', save: 'Submit action', saved: 'Project task updated.', changed: 'The school changed. Its latest state was loaded.', correction: 'Correction required', equipment: 'Equipment', project: 'Project', required: 'Add at least one evidence file.',
    categoryRequired: 'Choose a photo category before submitting.', tooManyFiles: 'Only the first 20 files were kept; the rest were not added.',
    scheduledDate: 'Scheduled installation', contacts: 'Contacts', engineer: 'Engineer', supervisor: 'Supervisor', guard: 'Guard',
  },
  ar: {
    title: 'مهام المشروع', eyebrow: 'تنفيذ المدارس المسندة', hint: 'يبدأ البحث بعد إدخال اسم المدرسة أو رمزها والضغط على ابحث. يحدد الخادم الإجراءات للمدارس المسندة لك فقط.',
    search: 'البحث في مهام المشروع المسندة', searchPlaceholder: 'اسم المدرسة أو رمزها', submit: 'ابحث', loading: 'جارٍ تحميل مهام المشروع...', failed: 'تعذر تحميل مهام المشروع.', retry: 'إعادة المحاولة', empty: 'لا توجد مدرسة مشروع مسندة تطابق العرض.', devices: 'جهاز', date: 'آخر تاريخ تنفيذ', map: 'فتح الخريطة', action: 'تنفيذ الإجراء الميداني', evidence: 'دليل التنفيذ', evidenceHint: 'الصورة أو PDF مطلوبة للتركيب وإعادة التصحيح.', cancel: 'إلغاء', save: 'حفظ الإجراء', saved: 'تم تحديث مهمة المشروع.', changed: 'تغير سجل المدرسة وتم تحميل حالته الأحدث.', correction: 'التصحيح المطلوب', equipment: 'الأجهزة', project: 'المشروع', required: 'أضف ملف دليل واحدًا على الأقل.',
    categoryRequired: 'اختر قسم الصور قبل الإرسال.', tooManyFiles: 'تم الاحتفاظ بأول 20 ملفًا فقط، ولم تتم إضافة الباقي.',
    scheduledDate: 'موعد التركيب المحدد', contacts: 'جهات الاتصال', engineer: 'المهندس', supervisor: 'المشرف', guard: 'الحارس',
  },
};

const EVIDENCE_CATEGORIES = ['serial_number', 'installation', 'old_unit', 'issues_extra_work'];

const taskLines = (task = {}) => {
  const byType = new Map();
  for (const line of task.baseline || []) byType.set(Number(line.equipment_type_id || line.equipmentTypeId), line);
  for (const line of task.equipment || []) {
    const key = Number(line.equipment_type_id || line.equipmentTypeId);
    byType.set(key, { ...(byType.get(key) || {}), ...line });
  }
  return [...byType.entries()].filter(([id]) => id > 0).map(([equipmentTypeId, line]) => {
    const type = line.project_equipment_types || line.equipmentType || {};
    return {
      equipmentTypeId,
      nameEn: type.name_en || line.name_en || type.code || `#${equipmentTypeId}`,
      nameAr: type.name_ar || line.name_ar || type.name_en || type.code || `#${equipmentTypeId}`,
      baseline: Number(line.baseline_unit_count ?? line.baselineUnitCount ?? 0),
      delivered: Number(line.delivered_unit_count ?? line.deliveredUnitCount ?? line.baseline_unit_count ?? 0),
    };
  });
};

const actionQuantities = (task, action) => taskLines(task).map((line) => ({
  equipmentTypeId: line.equipmentTypeId,
  deliveredUnits: action === 'confirm_delivery' ? line.baseline : line.delivered,
  ...(action === 'record_installation' || action === 'resubmit_correction' ? { installedUnits: line.baseline } : {}),
}));

const latestDate = (task) => task.execution?.installedAt || task.execution?.deliveredAt || task.execution?.assignedAt || task.execution?.updatedAt;
const mapUrl = (task) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(task.latitude != null && task.longitude != null ? `${task.latitude},${task.longitude}` : task.address || task.name || task.siteCode || '')}`;

function FieldActionDialog({ action, lang, onCancel, onSaved, task }) {
  const ui = copy[lang] || copy.en;
  const [evidence, setEvidence] = useState([]);
  const [evidenceCategory, setEvidenceCategory] = useState('');
  const [tooManyFiles, setTooManyFiles] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const needsEvidence = action !== 'confirm_delivery';
  const submit = async (event) => {
    event.preventDefault();
    if (needsEvidence && evidence.length === 0) { setError(ui.required); return; }
    if (evidence.length > 0 && !EVIDENCE_CATEGORIES.includes(evidenceCategory)) { setError(ui.categoryRequired); return; }
    setBusy(true); setError('');
    try {
      await coreRepository.projects.executeAction(task.projectId, {
        siteId: Number(task.siteId), expectedVersion: Number(task.execution?.version), action,
        quantities: actionQuantities(task, action), evidence,
        evidenceCategory: evidence.length > 0 ? evidenceCategory : undefined, idempotencyKey: newIdempotencyKey(),
      }, {
        onUploadProgress: (progressEvent) => {
          if (progressEvent.total) setUploadProgress(Math.round((progressEvent.loaded / progressEvent.total) * 100));
        },
      });
      await onSaved();
    } catch (nextError) {
      const conflict = Number(nextError?.response?.status) === 409;
      setError(conflict ? ui.changed : nextError?.response?.data?.message || nextError.message || ui.failed);
      if (conflict) await onSaved();
    } finally { setBusy(false); setUploadProgress(null); }
  };
  return <form className="technician-project-action" onSubmit={submit}>
    <header><div><small>{task.siteCode}</small><h3>{localizedLabel(ACTION_LABELS, action, lang)}</h3></div><button aria-label={ui.cancel} onClick={onCancel} type="button">×</button></header>
    {error ? <p role="alert">{error}</p> : null}
    <label><span>{ui.evidence}</span><small>{ui.evidenceHint}</small><input accept="image/jpeg,image/png,image/webp,application/pdf" multiple onChange={(event) => {
      const selected = Array.from(event.target.files || []);
      setTooManyFiles(selected.length > 20);
      setEvidence(selected.slice(0, 20));
    }} type="file" /></label>
    {tooManyFiles ? <p role="alert">{ui.tooManyFiles}</p> : null}
    {evidence.length > 0 ? <EvidenceCategoryPicker lang={lang} value={evidenceCategory} onChange={setEvidenceCategory} /> : null}
    <EvidenceUploadPreview
      files={evidence}
      lang={lang}
      onRemove={(index) => setEvidence((current) => current.filter((_, itemIndex) => itemIndex !== index))}
      uploadProgress={uploadProgress}
    />
    <footer><button onClick={onCancel} type="button">{ui.cancel}</button><button disabled={busy} type="submit">{ui.save}</button></footer>
  </form>;
}

export default function TechnicianProjectTasks({ lang = 'en' }) {
  const ui = copy[lang] || copy.en;
  const [tasks, setTasks] = useState([]);
  const [draftSearch, setDraftSearch] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState(null);
  const [reload, setReload] = useState(0);
  const load = useCallback(async (signal) => {
    setLoading(true); setError('');
    try {
      const data = await coreRepository.projects.listTechnicianTasks({ q: search, limit: 50 }, { signal });
      if (!signal.aborted) setTasks(data.tasks);
    } catch (nextError) {
      if (!signal.aborted) setError(nextError?.response?.data?.message || nextError.message || ui.failed);
    } finally { if (!signal.aborted) setLoading(false); }
  }, [search, ui.failed]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load, reload]);
  const totalDevices = useCallback((task) => taskLines(task).reduce((sum, line) => sum + line.baseline, 0), []);
  const cards = useMemo(() => tasks.map((task) => ({ task, actions: (task.capabilities?.actions || []).filter((action) => FIELD_ACTIONS.has(action)) })), [tasks]);

  return <section className="technician-project-tasks" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
    <header className="technician-project-tasks-head"><div><p className="eyebrow">{ui.eyebrow}</p><h2><FiBriefcase /> {ui.title}</h2><p>{ui.hint}</p></div></header>
    <form className="technician-project-search" onSubmit={(event) => { event.preventDefault(); setSearch(draftSearch.trim()); }}>
      <label><span>{ui.search}</span><input aria-label={ui.search} onChange={(event) => setDraftSearch(event.target.value)} placeholder={ui.searchPlaceholder} value={draftSearch} /></label>
      <button type="submit">{ui.submit}</button>
    </form>
    {error ? <div className="technician-project-state"><p role="alert">{error}</p><button onClick={() => setReload((value) => value + 1)} type="button"><FiRefreshCw /> {ui.retry}</button></div> : null}
    {message ? <p className="technician-project-message" role="status">{message}</p> : null}
    {loading ? <div className="technician-project-state">{ui.loading}</div> : null}
    {!loading && !error && !cards.length ? <div className="technician-project-state">{ui.empty}</div> : null}
    <div className="technician-project-card-grid">{cards.map(({ task, actions }) => <article className="technician-project-card" key={`${task.projectId}-${task.siteId}`}>
      <header><div><small>{task.siteCode || '—'}</small><h3>{task.name || task.siteCode}</h3></div><span>{task.execution?.stage || '—'}</span></header>
      <p><strong>{ui.project}:</strong> {task.project?.name || task.project?.project_code || '—'}</p>
      <div className="technician-project-facts"><span><FiTool /> <strong>{totalDevices(task)} {ui.devices}</strong></span><span><FiCalendar /> {latestDate(task) ? new Date(latestDate(task)).toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'en-US') : '—'}</span></div>
      {task.execution?.scheduledInstallationDate ? <p className="technician-project-scheduled-date"><FiCalendar /> <strong>{ui.scheduledDate}:</strong> {new Date(task.execution.scheduledInstallationDate).toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'en-US')}</p> : null}
      <div className="technician-project-equipment"><strong>{ui.equipment}</strong>{taskLines(task).map((line) => <span key={line.equipmentTypeId}>{lang === 'ar' ? line.nameAr : line.nameEn}: {line.baseline}</span>)}</div>
      <div className="technician-project-contacts"><strong><FiPhone /> {ui.contacts}</strong>{[['engineerPhone', 'engineer_phone', ui.engineer], ['supervisorPhone', 'supervisor_phone', ui.supervisor], ['guardPhone', 'guard_phone', ui.guard]].map(([camel, snake, label]) => (task[camel] || task[snake]) ? <a href={`tel:${task[camel] || task[snake]}`} key={snake}>{label}: {task[camel] || task[snake]}</a> : null)}</div>
      {task.execution?.stage === 'correction_required' && task.execution?.correctionReason ? <p className="technician-project-correction"><strong>{ui.correction}:</strong> {task.execution.correctionReason}</p> : null}
      <footer><a href={mapUrl(task)} rel="noreferrer" target="_blank"><FiMapPin /> {ui.map}</a>{actions.map((action) => <button key={action} onClick={() => setSelected({ task, action })} type="button">{localizedLabel(ACTION_LABELS, action, lang)}</button>)}</footer>
    </article>)}</div>
    {selected ? <FieldActionDialog action={selected.action} lang={lang} onCancel={() => setSelected(null)} onSaved={async () => { setSelected(null); setMessage(ui.saved); setReload((value) => value + 1); }} task={selected.task} /> : null}
  </section>;
}
