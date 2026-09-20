import React, { useEffect, useRef, useState } from 'react';
import { FiCamera, FiMessageSquare } from 'react-icons/fi';
import coreRepository from '../repositories/coreRepository';
import { API_BASE_URL } from '../services/api';
import EvidenceGallery from './EvidenceGallery';
import EvidenceUploadPreview from './EvidenceUploadPreview';
import { newIdempotencyKey } from '../utils/projectExecution';

export default function SchoolCustomerSubmissions({ projectId, siteId, lang = 'ar', internal = false }) {
  const ar = lang === 'ar';
  const [data, setData] = useState({ items: [], page: { total: 0 } });
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [kind, setKind] = useState('');
  const [details, setDetails] = useState('');
  const [phone, setPhone] = useState('');
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  const key = useRef(newIdempotencyKey());
  const failure = ar ? 'تعذر إتمام الطلب. أعد المحاولة.' : 'Could not complete the request. Please retry.';
  const labels = { photos: ar ? 'صور المدرسة' : 'School photos', installation_complaint: ar ? 'شكوى تركيب' : 'Installation complaint', other_complaint: ar ? 'شكوى أخرى' : 'Other complaint' };
  const statuses = { open: ar ? 'قيد المتابعة' : 'Open', assigned_to_technician: ar ? 'مسندة للفني' : 'Assigned', pending_manager_review: ar ? 'بانتظار مراجعة المدير' : 'Manager review', closed: ar ? 'مغلقة' : 'Closed' };
  useEffect(() => {
    let active = true;
    setLoading(true); setReadError('');
    Promise.resolve().then(() => coreRepository.projects.getSchoolSubmissions(projectId, siteId, { offset }, internal))
      .then((result) => { if (active) setData(result); })
      .catch(() => { if (active) setReadError(failure); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [projectId, siteId, offset, reload, internal, failure]);
  const changed = () => { key.current = newIdempotencyKey(); setMessage(''); };
  const clearDraft = () => {
    setKind(''); setDetails(''); setPhone(''); setPhotos([]); setError('');
    key.current = newIdempotencyKey();
  };
  const submit = async (event) => {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      if (kind === 'photos' && !photos.length) throw new Error(ar ? 'أضف صورة واحدة على الأقل.' : 'Add at least one photo.');
      const result = await coreRepository.projects.submitSchool(projectId, siteId, { kind, details, phone, photos, idempotencyKey: key.current });
      setMessage(result.complaintId ? `${ar ? 'تم تسجيل الشكوى برقم' : 'Complaint submitted:'} CMP-${result.complaintId}` : (ar ? 'تم حفظ الصور.' : 'Photos saved.'));
      clearDraft(); setOffset(0); setReload((n) => n + 1);
    } catch (e) { setError(e.response?.data?.message || e.message || failure); }
    finally { setBusy(false); }
  };
  return <section className="customer-portal-card school-customer-submissions" dir={ar ? 'rtl' : 'ltr'}>
    <h2><FiMessageSquare /> {ar ? 'الشكاوى وصور العميل' : 'Customer complaints & photos'}</h2>
    {!internal && !kind ? <div className="school-submission-actions"><button type="button" onClick={() => { changed(); setKind('installation_complaint'); }}><FiMessageSquare /> {ar ? 'رفع شكوى' : 'Raise a complaint'}</button><button type="button" onClick={() => { changed(); setKind('photos'); }}><FiCamera /> {ar ? 'إضافة صور للمدرسة' : 'Add school photos'}</button></div> : null}
    {message ? <p role="status">{message}</p> : null}
    {kind ? <form onSubmit={submit} className="school-submission-form"><fieldset disabled={busy}>
      {kind !== 'photos' ? <><label>{ar ? 'نوع الشكوى' : 'Complaint type'}<select value={kind} onChange={(e) => { changed(); setKind(e.target.value); }}><option value="installation_complaint">{labels.installation_complaint}</option><option value="other_complaint">{labels.other_complaint}</option></select></label><label>{ar ? 'رقم التواصل للمتابعة' : 'Contact phone'}<input type="tel" required value={phone} maxLength={20} onChange={(e) => { changed(); setPhone(e.target.value); }} /></label></> : null}
      <label>{kind === 'photos' ? (ar ? 'وصف الصور' : 'Photo description') : (ar ? 'تفاصيل الشكوى' : 'Complaint details')}<textarea required minLength={kind === 'photos' ? 1 : 10} maxLength={4000} rows={4} value={details} onChange={(e) => { changed(); setDetails(e.target.value); }} /></label>
      <label>{ar ? 'الصور (حتى 5 صور، 5 ميجابايت لكل صورة)' : 'Photos (up to 5, 5 MB each)'}<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(e) => {
        const next = [...e.target.files];
        if (next.length > 5 || next.some((f) => f.size > 5 * 1024 * 1024 || !['image/jpeg','image/png','image/webp'].includes(f.type))) { setError(ar ? 'اختر حتى 5 صور JPG أو PNG أو WebP بحجم 5 ميجابايت للصورة.' : 'Choose up to five JPG, PNG or WebP photos, at most 5 MB each.'); e.target.value = ''; return; }
        changed(); setError(''); setPhotos(next);
      }} /></label>
      <EvidenceUploadPreview files={photos} lang={lang} onRemove={(index) => { changed(); setPhotos((items) => items.filter((_, i) => i !== index)); }} />
      {error ? <p role="alert">{error}</p> : null}
      <div className="school-submission-actions"><button type="submit">{busy ? (ar ? 'جارٍ الإرسال…' : 'Submitting…') : (ar ? 'إرسال' : 'Submit')}</button><button type="button" onClick={clearDraft}>{ar ? 'إلغاء' : 'Cancel'}</button></div>
    </fieldset></form> : null}
    {loading ? <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p> : null}
    {readError ? <p role="alert">{readError} <button type="button" onClick={() => setReload((n) => n + 1)}>{ar ? 'إعادة المحاولة' : 'Retry'}</button></p> : null}
    {!loading && !readError ? <>{data.items.map((item) => <article className="school-submission-item" key={item.id}>
      <header><strong>{labels[item.kind]}</strong><span>{statuses[item.status] || ''}</span><time>{new Date(item.createdAt).toLocaleString(ar ? 'ar-SA' : 'en-GB')}</time></header>
      {item.complaintId ? <small>CMP-{item.complaintId}</small> : null}<p>{item.details}</p>{item.resolution ? <p>{ar ? 'نتيجة المعالجة: ' : 'Resolution: '}{item.resolution}</p> : null}
      <EvidenceGallery lang={lang} items={item.files.map((f) => ({ ...f, url: `${API_BASE_URL}/${internal ? 'projects' : 'customer/projects'}/${projectId}/schools/${siteId}/${internal ? 'customer-submission-file' : 'submission-file'}?fileId=${f.id}` }))} />
    </article>)}{!data.items.length ? <p>{ar ? 'لا توجد مشاركات حتى الآن.' : 'No submissions yet.'}</p> : null}
    <nav className="school-submission-actions"><button disabled={!offset} onClick={() => setOffset((n) => Math.max(0,n-20))}>{ar ? 'السابق' : 'Previous'}</button><button disabled={offset+20>=data.page.total} onClick={() => setOffset((n) => n+20)}>{ar ? 'التالي' : 'Next'}</button></nav></> : null}
  </section>;
}
