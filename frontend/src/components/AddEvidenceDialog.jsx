import React, { useState } from 'react';
import { FiFileText } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';
import { newIdempotencyKey } from '../utils/projectExecution';
import EvidenceUploadPreview from './EvidenceUploadPreview';
import EvidenceCategoryPicker from './EvidenceCategoryPicker';
import '../pages/ProjectWorkspace.css';

const copy = {
  en: { addPhotosTitle: 'Add school photos', evidenceFiles: 'Photos or PDF', dropHint: 'Tap to choose, or drag photos here', categoryRequired: 'Choose a photo category before submitting.', tooManyFiles: 'Only the first 20 files were kept; the rest were not added.', visible: 'Visible to project customer', submit: 'Upload', submitCount: 'Upload {count} photo(s)', cancel: 'Cancel', uploadFailed: 'Could not upload the photos.', evidenceRequiredForUpload: 'Add at least one photo.' },
  ar: { addPhotosTitle: 'إضافة صور للمدرسة', evidenceFiles: 'صور أو PDF', dropHint: 'اضغط للاختيار، أو اسحب الصور هنا', categoryRequired: 'اختر قسم الصور قبل الإرسال.', tooManyFiles: 'تم الاحتفاظ بأول 20 ملفًا فقط، ولم تتم إضافة الباقي.', visible: 'ظاهر لعميل المشروع', submit: 'رفع', submitCount: 'رفع {count} صورة', cancel: 'إلغاء', uploadFailed: 'تعذر رفع الصور.', evidenceRequiredForUpload: 'أضف صورة واحدة على الأقل.' },
};

const EVIDENCE_CATEGORIES = ['serial_number', 'installation', 'old_unit', 'issues_extra_work'];

export default function AddEvidenceDialog({ lang, onCancel, onSaved, projectId, siteId }) {
  const ui = copy[lang] || copy.en;
  const [evidence, setEvidence] = useState([]);
  const [evidenceCategory, setEvidenceCategory] = useState('');
  const [visibility, setVisibility] = useState('internal');
  const [tooManyFiles, setTooManyFiles] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const addFiles = (incoming) => {
    const files = Array.from(incoming || []).filter((file) => /^image\/|^application\/pdf$/.test(file.type || ''));
    if (!files.length) return;
    setEvidence((current) => {
      setTooManyFiles(current.length + files.length > 20);
      return [...current, ...files].slice(0, 20);
    });
  };
  const submit = async (event) => {
    event.preventDefault();
    if (!evidence.length) return setError(ui.evidenceRequiredForUpload);
    if (!EVIDENCE_CATEGORIES.includes(evidenceCategory)) return setError(ui.categoryRequired);
    setBusy(true); setError('');
    try {
      await coreRepository.projects.addExecutionSiteEvidence(projectId, {
        siteId, evidence, evidenceCategory, visibility, idempotencyKey: newIdempotencyKey(),
      }, {
        onUploadProgress: (progressEvent) => {
          if (progressEvent.total) setUploadProgress(Math.round((progressEvent.loaded / progressEvent.total) * 100));
        },
      });
      await onSaved();
    } catch (nextError) {
      setError(nextError?.response?.data?.message || ui.uploadFailed);
    } finally { setBusy(false); setUploadProgress(null); }
  };
  return (
    <form className="project-panel project-action-dialog" onSubmit={submit}>
      <header><div><h3>{ui.addPhotosTitle}</h3></div><button type="button" onClick={onCancel}>×</button></header>
      {error ? <p className="project-form-error" role="alert">{error}</p> : null}
      <label
        className={`project-execution-file project-execution-dropzone${dragActive ? ' is-dragging' : ''}`}
        onDragOver={(event) => { event.preventDefault(); setDragActive(true); }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(event) => { event.preventDefault(); setDragActive(false); addFiles(event.dataTransfer?.files); }}
      >
        <span><FiFileText /> {ui.evidenceFiles}</span>
        <small>{ui.dropHint}</small>
        <input
          accept="image/jpeg,image/png,image/webp,application/pdf"
          capture="environment"
          multiple
          type="file"
          onChange={(event) => { addFiles(event.target.files); event.target.value = ''; }}
        />
      </label>
      {tooManyFiles ? <p className="project-form-error" role="alert">{ui.tooManyFiles}</p> : null}
      {evidence.length > 0 ? <EvidenceCategoryPicker lang={lang} value={evidenceCategory} onChange={setEvidenceCategory} /> : null}
      <EvidenceUploadPreview
        files={evidence}
        lang={lang}
        uploadProgress={uploadProgress}
        onRemove={(index) => setEvidence((current) => current.filter((_, itemIndex) => itemIndex !== index))}
      />
      <label className="project-execution-check"><input checked={visibility === 'client'} type="checkbox" onChange={(event) => setVisibility(event.target.checked ? 'client' : 'internal')} /> {ui.visible}</label>
      <footer><button type="button" onClick={onCancel}>{ui.cancel}</button><button disabled={busy || !evidence.length} type="submit">{evidence.length ? ui.submitCount.replace('{count}', evidence.length) : ui.submit}</button></footer>
    </form>
  );
}
