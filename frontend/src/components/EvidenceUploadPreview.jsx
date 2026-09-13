import React, { useEffect, useState } from 'react';
import { FiFileText, FiX } from 'react-icons/fi';
import './EvidenceUploadPreview.css';

const copy = {
  en: { remove: 'Remove', uploading: 'Uploading...' },
  ar: { remove: 'إزالة', uploading: 'جارٍ الرفع...' },
};

function useObjectUrl(file) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!file || !file.type?.startsWith('image/')) { setUrl(''); return undefined; }
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);
  return url;
}

function PreviewTile({ file, index, lang, onRemove }) {
  const ui = copy[lang] || copy.en;
  const url = useObjectUrl(file);
  return (
    <div className="evidence-upload-preview-tile">
      {url ? <img src={url} alt={file.name} /> : <span className="evidence-upload-preview-doc"><FiFileText /> {file.name}</span>}
      <button type="button" className="evidence-upload-preview-remove" aria-label={`${ui.remove}: ${file.name}`} onClick={() => onRemove(index)}><FiX /></button>
    </div>
  );
}

export default function EvidenceUploadPreview({ files = [], lang = 'en', onRemove, uploadProgress }) {
  const ui = copy[lang] || copy.en;
  if (!files.length) return null;
  return (
    <div className="evidence-upload-preview">
      <div className="evidence-upload-preview-grid">
        {files.map((file, index) => (
          <PreviewTile file={file} index={index} key={`${file.name}-${index}`} lang={lang} onRemove={onRemove} />
        ))}
      </div>
      {typeof uploadProgress === 'number' ? (
        <div className="evidence-upload-preview-progress">
          <progress max="100" value={uploadProgress} />
          <span>{ui.uploading} {uploadProgress}%</span>
        </div>
      ) : null}
    </div>
  );
}
