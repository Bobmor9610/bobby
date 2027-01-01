import React, { useEffect, useRef, useState } from 'react';
import repository from '../../repositories/additionalWorksRepository';
import { awMessage, awMoney, estimateAwTotals, newAwIdempotencyKey, parseAwNumber } from '../../utils/additionalWorks';
import './TechnicianAdditionalWorks.css';

const blankLine = (kind = 'catalog') => ({ key: newAwIdempotencyKey(), kind, catalogItemId: '', quantity: '1', proposedUnitPrice: '', overrideReason: '', labelAr: '', labelEn: '', unitAr: '', unitEn: '' });
const fail = code => { const error = new Error(code); error.code = code; throw error; };

export default function AdditionalWorkForm({ order, initialRequest, lang = 'ar', onSaved, onConflict }) {
  const ar = lang === 'ar';
  const [catalog, setCatalog] = useState(null);
  const [lines, setLines] = useState(() => initialRequest ? initialRequest.lines.map(line => ({
    ...blankLine(line.catalogItemId ? 'catalog' : 'custom'), ...line, key: newAwIdempotencyKey(),
    catalogItemId: String(line.catalogItemId || ''), quantity: String(line.quantity), proposedUnitPrice: String(line.proposedUnitPrice),
  })) : [blankLine()]);
  const [collectedAmount, setCollectedAmount] = useState(initialRequest ? String(initialRequest.collectedAmount) : '');
  const [note, setNote] = useState(initialRequest?.technicianNote || '');
  const [photos, setPhotos] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [frozen, setFrozen] = useState(false);
  const key = useRef(null);
  if (!key.current) key.current = newAwIdempotencyKey();
  const command = useRef(null);
  const persisted = useRef(null);
  const pending = useRef(false);
  const completedPhotos = useRef(new Set());

  useEffect(() => {
    let active = true;
    repository.catalog().then(data => { if (active) setCatalog(data); }, cause => { if (active) setError(awMessage(cause, lang)); });
    return () => { active = false; };
  }, [lang]);

  const itemFor = line => catalog?.items?.find(item => String(item.id) === String(line.catalogItemId));
  const updateLine = (index, field, value) => setLines(current => current.map((line, position) => {
    if (position !== index) return line;
    if (field !== 'catalogItemId') return { ...line, [field]: value };
    const item = catalog?.items?.find(entry => String(entry.id) === value);
    return { ...line, catalogItemId: value, proposedUnitPrice: item ? String(item.referenceUnitPrice) : '', overrideReason: '' };
  }));
  let estimate = null;
  try { estimate = estimateAwTotals(lines, initialRequest?.vatRate ?? catalog?.vatRate ?? 0.15); } catch { /* Invalid drafts have no estimate. */ }

  const buildCommand = () => {
    if (!lines.length || lines.length > 20) fail('ADDITIONAL_WORK_LINES_INVALID');
    const seen = new Set();
    const entries = lines.map(line => {
      const quantity = parseAwNumber(line.quantity), proposedUnitPrice = parseAwNumber(line.proposedUnitPrice);
      if (quantity <= 0) fail('ADDITIONAL_WORK_QUANTITY_INVALID');
      if (line.kind === 'custom') {
        if (!line.labelAr.trim() || !line.unitAr.trim()) fail('ADDITIONAL_WORK_LINE_INVALID');
        return { labelAr: line.labelAr.trim(), labelEn: line.labelEn.trim(), unitAr: line.unitAr.trim(), unitEn: line.unitEn.trim(), quantity, proposedUnitPrice };
      }
      const item = itemFor(line);
      if (!item || item.status === 'inactive') fail('ADDITIONAL_WORK_CATALOG_ITEM_UNAVAILABLE');
      if (seen.has(String(item.id))) fail('ADDITIONAL_WORK_CATALOG_ITEM_DUPLICATE');
      seen.add(String(item.id));
      if (quantity > Number(item.maxQuantity) || (item.quantityKind === 'integer' && !Number.isInteger(quantity))) fail('ADDITIONAL_WORK_QUANTITY_INVALID');
      const override = proposedUnitPrice !== Number(item.referenceUnitPrice);
      if (override && !line.overrideReason.trim()) fail('ADDITIONAL_WORK_OVERRIDE_REASON_REQUIRED');
      return { catalogItemId: Number(item.id), quantity, proposedUnitPrice, ...(override ? { overrideReason: line.overrideReason.trim() } : {}) };
    });
    if (lines.some(line => itemFor(line)?.requiresPhoto) && !photos.length && !(initialRequest?.files?.length)) fail('ADDITIONAL_WORK_PHOTO_REQUIRED');
    return { lines: entries, collectedAmount: parseAwNumber(collectedAmount), technicianNote: note.trim() };
  };

  const submit = async event => {
    event.preventDefault();
    if (pending.current || !catalog) return;
    try {
      if (!command.current) command.current = buildCommand();
      pending.current = true; setBusy(true); setError('');
      if (!persisted.current) {
        persisted.current = initialRequest
          ? await repository.resubmit(initialRequest.id, { expectedVersion: initialRequest.version, ...command.current })
          : await repository.submit(order.id, command.current, key.current);
      }
      setFrozen(true);
      for (const photo of photos) {
        if (!completedPhotos.current.has(photo.key)) {
          await repository.uploadFile(persisted.current.id, photo.file, photo.kind, photo.key);
          completedPhotos.current.add(photo.key);
        }
      }
      const detail = await repository.getTechnician(persisted.current.id);
      onSaved?.(detail);
    } catch (cause) {
      const uncertain = !cause?.response?.status || cause.response.status >= 500;
      if (!persisted.current && !uncertain) command.current = null;
      setFrozen(Boolean(persisted.current) || uncertain);
      setError(awMessage(cause, lang));
      if (initialRequest && cause?.response?.status === 409) await onConflict?.(initialRequest.id);
    } finally { pending.current = false; setBusy(false); }
  };

  const addPhotos = event => {
    const added = Array.from(event.target.files || []);
    if (added.length + photos.length + (initialRequest?.files?.length || 0) > 20) { setError(awMessage({ code: 'ADDITIONAL_WORK_FILE_LIMIT' }, lang)); return; }
    if (added.some(file => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024 || file.size === 0)) {
      setError(awMessage({ code: 'ADDITIONAL_WORK_FILE_INVALID' }, lang)); return;
    }
    setPhotos(current => [...current, ...added.map(file => ({ file, kind: 'after', key: newAwIdempotencyKey() }))]);
  };

  return <form className="aw-technician-form" onSubmit={submit}>
    <h2>{ar ? initialRequest ? 'تصحيح الأعمال الإضافية' : 'طلب أعمال إضافية' : initialRequest ? 'Correct additional works' : 'Additional works request'}</h2>
    <p>{ar ? 'الأسعار غير شاملة الضريبة. المعاينة تقديرية، والحساب النهائي والاعتماد لدى المحاسبة.' : 'Prices exclude VAT. This is an estimate; accounting controls final approval.'}</p>
    {initialRequest ? <p>{ar ? 'إعادة الإرسال تستخدم قائمة الأسعار الحالية وتحتفظ بنسبة الضريبة الأصلية.' : 'Resubmission uses the current catalog and the original VAT rate.'}</p> : null}
    {!catalog && !error ? <p role="status">{ar ? 'جارٍ تحميل قائمة الأسعار…' : 'Loading catalog…'}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {frozen ? <p role="status">{ar ? 'حُفظت بيانات هذه المحاولة لإعادتها دون تكرار. إذا بدأ رفع الصور فستستكمل الصور المتبقية فقط.' : 'This attempt is preserved for safe retry. Only pending photos will be uploaded.'}</p> : null}
    <fieldset disabled={busy || frozen || !catalog}>
      {lines.map((line, index) => <section className="aw-draft-line" key={line.key}>
        <h3>{ar ? `البند ${index + 1}` : `Line ${index + 1}`}</h3>
        {line.kind === 'catalog' ? <>
          <label>{ar ? 'البند من قائمة الأسعار' : 'Catalog item'}<select className="input" data-aw-item value={line.catalogItemId} onChange={event => updateLine(index, 'catalogItemId', event.target.value)}>
            <option value="">{ar ? 'اختر بندًا' : 'Select an item'}</option>
            {(catalog?.items || []).filter(item => item.status !== 'inactive' && item.kind !== 'installation').map(item => <option key={item.id} value={item.id}>{ar ? item.labelAr : item.labelEn || item.labelAr}</option>)}
          </select></label>
          <p>{ar ? 'السعر المرجعي' : 'Reference price'}: {itemFor(line) ? awMoney(itemFor(line).referenceUnitPrice, lang) : '—'}</p>
        </> : <div className="aw-draft-grid">{[['labelAr', ar ? 'وصف العمل بالعربية' : 'Arabic work description'], ['unitAr', ar ? 'الوحدة بالعربية' : 'Arabic unit'], ['labelEn', ar ? 'وصف العمل بالإنجليزية (اختياري)' : 'English work description (optional)'], ['unitEn', ar ? 'الوحدة بالإنجليزية (اختياري)' : 'English unit (optional)']].map(([field, label]) => <label key={field}>{label}<input className="input" maxLength={field.startsWith('unit') ? 60 : 300} value={line[field]} onChange={event => updateLine(index, field, event.target.value)} /></label>)}</div>}
        <div className="aw-draft-grid">
          <label>{ar ? 'الكمية' : 'Quantity'}<input className="input" inputMode="decimal" data-aw-quantity value={line.quantity} onChange={event => updateLine(index, 'quantity', event.target.value)} /></label>
          <label>{ar ? 'سعر الوحدة المقترح قبل الضريبة' : 'Proposed unit price excluding VAT'}<input className="input" inputMode="decimal" data-aw-price value={line.proposedUnitPrice} onChange={event => updateLine(index, 'proposedUnitPrice', event.target.value)} /></label>
        </div>
        {line.kind === 'catalog' ? <label>{ar ? 'سبب اختلاف السعر عن المرجعي' : 'Reason for a reference price override'}<input className="input" maxLength={500} value={line.overrideReason} onChange={event => updateLine(index, 'overrideReason', event.target.value)} /></label> : <p>{ar ? 'بند غير مدرج: يخضع للمراجعة المحاسبية.' : 'Custom item: subject to accounting review.'}</p>}
        <button className="btn-light" type="button" onClick={() => setLines(current => current.filter((_, position) => position !== index))}>{ar ? 'حذف البند' : 'Remove line'}</button>
      </section>)}
      <div className="aw-draft-grid">
        <button className="btn-light" type="button" disabled={lines.length >= 20} onClick={() => setLines(current => [...current, blankLine()])}>{ar ? 'إضافة بند من القائمة' : 'Add catalog item'}</button>
        <button className="btn-light" type="button" disabled={lines.length >= 20} onClick={() => setLines(current => [...current, blankLine('custom')])}>{ar ? 'بند غير مدرج' : 'Custom item'}</button>
      </div>
      <label>{ar ? 'المبلغ المستلم فعلًا شامل الضريبة (اكتب 0 إن لم تستلم)' : 'Amount actually collected including VAT (enter 0 if none)'}<input className="input" inputMode="decimal" data-aw-collected value={collectedAmount} onChange={event => setCollectedAmount(event.target.value)} /></label>
      <label>{ar ? 'ملاحظة الفني' : 'Technician note'}<textarea className="input" maxLength={1000} value={note} onChange={event => setNote(event.target.value)} /></label>
      <label>{ar ? 'صور الإثبات (حتى 5 ميجابايت للصورة)' : 'Evidence photos (up to 5 MiB each)'}<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={addPhotos} /></label>
      {photos.map(photo => <div className="aw-draft-grid" key={photo.key}><span>{photo.file.name}</span><label>{ar ? 'نوع الصورة' : 'Photo kind'}<select className="input" value={photo.kind} onChange={event => setPhotos(current => current.map(entry => entry.key === photo.key ? { ...entry, kind: event.target.value } : entry))}>{[['before', ar ? 'قبل العمل' : 'Before'], ['after', ar ? 'بعد العمل' : 'After'], ['other', ar ? 'أخرى' : 'Other']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><button type="button" className="btn-light" onClick={() => setPhotos(current => current.filter(entry => entry.key !== photo.key))}>{ar ? 'إزالة الصورة' : 'Remove photo'}</button></div>)}
    </fieldset>
    {estimate ? <aside className="aw-estimate"><strong>{ar ? 'تقدير غير معتمد' : 'Unapproved estimate'}</strong><p>{ar ? 'قبل الضريبة' : 'Subtotal'}: {awMoney(estimate.subtotal, lang)} · {ar ? 'الضريبة' : 'VAT'} ({Number(initialRequest?.vatRate ?? catalog?.vatRate ?? 0.15) * 100}%): {awMoney(estimate.vat, lang)} · {ar ? 'الإجمالي التقديري' : 'Estimated total'}: {awMoney(estimate.total, lang)}</p></aside> : null}
    <button className="btn-primary" disabled={busy || !catalog} type="submit">{busy ? ar ? 'جارٍ الحفظ…' : 'Saving…' : frozen ? ar ? 'إعادة محاولة الحفظ' : 'Retry saved attempt' : ar ? 'رفع إلى المحاسبة' : 'Submit to accounting'}</button>
  </form>;
}
