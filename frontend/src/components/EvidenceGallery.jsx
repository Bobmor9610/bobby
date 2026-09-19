import React, { useState } from 'react';
import { FiChevronLeft, FiChevronRight, FiEye, FiEyeOff, FiFileText, FiX } from 'react-icons/fi';
import './EvidenceGallery.css';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const copy = {
  en: {
    close: 'Close', next: 'Next', previous: 'Previous', internal: 'Internal', client: 'Visible to customer', broken: 'Could not load image',
    serial_number: 'Serial number', installation: 'Installation', old_unit: 'Old unit', issues_extra_work: 'Issues and extra work',
  },
  ar: {
    close: 'إغلاق', next: 'التالي', previous: 'السابق', internal: 'داخلي', client: 'مرئي للعميل', broken: 'تعذر تحميل الصورة',
    serial_number: 'السريال نمبر', installation: 'التركيب', old_unit: 'الوحدات القديمة', issues_extra_work: 'مشاكل وأعمال إضافية',
  },
};

export default function EvidenceGallery({ items = [], lang = 'en', onChangeVisibility }) {
  const ui = copy[lang] || copy.en;
  const [lightboxIndex, setLightboxIndex] = useState(-1);
  const [brokenIds, setBrokenIds] = useState(() => new Set());

  const images = items.filter((item) => IMAGE_TYPES.has(item.contentType));
  const documents = items.filter((item) => !IMAGE_TYPES.has(item.contentType));

  const openAt = (index) => setLightboxIndex(index);
  const close = () => setLightboxIndex(-1);
  const step = (delta) => setLightboxIndex((current) => (current + delta + images.length) % images.length);

  const onKeyDown = (event) => {
    if (event.key === 'Escape') close();
    if (event.key === 'ArrowRight') step(lang === 'ar' ? -1 : 1);
    if (event.key === 'ArrowLeft') step(lang === 'ar' ? 1 : -1);
  };

  return (
    <div className="evidence-gallery">
      {images.length ? (
        <div className="evidence-gallery-grid">
          {images.map((item, index) => (
            <div className="evidence-gallery-tile" key={item.id}>
              <button type="button" onClick={() => openAt(index)} aria-label={item.fileName}>
                {brokenIds.has(item.id) ? (
                  <span className="evidence-gallery-broken">{ui.broken}</span>
                ) : (
                  <img src={item.url} alt={item.fileName} loading="lazy" onError={() => setBrokenIds((current) => new Set(current).add(item.id))} />
                )}
              </button>
              {item.category ? <span className="evidence-gallery-category">{ui[item.category] || item.category}</span> : null}
              {onChangeVisibility ? (
                <button
                  type="button"
                  className="evidence-gallery-visibility-toggle"
                  data-testid={`evidence-visibility-toggle-${item.id}`}
                  onClick={() => onChangeVisibility(item.id, item.visibility === 'client' ? 'internal' : 'client')}
                >
                  {item.visibility === 'client' ? <FiEye /> : <FiEyeOff />} {item.visibility === 'client' ? ui.client : ui.internal}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {documents.length ? (
        <div className="evidence-gallery-documents">
          {documents.map((item) => (
            <a className="evidence-gallery-document" href={item.url} key={item.id} rel="noreferrer" target="_blank">
              <FiFileText /> {item.fileName}{item.category ? ` · ${ui[item.category] || item.category}` : ''}
            </a>
          ))}
        </div>
      ) : null}
      {lightboxIndex >= 0 ? (
        <div className="evidence-gallery-lightbox" role="dialog" aria-modal="true" tabIndex={-1} onKeyDown={onKeyDown} ref={(node) => node?.focus()}>
          <button type="button" aria-label={ui.close} className="evidence-gallery-lightbox-close" onClick={close}><FiX /></button>
          {images.length > 1 ? <button type="button" aria-label={ui.previous} onClick={() => step(-1)}><FiChevronLeft /></button> : null}
          <img src={images[lightboxIndex].url} alt={images[lightboxIndex].fileName} />
          {images.length > 1 ? <button type="button" aria-label={ui.next} onClick={() => step(1)}><FiChevronRight /></button> : null}
        </div>
      ) : null}
    </div>
  );
}
