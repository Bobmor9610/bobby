import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import repository from '../../repositories/additionalWorksRepository';
import { awMessage, awMoney, awStatus, parseAwNumber } from '../../utils/additionalWorks';

const isConflict = error => Number(error?.response?.status ?? error?.status) === 409;

function RequestPhotos({ requestId, files, lang }) {
  const [photos, setPhotos] = useState([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true; const urls = [];
    setPhotos([]); setFailed(false);
    Promise.all((files || []).map(async file => {
      const url = await repository.photoUrl(requestId, file.id);
      if (!active) { URL.revokeObjectURL(url); return null; }
      urls.push(url); return { ...file, url };
    })).then(rows => { if (active) setPhotos(rows.filter(Boolean)); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [files, requestId]);
  return <section className="aw-photos"><h3>{lang === 'ar' ? 'صور الأعمال' : 'Work photos'}</h3>
    {failed ? <p role="alert">{lang === 'ar' ? 'تعذر تحميل بعض الصور. أعد فتح الطلب للمحاولة.' : 'Unable to load some photos. Reopen the request to retry.'}</p> : null}
    {!files?.length ? <p>{lang === 'ar' ? 'لا توجد صور مرفقة.' : 'No photos attached.'}</p> : null}
    {photos.map(photo => <a key={photo.id} href={photo.url} target="_blank" rel="noreferrer"><img src={photo.url} alt={`${photo.kind}: ${photo.fileName}`} loading="lazy" /><span>{photo.fileName} · {photo.kind}</span></a>)}
  </section>;
}

export default function AdditionalWorkReview({ requestId, lang = 'ar', role = 'accountant', readOnly = false, onClose, onChanged }) {
  const ar = lang === 'ar';
  const [request, setRequest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState('');
  const [note, setNote] = useState('');
  const [prices, setPrices] = useState({});
  const generation = useRef(0);
  const dialogRef = useRef(null); const busyRef = useRef(false); busyRef.current = busy;
  useEffect(() => {
    const previousFocus = document.activeElement; const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; dialogRef.current?.focus();
    const keydown = event => {
      if (event.key === 'Escape' && !busyRef.current) { event.preventDefault(); onClose?.(); }
      if (event.key !== 'Tab') return;
      const controls = Array.from(dialogRef.current?.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]') || []);
      const first = controls[0], last = controls[controls.length - 1];
      if (!first) { event.preventDefault(); dialogRef.current?.focus(); }
      else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', keydown);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', keydown); previousFocus?.focus?.(); };
    // onClose only changes when the drawer identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestId]);
  const load = async () => {
    const current = ++generation.current; setLoading(true); setError('');
    try {
      const fresh = await repository.getAccounting(requestId);
      if (current !== generation.current) return;
      setRequest(fresh); setAction(''); setNote('');
      setPrices(Object.fromEntries((fresh.lines || []).map(line => [line.id, { price: String(line.approvedUnitPrice ?? line.proposedUnitPrice), reason: '' }])));
    } catch (loadError) { if (current === generation.current) setError(awMessage(loadError, lang)); }
    finally { if (current === generation.current) setLoading(false); }
  };
  useEffect(() => {
    setRequest(null); setNotice(''); load();
    return () => { generation.current += 1; };
    // requestId is the identity of this drawer; mutations explicitly reload it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestId]);

  const submitDecision = async event => {
    event.preventDefault(); if (!request || busy) return;
    let body;
    try {
      if (!action) throw new Error(ar ? 'اختر الإجراء أولًا.' : 'Choose an action first.');
      if (['return', 'reject', 'void'].includes(action) && !note.trim()) throw new Error(ar ? 'السبب مطلوب لهذا الإجراء.' : 'A reason is required for this action.');
      if (note.trim().length > 1000) throw new Error(ar ? 'السبب أطول من الحد المسموح.' : 'The reason is too long.');
      body = { expectedVersion: request.version, action, note: note.trim() };
      if (action === 'approve') body.linePrices = request.lines.map(line => {
        const draft = prices[line.id]; const price = parseAwNumber(draft?.price);
        if (price !== Number(line.proposedUnitPrice) && !draft.reason.trim()) throw new Error(ar ? 'اكتب سبب تعديل كل سعر يختلف عن المقترح.' : 'Explain every price changed from the proposal.');
        return { lineId: Number(line.id), approvedUnitPrice: price, reason: draft.reason.trim() };
      });
    } catch (validationError) { setError(validationError.code ? awMessage(validationError, lang) : validationError.message); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      if (action === 'void') await repository.void(request.id, { expectedVersion: request.version, reason: note.trim() });
      else await repository.decide(request.id, body);
      await load(); await onChanged?.();
      setNotice(ar ? 'حُفظ الإجراء وأعيد تحميل بيانات الطلب.' : 'Action saved; request reloaded.');
    } catch (decisionError) {
      if (isConflict(decisionError)) {
        await load(); await onChanged?.();
        setNotice(ar ? 'تغيّر الطلب. حُمّلت النسخة الحديثة؛ راجعها واختر الإجراء من جديد.' : 'The request changed. Review the reloaded version and choose the action again.');
      } else setError(awMessage(decisionError, lang));
    } finally { setBusy(false); }
  };
  const download = async kind => { setBusy(true); setError(''); try { await repository.download(request.id, kind); } catch (downloadError) { setError(awMessage(downloadError, lang)); } finally { setBusy(false); } };
  const mayDecide = !readOnly && request?.canDecide === true && ['accountant', 'admin'].includes(role);
  const mayVoid = !readOnly && role === 'admin' && request?.status === 'approved';
  return createPortal(<div className="aw-review-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose?.(); }}><section ref={dialogRef} tabIndex={-1} className="aw-review panel" role="dialog" aria-modal="true" aria-label={ar ? 'مراجعة الأعمال الإضافية' : 'Additional works review'} dir={ar ? 'rtl' : 'ltr'}>
    <div className="aw-heading"><h2>{request?.requestNumber || (ar ? 'مراجعة الطلب' : 'Request review')}</h2><button className="btn-light" disabled={busy} type="button" onClick={onClose}>{ar ? 'إغلاق' : 'Close'}</button></div>
    {loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : null}
    {error ? <p role="alert" className="form-error">{error}</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {!loading && request ? <>
      <p>{awStatus(request.status, lang)} · {ar ? 'الإصدار' : 'Version'} {request.version}</p>
      <p>{request.order?.reference} · {request.order?.customerName} · {request.order?.city} · {request.technician?.name}</p>
      <p>{ar ? 'ملاحظة الفني: ' : 'Technician note: '}{request.technicianNote || '—'}</p>
      {request.decisionNote ? <p>{ar ? 'سبب القرار: ' : 'Decision reason: '}{request.decisionNote}</p> : null}
      {request.voidReason ? <p>{ar ? 'سبب الإبطال: ' : 'Void reason: '}{request.voidReason}</p> : null}
      <div className="aw-total-grid"><p>{ar ? 'الإجمالي المقترح' : 'Proposed total'}: {awMoney(request.proposedTotal, lang)}</p><p>{ar ? 'الإجمالي المعتمد' : 'Approved total'}: {request.approvedTotal == null ? '—' : awMoney(request.approvedTotal, lang)}</p><p>{ar ? 'المستلم شامل الضريبة' : 'Collected including VAT'}: {awMoney(request.collectedAmount, lang)}</p><p>{ar ? 'المعتمد ناقص المستلم' : 'Approved minus collected'}: {request.approvedTotal == null ? '—' : awMoney((Math.round(Number(request.approvedTotal) * 100) - Math.round(Number(request.collectedAmount) * 100)) / 100, lang)}</p></div>
      <p className="muted">{ar ? 'جميع أسعار الوحدة غير شاملة الضريبة. تعديل الكمية أو العمل يتطلب إعادة الطلب للفني.' : 'Unit prices exclude VAT. Return the request to change quantities or the work.'}</p>
      <form onSubmit={submitDecision} data-aw-decision>
        {(request.lines || []).map(line => {
          const tone = line.priceSource === 'custom' || line.belowReference ? 'alert' : line.priceSource === 'override' ? 'override' : 'catalog';
          return <fieldset className={`aw-review-line aw-line-${tone}`} key={line.id} disabled={busy}>
            <legend>{lang === 'ar' ? line.labelAr : line.labelEn || line.labelAr}</legend>
            <p>{ar ? 'الكمية' : 'Quantity'}: {line.quantity} {ar ? line.unitAr : line.unitEn || line.unitAr}</p>
            <div className="aw-total-grid"><p>{ar ? 'مرجعي' : 'Reference'}: {line.referenceUnitPrice == null ? (ar ? 'بند غير مدرج' : 'Custom item') : awMoney(line.referenceUnitPrice, lang)}</p><p>{ar ? 'مقترح' : 'Proposed'}: {awMoney(line.proposedUnitPrice, lang)}</p><p>{ar ? 'معتمد' : 'Approved'}: {line.approvedUnitPrice == null ? '—' : awMoney(line.approvedUnitPrice, lang)}</p></div>
            {line.overrideReason ? <p>{ar ? 'سبب اقتراح السعر: ' : 'Proposal reason: '}{line.overrideReason}</p> : null}
            {line.priceAdjustmentReason ? <p>{ar ? 'سبب تعديل المحاسب: ' : 'Accounting adjustment: '}{line.priceAdjustmentReason}</p> : null}
            {line.requiresPhoto ? <p>{ar ? 'يتطلب صورة إثبات.' : 'Photo evidence is required.'}</p> : null}
            {mayDecide ? <div className="aw-form-grid"><label>{ar ? 'سعر الوحدة المعتمد' : 'Approved unit price'}<input className="input" inputMode="decimal" data-aw-price={line.id} value={prices[line.id]?.price ?? ''} onChange={event => setPrices(current => ({ ...current, [line.id]: { ...current[line.id], price: event.target.value } }))} /></label><label>{ar ? 'سبب تعديل السعر' : 'Price adjustment reason'}<input className="input" maxLength={500} data-aw-price-reason={line.id} value={prices[line.id]?.reason ?? ''} onChange={event => setPrices(current => ({ ...current, [line.id]: { ...current[line.id], reason: event.target.value } }))} /></label></div> : null}
          </fieldset>;
        })}
        <RequestPhotos requestId={request.id} files={request.files} lang={lang} />
        <section><h3>{ar ? 'سجل الإجراءات' : 'Event history'}</h3><ol>{(request.events || []).map(event => <li key={event.id}><strong>{event.action}</strong> · {event.actorName || '—'} · <time>{event.createdAt}</time>{event.note ? <p>{event.note}</p> : null}</li>)}</ol></section>
        {mayDecide || mayVoid ? <fieldset disabled={busy} className="aw-decision"><legend>{ar ? 'تأكيد قرار المحاسبة' : 'Confirm accounting action'}</legend>
          <label>{ar ? 'الإجراء' : 'Action'}<select className="input" name="decisionAction" value={action} onChange={event => { setAction(event.target.value); setError(''); }}><option value="">{ar ? 'اختر الإجراء' : 'Choose action'}</option>{mayDecide ? <><option value="approve">{ar ? 'اعتماد نهائي' : 'Final approval'}</option><option value="return">{ar ? 'إعادة للتصحيح' : 'Return for correction'}</option><option value="reject">{ar ? 'رفض نهائي' : 'Reject'}</option></> : null}{mayVoid ? <option value="void">{ar ? 'إبطال الاعتماد' : 'Void approval'}</option> : null}</select></label>
          <label>{ar ? 'سبب القرار / ملاحظة' : 'Reason / note'}<textarea className="input" name="decisionNote" maxLength={1000} value={note} onChange={event => setNote(event.target.value)} /></label>
          <p className="muted">{ar ? 'الاعتماد والرفض نهائيان. راجع البنود والمبالغ والصور قبل التأكيد.' : 'Approval and rejection are final. Review items, amounts and photos before confirming.'}</p>
          <button className="btn-primary" type="submit" disabled={!action || busy}>{busy ? (ar ? 'جارٍ الحفظ...' : 'Saving...') : (ar ? 'تأكيد القرار' : 'Confirm decision')}</button>
        </fieldset> : null}
      </form>
      <div className="aw-actions"><button className="btn-light" disabled={busy} type="button" onClick={() => download('receipt')}>{ar ? 'الإيصال المبدئي — غير معتمد' : 'Provisional receipt — not approved'}</button>{request.status === 'approved' ? <button className="btn-primary" disabled={busy} type="button" onClick={() => download('certificate')}>{ar ? 'تحميل الشهادة المعتمدة' : 'Download approved certificate'}</button> : null}</div>
    </> : null}
  </section></div>, document.body);
}
