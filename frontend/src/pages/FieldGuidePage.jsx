import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FiArrowDown, FiArrowUp, FiBookOpen, FiPlus, FiRefreshCw, FiTrash2, FiUpload, FiUsers } from 'react-icons/fi';
import { useLang } from '../context/LangContext';
import {
  FIELD_GUIDE_CATEGORIES,
  buildFieldGuidePublishBody,
  draftFromGuide,
  emptyFieldGuideSection,
  fieldGuideApi,
  fieldGuideCategoryLabel,
  fieldGuideErrorMessage,
  validateFieldGuideDraft,
} from '../services/fieldGuideApi';

const copyByLanguage = {
  ar: {
    title: 'دليل الفني',
    hint: 'لائحة الخصومات وطريقة استخدام التطبيق والتعامل مع العملاء. كل نسخة منشورة ثابتة لا تُعدّل، والفني يوافق عليها من التطبيق.',
    refresh: 'تحديث', loading: 'جارٍ التحميل...', loadError: 'تعذر تحميل دليل الفني.',
    nothing: 'لم تُنشر أي نسخة بعد. ابدأ نسخة جديدة أو استورد ملف الدليل.',
    current: 'النسخة الحالية', version: 'النسخة', published: 'نُشرت', by: 'بواسطة', accepted: 'وافق',
    sections: 'الأقسام', history: 'سجل النسخ', changeNote: 'ما الذي تغيّر',
    showAcks: 'الموافقات', hideAcks: 'إخفاء الموافقات', acksLoading: 'جارٍ تحميل الموافقات...',
    notYet: 'لم يوافق بعد', acceptedAt: 'وافق في', acksSummary: (done, total) => `وافق ${done} من ${total} فني`,
    newVersion: 'نسخة جديدة', cancel: 'إلغاء', importJson: 'استيراد ملف JSON', importError: 'الملف ليس دليلًا صالحًا بصيغة JSON.',
    editorTitle: (v) => `تحرير النسخة ${v}`, guideTitle: 'عنوان الدليل', changeNoteField: 'ملاحظة التغيير (تظهر للفني)',
    requiresAck: 'يجب على الفني الموافقة على هذه النسخة',
    section: 'القسم', sectionId: 'المعرّف', category: 'التصنيف', titleAr: 'العنوان (عربي)', bodyAr: 'النص (عربي)',
    otherLanguages: 'الإنجليزية والأردية (اختياري)', titleEn: 'العنوان (إنجليزي)', bodyEn: 'النص (إنجليزي)', titleUr: 'العنوان (أردو)', bodyUr: 'النص (أردو)',
    addSection: 'إضافة قسم', moveUp: 'تحريك لأعلى', moveDown: 'تحريك لأسفل', remove: 'حذف القسم',
    publish: 'نشر النسخة', publishing: 'جارٍ النشر...', fixFirst: 'صحّح ما يلي قبل النشر:',
    confirmPublish: (v) => `نشر النسخة ${v}؟ لا يمكن تعديل النسخة أو حذفها بعد النشر، وسيُطلب من كل فني الموافقة عليها.`,
    confirmPublishNoAck: (v) => `نشر النسخة ${v}؟ لا يمكن تعديل النسخة أو حذفها بعد النشر.`,
    publishedOk: (v) => `نُشرت النسخة ${v}.`,
  },
  en: {
    title: 'Technician field guide',
    hint: 'Deduction rules, how to use the app, and customer conduct. Every published version is fixed and cannot be edited; technicians accept it in the app.',
    refresh: 'Refresh', loading: 'Loading...', loadError: 'Could not load the field guide.',
    nothing: 'No version has been published yet. Start a new version or import the guide file.',
    current: 'Current version', version: 'Version', published: 'Published', by: 'by', accepted: 'Accepted',
    sections: 'Sections', history: 'Version history', changeNote: 'What changed',
    showAcks: 'Acceptances', hideAcks: 'Hide acceptances', acksLoading: 'Loading acceptances...',
    notYet: 'Not accepted yet', acceptedAt: 'Accepted', acksSummary: (done, total) => `${done} of ${total} technicians accepted`,
    newVersion: 'New version', cancel: 'Cancel', importJson: 'Import JSON file', importError: 'The file is not a valid guide JSON file.',
    editorTitle: (v) => `Editing version ${v}`, guideTitle: 'Guide title', changeNoteField: 'Change note (shown to technicians)',
    requiresAck: 'Technicians must accept this version',
    section: 'Section', sectionId: 'Id', category: 'Category', titleAr: 'Title (Arabic)', bodyAr: 'Text (Arabic)',
    otherLanguages: 'English and Urdu (optional)', titleEn: 'Title (English)', bodyEn: 'Text (English)', titleUr: 'Title (Urdu)', bodyUr: 'Text (Urdu)',
    addSection: 'Add section', moveUp: 'Move up', moveDown: 'Move down', remove: 'Remove section',
    publish: 'Publish version', publishing: 'Publishing...', fixFirst: 'Fix the following before publishing:',
    confirmPublish: (v) => `Publish version ${v}? A published version cannot be edited or deleted, and every technician will be asked to accept it.`,
    confirmPublishNoAck: (v) => `Publish version ${v}? A published version cannot be edited or deleted.`,
    publishedOk: (v) => `Version ${v} was published.`,
  },
};

// Server instants are UTC; show them in the viewer's local time as YYYY-MM-DD HH:mm.
export const formatDate = (value) => {
  const date = new Date(value || '');
  if (!value || Number.isNaN(date.getTime())) return '—';
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

function AcknowledgementList({ version, api, copy }) {
  const [state, setState] = useState({ loading: true, error: '', technicians: [] });
  const { lang } = useLang();
  useEffect(() => {
    const controller = new AbortController();
    api.readAcknowledgements(version, { signal: controller.signal })
      .then((data) => setState({ loading: false, error: '', technicians: data.technicians || [] }))
      .catch((error) => { if (!controller.signal.aborted) setState({ loading: false, error: fieldGuideErrorMessage(error, lang), technicians: [] }); });
    return () => controller.abort();
  }, [api, version, lang]);
  if (state.loading) return <p className="muted">{copy.acksLoading}</p>;
  if (state.error) return <div className="technician-order-alert" role="alert">{state.error}</div>;
  const done = state.technicians.filter((entry) => entry.acknowledgedAt).length;
  return (
    <div className="field-guide-acks">
      <p><strong>{copy.acksSummary(done, state.technicians.length)}</strong></p>
      <ul>
        {state.technicians.map((entry) => (
          <li key={entry.userId}>
            <span>{entry.name || `#${entry.userId}`}</span>{' — '}
            {entry.acknowledgedAt
              ? <span className="status-badge success">{copy.acceptedAt} {formatDate(entry.acknowledgedAt)}</span>
              : <span className="status-badge pending">{copy.notYet}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SectionEditor({ section, index, count, copy, lang, onChange, onMove, onRemove }) {
  const setText = (group, locale) => (event) => onChange({ ...section, [group]: { ...section[group], [locale]: event.target.value } });
  const field = (label, group, locale, multiline) => (
    <label className="field-guide-field">
      <span>{label}</span>
      {multiline
        ? <textarea dir={locale === 'en' ? 'ltr' : 'rtl'} onChange={setText(group, locale)} rows={multiline} value={section[group]?.[locale] || ''} />
        : <input dir={locale === 'en' ? 'ltr' : 'rtl'} onChange={setText(group, locale)} type="text" value={section[group]?.[locale] || ''} />}
    </label>
  );
  return (
    <fieldset className="panel field-guide-section-editor">
      <legend>{copy.section} {index + 1}</legend>
      <div className="field-guide-row">
        <label className="field-guide-field">
          <span>{copy.category}</span>
          <select onChange={(event) => onChange({ ...section, category: event.target.value })} value={section.category}>
            {FIELD_GUIDE_CATEGORIES.map((category) => <option key={category} value={category}>{fieldGuideCategoryLabel(category, lang)}</option>)}
          </select>
        </label>
        <label className="field-guide-field">
          <span>{copy.sectionId}</span>
          <input dir="ltr" onChange={(event) => onChange({ ...section, id: event.target.value })} type="text" value={section.id} />
        </label>
        <div className="field-guide-section-actions">
          <button aria-label={copy.moveUp} className="btn-light" disabled={index === 0} onClick={() => onMove(-1)} title={copy.moveUp} type="button"><FiArrowUp aria-hidden="true" /></button>
          <button aria-label={copy.moveDown} className="btn-light" disabled={index === count - 1} onClick={() => onMove(1)} title={copy.moveDown} type="button"><FiArrowDown aria-hidden="true" /></button>
          <button aria-label={copy.remove} className="btn-light" disabled={count === 1} onClick={onRemove} title={copy.remove} type="button"><FiTrash2 aria-hidden="true" /></button>
        </div>
      </div>
      {field(copy.titleAr, 'title', 'ar')}
      {field(copy.bodyAr, 'body', 'ar', 8)}
      <details>
        <summary>{copy.otherLanguages}</summary>
        {field(copy.titleEn, 'title', 'en')}
        {field(copy.bodyEn, 'body', 'en', 6)}
        {field(copy.titleUr, 'title', 'ur')}
        {field(copy.bodyUr, 'body', 'ur', 6)}
      </details>
    </fieldset>
  );
}

export default function FieldGuidePage({ api = fieldGuideApi, confirm = (message) => window.confirm(message) }) {
  const { lang } = useLang();
  const copy = copyByLanguage[lang === 'ar' ? 'ar' : 'en'];
  const [state, setState] = useState({ loading: true, error: '', current: null, versions: [] });
  const [openAcks, setOpenAcks] = useState(null);
  const [draft, setDraft] = useState(null);
  const [baseVersion, setBaseVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [showProblems, setShowProblems] = useState(false);
  const fileInput = useRef(null);

  const load = useCallback(async () => {
    setState((previous) => ({ ...previous, loading: true, error: '' }));
    try {
      const data = await api.readAdmin();
      setState({ loading: false, error: '', current: data.current || null, versions: data.versions || [] });
    } catch (error) {
      setState((previous) => ({ ...previous, loading: false, error: fieldGuideErrorMessage(error, lang) || copy.loadError }));
    }
  }, [api, lang, copy.loadError]);

  useEffect(() => { load(); }, [load]);

  const currentVersion = Number(state.current?.version || 0);
  const startEditing = () => {
    setDraft(draftFromGuide(state.current));
    setBaseVersion(currentVersion);
    setShowProblems(false);
    setFeedback(null);
  };

  const importFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sections)) throw new Error('shape');
      const next = draftFromGuide(parsed);
      next.changeNote = typeof parsed.changeNote === 'string' ? parsed.changeNote : '';
      setDraft(next);
      setBaseVersion(currentVersion);
      setShowProblems(false);
      setFeedback(null);
    } catch {
      setFeedback({ kind: 'error', message: copy.importError });
    }
  };

  const updateSection = (index, next) => setDraft((previous) => ({ ...previous, sections: previous.sections.map((section, i) => (i === index ? next : section)) }));
  const moveSection = (index, delta) => setDraft((previous) => {
    const sections = [...previous.sections];
    const [moved] = sections.splice(index, 1);
    sections.splice(index + delta, 0, moved);
    return { ...previous, sections };
  });
  const removeSection = (index) => setDraft((previous) => ({ ...previous, sections: previous.sections.filter((_, i) => i !== index) }));
  const addSection = () => setDraft((previous) => {
    const ids = new Set(previous.sections.map((section) => section.id));
    let n = previous.sections.length + 1;
    while (ids.has(`section-${n}`)) n += 1;
    return { ...previous, sections: [...previous.sections, emptyFieldGuideSection(n)] };
  });

  const problems = draft ? validateFieldGuideDraft(draft) : [];
  const nextVersion = baseVersion + 1;

  const publish = async () => {
    setShowProblems(true);
    if (problems.length) return;
    const message = draft.requiresAcknowledgement ? copy.confirmPublish(nextVersion) : copy.confirmPublishNoAck(nextVersion);
    if (!confirm(message)) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await api.publish(buildFieldGuidePublishBody(draft, baseVersion));
      const published = Number(result?.guide?.version || result?.version || nextVersion);
      setDraft(null);
      setFeedback({ kind: 'success', message: copy.publishedOk(published) });
      await load();
    } catch (error) {
      setFeedback({ kind: 'error', message: fieldGuideErrorMessage(error, lang) });
    } finally {
      setBusy(false);
    }
  };

  const current = state.current;
  return (
    <section className="page-shell field-guide-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="panel closure-monitor-head">
        <div>
          <h1><FiBookOpen aria-hidden="true" /> {copy.title}</h1>
          <p className="muted">{copy.hint}</p>
        </div>
        <div className="field-guide-head-actions">
          <button className="btn-light" disabled={state.loading} onClick={load} type="button">
            <FiRefreshCw aria-hidden="true" /> {state.loading ? copy.loading : copy.refresh}
          </button>
          {!draft ? (
            <>
              <button className="btn-primary" disabled={state.loading} onClick={startEditing} type="button"><FiPlus aria-hidden="true" /> {copy.newVersion}</button>
              <button className="btn-light" disabled={state.loading} onClick={() => fileInput.current?.click()} type="button"><FiUpload aria-hidden="true" /> {copy.importJson}</button>
              <input accept="application/json,.json" aria-label={copy.importJson} hidden onChange={importFile} ref={fileInput} type="file" />
            </>
          ) : null}
        </div>
      </header>

      {state.error ? <div className="technician-order-alert" role="alert">{state.error}</div> : null}
      {feedback ? <div className={feedback.kind === 'error' ? 'closure-feedback-error' : 'closure-feedback-success'} role={feedback.kind === 'error' ? 'alert' : 'status'}>{feedback.message}</div> : null}

      {draft ? (
        <form className="panel field-guide-editor" onSubmit={(event) => { event.preventDefault(); publish(); }}>
          <h2>{copy.editorTitle(nextVersion)}</h2>
          <label className="field-guide-field">
            <span>{copy.guideTitle}</span>
            <input onChange={(event) => setDraft({ ...draft, title: event.target.value })} type="text" value={draft.title} />
          </label>
          <label className="field-guide-field">
            <span>{copy.changeNoteField}</span>
            <textarea onChange={(event) => setDraft({ ...draft, changeNote: event.target.value })} rows={3} value={draft.changeNote} />
          </label>
          <label className="field-guide-check">
            <input checked={draft.requiresAcknowledgement} onChange={(event) => setDraft({ ...draft, requiresAcknowledgement: event.target.checked })} type="checkbox" />
            <span>{copy.requiresAck}</span>
          </label>
          {draft.sections.map((section, index) => (
            <SectionEditor
              copy={copy}
              count={draft.sections.length}
              index={index}
              key={`${index}-${draft.sections.length}`}
              lang={lang}
              onChange={(next) => updateSection(index, next)}
              onMove={(delta) => moveSection(index, delta)}
              onRemove={() => removeSection(index)}
              section={section}
            />
          ))}
          <button className="btn-light" disabled={draft.sections.length >= 40} onClick={addSection} type="button"><FiPlus aria-hidden="true" /> {copy.addSection}</button>
          {showProblems && problems.length ? (
            <div className="technician-order-alert" role="alert">
              <strong>{copy.fixFirst}</strong>
              <ul>{problems.map((problem) => <li key={`${problem.field}-${problem.en}`}>{lang === 'ar' ? problem.ar : problem.en}</li>)}</ul>
            </div>
          ) : null}
          <div className="field-guide-head-actions">
            <button className="btn-primary" disabled={busy} type="submit">{busy ? copy.publishing : copy.publish}</button>
            <button className="btn-light" disabled={busy} onClick={() => { setDraft(null); setShowProblems(false); }} type="button">{copy.cancel}</button>
          </div>
        </form>
      ) : null}

      {!state.loading && !state.error && !current && !draft ? <div className="tech-empty-state">{copy.nothing}</div> : null}

      {current ? (
        <article className="panel field-guide-current">
          <h2>{copy.current}: {current.title}</h2>
          <p className="muted">{copy.version} {current.version} · {copy.published} {formatDate(current.publishedAt)}{current.publishedByName ? ` ${copy.by} ${current.publishedByName}` : ''}</p>
          {current.changeNote ? <p>{copy.changeNote}: {current.changeNote}</p> : null}
          <h3>{copy.sections}</h3>
          <ol>
            {(current.sections || []).map((section) => (
              <li key={section.id}>
                <span className="status-badge">{fieldGuideCategoryLabel(section.category, lang)}</span>{' '}
                {(lang === 'ar' ? section.title?.ar : section.title?.en) || section.title?.ar}
              </li>
            ))}
          </ol>
        </article>
      ) : null}

      {state.versions.length ? (
        <article className="panel field-guide-history">
          <h2>{copy.history}</h2>
          {state.versions.map((entry) => (
            <div className="closure-center-row" key={entry.version}>
              <div className="closure-center-row-main">
                <strong>{copy.version} {entry.version} — {entry.title}</strong>
                <div className="closure-center-meta">
                  <span>{copy.published} {formatDate(entry.publishedAt)}{entry.publishedByName ? ` ${copy.by} ${entry.publishedByName}` : ''}</span>
                  <span>{copy.accepted}: {Number(entry.acknowledgementCount || 0)}</span>
                </div>
                {entry.changeNote ? <p className="muted">{entry.changeNote}</p> : null}
                {openAcks === entry.version ? <AcknowledgementList api={api} copy={copy} version={entry.version} /> : null}
              </div>
              <div className="closure-center-row-actions">
                <button className="btn-light" onClick={() => setOpenAcks(openAcks === entry.version ? null : entry.version)} type="button">
                  <FiUsers aria-hidden="true" /> {openAcks === entry.version ? copy.hideAcks : copy.showAcks}
                </button>
              </div>
            </div>
          ))}
        </article>
      ) : null}
    </section>
  );
}
