import React, { useCallback, useEffect, useRef, useState } from 'react';
import repository, { newCommandKey } from '../../repositories/awV2Repository';
import {
  formatSar, isMoneyText, isQuantityText, normalizeDecimalInput, normalizeMoneyInput, toHundredths,
} from '../../utils/awMoneyText';
import { awV2ErrorKind, awV2Message } from '../../utils/awV2';
import './AwV2.css';

const emptyList = () => ({ kind: 'list', catalogItemId: '', quantity: '', discountOpen: false, discountRequested: '', discountReason: '' });
const emptyCustom = () => ({ kind: 'custom', labelAr: '', unitAr: '', quantity: '' });
const INTEGER = /^[1-9]\d{0,7}$/;

// Technician request form. The list price is shown, never typed (the server decides it).
// One submit = one frozen {key, body}; any input change drops the pair so the next submit is a new command.
export default function AwRequestForm({ orderId, lang, parentRequestId = null, onSubmitted, onOpenRequest, onMode }) {
  const ar = lang === 'ar';
  const t = (arabic, english) => (ar ? arabic : english);
  const [context, setContext] = useState(null);
  const [root, setRoot] = useState(null);
  const [buyerKind, setBuyerKind] = useState('individual');
  const [lines, setLines] = useState([emptyList()]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [rootError, setRootError] = useState(false);
  const [rootTry, setRootTry] = useState(0);
  const command = useRef(null);
  const inFlight = useRef(false);

  const loadContext = useCallback(() => repository.quoteContext(orderId)
    .then(setContext).catch((e) => setError(awV2Message(e, lang))), [orderId, lang]);
  useEffect(() => { loadContext(); }, [loadContext]);

  const openRootId = context?.openRootRequestId ?? null;
  const openRootSummary = openRootId ? (context.requests || []).find((r) => String(r.id) === String(openRootId)) : null;
  const rootPaid = Boolean(openRootSummary?.paid);
  // An explicit parent wins; otherwise a paid open root turns the form into an increase.
  const effectiveParent = parentRequestId || (openRootId && rootPaid ? openRootId : null);
  const isIncrease = Boolean(parentRequestId || (openRootId && rootPaid));
  useEffect(() => { onMode?.({ increase: isIncrease }); }, [isIncrease, onMode]);
  const blockedByUnpaidRoot = !parentRequestId && Boolean(openRootId) && !rootPaid;

  useEffect(() => {
    if (!effectiveParent) { setRoot(null); return undefined; }
    let live = true;
    setRootError(false);
    repository.getTechnician(effectiveParent).then((r) => {
      if (!live) return;
      setRoot(r);
      if (r?.buyerKind) setBuyerKind(r.buyerKind);
    }).catch((e) => { if (live) { setRootError(true); setError(awV2Message(e, lang)); } });
    return () => { live = false; };
  }, [effectiveParent, lang, rootTry]);

  const reread = () => { setError(''); if (!context) loadContext(); if (rootError) setRootTry((n) => n + 1); };

  const touch = () => { command.current = null; };
  const update = (index, patch) => { touch(); setLines((all) => all.map((line, i) => (i === index ? { ...line, ...patch } : line))); };
  // Installation is billed by the office quote only (the server refuses it as an extra).
  const items = (context?.items || []).filter((item) => item.kind !== 'installation');
  const itemOf = (line) => items.find((item) => String(item.id) === String(line.catalogItemId));
  const cancellationRequested = Boolean(root?.cancellationRequestedAt);
  const rootClosedForIncrease = Boolean(root) && (root.status === 'cancellation_pending_refund' || /^canceled_/.test(root.status || ''));
  const rootPending = Boolean(effectiveParent) && !root;

  function quantityProblem(line, item) {
    const q = line.quantity;
    if (item?.quantityKind === 'integer') {
      if (!INTEGER.test(q)) return t('الكمية لهذا البند عدد صحيح.', 'The quantity for this item is a whole number.');
    } else if (!isQuantityText(q) || toHundredths(q) === toHundredths('0')) {
      return t('الكمية غير صحيحة.', 'Invalid quantity.');
    }
    if (item?.maxQuantity && isQuantityText(item.maxQuantity) && toHundredths(q) > toHundredths(item.maxQuantity)) {
      return t(`الكمية أكبر من الحد الأقصى (${item.maxQuantity}).`, `The quantity exceeds the maximum (${item.maxQuantity}).`);
    }
    return '';
  }

  function validate() {
    if (!lines.length || lines.length > 20) return t('أضف بندًا واحدًا على الأقل.', 'Add at least one line.');
    const seen = new Set();
    for (const line of lines) {
      const item = line.kind === 'list' ? itemOf(line) : null;
      if (line.kind === 'list' && !item) return t('اختر البند من قائمة الأسعار.', 'Choose a catalog item.');
      if (line.kind === 'list' && seen.has(item.id)) return t('لا تكرر بند القائمة في الطلب نفسه.', 'Do not repeat a catalog item.');
      if (line.kind === 'list') seen.add(item.id);
      const problem = quantityProblem(line, item);
      if (problem) return problem;
      const zeroDiscount = normalizeMoneyInput(line.discountRequested) === '0.00';
      if (line.kind === 'list' && line.discountOpen && line.discountRequested !== '' && !zeroDiscount) {
        if (!isMoneyText(normalizeMoneyInput(line.discountRequested)) || !line.discountReason.trim()) {
          return t('اكتب مبلغ الخصم بالريال (مثل 10.00) وسبب الخصم.', 'Enter the discount (e.g. 10.00) and its reason.');
        }
      }
      if (line.kind === 'list' && line.discountOpen && line.discountRequested === '' && line.discountReason.trim()) {
        return t('اكتب مبلغ الخصم بالريال (مثل 10.00) وسبب الخصم.', 'Enter the discount (e.g. 10.00) and its reason.');
      }
      if (line.kind === 'custom' && (!line.labelAr.trim() || !line.unitAr.trim())) return t('اكتب وصف العمل ووحدته.', 'Describe the work and unit.');
    }
    return '';
  }

  const buildBody = () => ({
    buyerKind,
    ...(effectiveParent ? { parentRequestId: effectiveParent } : {}),
    lines: lines.map((line) => {
      if (line.kind === 'custom') return { labelAr: line.labelAr.trim(), unitAr: line.unitAr.trim(), quantity: line.quantity };
      const discount = line.discountOpen && line.discountRequested !== '' ? normalizeMoneyInput(line.discountRequested) : '';
      return {
        catalogItemId: Number(line.catalogItemId),
        quantity: line.quantity,
        ...(discount && discount !== '0.00' ? { discountRequested: discount, discountReason: line.discountReason.trim() } : {}),
      };
    }),
  });

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || done || cancellationRequested || rootClosedForIncrease || blockedByUnpaidRoot || rootPending) return;
    const problem = validate();
    setError(problem);
    if (problem) return;
    if (!command.current) command.current = { key: newCommandKey(), body: buildBody() };
    const sent = command.current;
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await repository.submit(orderId, sent.body, sent.key);
      command.current = null;
      setDone(true);
      onSubmitted?.(result);
    } catch (e) {
      setError(awV2Message(e, lang));
      const kind = awV2ErrorKind(e);
      if (kind !== 'retry') command.current = null;
      if (kind === 'reload') loadContext();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (blockedByUnpaidRoot) {
    return <div className="aw2-notice" role="status">
      <p>{t('يوجد طلب مفتوح لهذا الأمر', 'An open request exists for this order')}</p>
      {openRootSummary?.requestNumber ? <p className="muted">{openRootSummary.requestNumber}</p> : null}
      {onOpenRequest ? <button type="button" className="btn-primary" data-action="open-root" onClick={() => onOpenRequest(openRootId)}>
        {t('افتح الطلب للمتابعة', 'Open the request')}</button> : null}
    </div>;
  }
  if (done) return <p className="aw2-notice" role="status">{t('أُرسل الطلب.', 'The request was sent.')}</p>;

  const buyerLocked = Boolean(effectiveParent);
  const lock = cancellationRequested || rootClosedForIncrease || rootPending;
  return <form className="aw2-form" onSubmit={submit} noValidate>
    <fieldset className="aw2-body" disabled={busy}>
    {effectiveParent ? <p className="muted">{t('زيادة على طلب مدفوع: يبقى المشتري كما في الطلب الأصلي.', 'Increase on a paid request: the buyer stays as in the original.')}</p> : null}
    {cancellationRequested ? <p role="alert" className="form-error">{t('طُلب إلغاء الطلب الأصلي؛ لا يمكن إضافة زيادة الآن.', 'Cancellation was requested on the original; no increase now.')}</p> : null}
    {rootClosedForIncrease && !cancellationRequested ? <p role="alert" className="form-error">{t('الطلب الأصلي ملغى أو قيد الإلغاء؛ لا يمكن إضافة زيادة عليه.', 'The original request is canceled or being canceled; no increase can be added.')}</p> : null}
    <fieldset className="aw2-buyer" disabled={buyerLocked}>
      <legend>{t('المشتري', 'Buyer')}</legend>
      {['individual', 'company'].map((kind) => <label key={kind}>
        <input type="radio" name="buyerKind" value={kind} checked={buyerKind === kind} onChange={() => { touch(); setBuyerKind(kind); }} />
        {kind === 'individual' ? t('فرد', 'Individual') : t('شركة أو مؤسسة', 'Company')}
      </label>)}
    </fieldset>
    {lines.map((line, index) => {
      const remove = lines.length > 1 ? <button type="button" className="btn-light" data-action="remove-line"
        aria-label={t(`حذف البند ${index + 1}`, `Remove line ${index + 1}`)}
        onClick={() => { touch(); setLines((all) => all.filter((_, i) => i !== index)); }}>{t('حذف', 'Remove')}</button> : null;
      if (line.kind === 'custom') {
        return <section className="aw2-line" data-line="custom" key={index} aria-label={t(`بند ${index + 1}`, `Line ${index + 1}`)}>
          <div className="aw2-line-head"><strong>{t('عمل غير مدرج', 'Unlisted work')}</strong>{remove}</div>
          <label>{t('وصف العمل', 'Work description')}<input name="labelAr" maxLength={300} value={line.labelAr} onChange={(e) => update(index, { labelAr: e.target.value })} /></label>
          <label>{t('الوحدة', 'Unit')}<input name="unitAr" maxLength={60} value={line.unitAr} onChange={(e) => update(index, { unitAr: e.target.value })} /></label>
          <label>{t('الكمية', 'Quantity')}<input name="quantity" inputMode="decimal" value={line.quantity} onChange={(e) => update(index, { quantity: normalizeDecimalInput(e.target.value) })} /></label>
          <p className="muted">{t('يحدد المحاسب السعر، ثم تؤكد موافقة العميل.', 'The accountant sets the price; then confirm the customer accepted it.')}</p>
        </section>;
      }
      const item = itemOf(line);
      const panel = `aw2-discount-${index}`;
      return <section className="aw2-line" data-line="list" key={index} aria-label={t(`بند ${index + 1}`, `Line ${index + 1}`)}>
        <div className="aw2-line-head"><strong>{t('بند من القائمة', 'Catalog item')}</strong>{remove}</div>
        <label>{t('البند', 'Item')}
          <select name="catalogItemId" value={line.catalogItemId} onChange={(e) => update(index, { catalogItemId: e.target.value })}>
            <option value="">{t('اختر', 'Choose')}</option>
            {items.map((it) => <option key={it.id} value={it.id}>{ar ? it.labelAr : (it.labelEn || it.labelAr)}</option>)}
          </select>
        </label>
        <p className="aw2-price" aria-live="polite">{t('سعر القائمة قبل الضريبة', 'List price excl. VAT')}: <span className="aw2-amount">
          {item ? `${formatSar(item.unitPrice, lang)}${item.unitAr ? ` / ${ar ? item.unitAr : (item.unitEn || item.unitAr)}` : ''}` : t('اختر بندًا لعرض سعره', 'Choose an item to see its price')}</span></p>
        <label>{t('الكمية', 'Quantity')}
          <input name="quantity" inputMode={item?.quantityKind === 'integer' ? 'numeric' : 'decimal'} value={line.quantity}
            onChange={(e) => update(index, { quantity: normalizeDecimalInput(e.target.value) })} />
        </label>
        <button type="button" className="btn-light" data-action="toggle-discount" aria-expanded={line.discountOpen} aria-controls={panel}
          onClick={() => update(index, { discountOpen: !line.discountOpen })}>{t('طلب خصم', 'Request a discount')}</button>
        <div className="aw2-discount" id={panel} hidden={!line.discountOpen}>
          <label>{t('الخصم بالريال قبل الضريبة', 'Discount (SAR, excl. VAT)')}
            <input name="discountRequested" inputMode="decimal" placeholder="10.00" value={line.discountRequested}
              onChange={(e) => update(index, { discountRequested: normalizeDecimalInput(e.target.value) })} />
          </label>
          <label>{t('سبب الخصم', 'Reason')}
            <textarea name="discountReason" maxLength={500} value={line.discountReason} onChange={(e) => update(index, { discountReason: e.target.value })} />
          </label>
          <p className="muted">{t('يتوقف التحصيل حتى يقرر المحاسب.', 'Collection waits for the accountant.')}</p>
        </div>
      </section>;
    })}
    <div className="aw2-actions">
      <button type="button" className="btn-light" data-action="add-list" disabled={lines.length >= 20}
        onClick={() => { touch(); setLines((all) => [...all, emptyList()]); }}>{t('إضافة بند من القائمة', 'Add catalog line')}</button>
      <button type="button" className="btn-light" data-action="add-custom" disabled={lines.length >= 20}
        onClick={() => { touch(); setLines((all) => [...all, emptyCustom()]); }}>{t('إضافة عمل غير مدرج', 'Add unlisted work')}</button>
    </div>
    {error ? <p role="alert" className="form-error">{error}</p> : null}
    {!context || rootError ? <button type="button" className="btn-light" data-action="reread" onClick={reread}>{t('إعادة المحاولة', 'Retry')}</button> : null}
    <button className="btn-primary" type="submit" disabled={busy || !context || lock}>
      {busy ? t('جارٍ الإرسال...', 'Sending...') : t('إرسال الطلب', 'Submit request')}</button>
    </fieldset>
  </form>;
}
