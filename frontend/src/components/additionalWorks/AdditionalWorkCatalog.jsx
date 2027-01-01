import React, { useEffect, useRef, useState } from 'react';
import repository from '../../repositories/additionalWorksRepository';
import { customerPaidOrdersApi } from '../../services/customerPaidOrdersApi';
import { awMessage, awMoney, parseAwNumber } from '../../utils/additionalWorks';
import { AC_TYPES, getAcTypeLabel } from '../../utils/internalOrders';

const blank = () => ({ code: '', labelAr: '', labelEn: '', unitAr: '', unitEn: '', referenceUnitPrice: '', quantityKind: 'integer', maxQuantity: '', requiresPhoto: false, status: 'active', sortOrder: '0', reason: '', kind: 'extra', acType: '' });

export default function AdditionalWorkCatalog({ lang = 'ar' }) {
  const ar = lang === 'ar';
  const [catalog, setCatalog] = useState(null); const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const generation = useRef(0);
  // Installation items serve customer-paid orders only: the kind selector shows once that feature is on. Off (or
  // unknown), the screen saves without kind and acType, so a new item is an extra and a stored item keeps its kind.
  const [kindsEnabled, setKindsEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    customerPaidOrdersApi.status().then(status => { if (live) setKindsEnabled(status?.enabled === true); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const load = async () => {
    const current = ++generation.current; setLoading(true); setError('');
    try { const value = await repository.catalog(true); if (current === generation.current) setCatalog(value); }
    catch (loadError) { if (current === generation.current) setError(awMessage(loadError, lang)); }
    finally { if (current === generation.current) setLoading(false); }
  };
  // Load the catalog once on mount; `load` is recreated every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); return () => { generation.current += 1; }; }, []);
  const change = (name, value) => setDraft(current => ({ ...current, [name]: value }));
  const save = async event => {
    event.preventDefault(); if (busy || !catalog || !draft) return;
    let item;
    try {
      const price = parseAwNumber(draft.referenceUnitPrice), max = parseAwNumber(draft.maxQuantity);
      if (!/^[a-z][a-z0-9_]{1,63}$/.test(draft.code) || !['labelAr', 'labelEn', 'unitAr', 'unitEn'].every(key => draft[key].trim())) throw new Error(ar ? 'أكمل رمز البند والوصف والوحدة باللغتين.' : 'Complete the code, labels and units in both languages.');
      if (price > 1000000) throw new Error(ar ? 'السعر المرجعي يتجاوز الحد المسموح.' : 'The reference price exceeds the allowed maximum.');
      if (!(max > 0) || (draft.quantityKind === 'integer' && !Number.isInteger(max))) throw new Error(ar ? 'الحد الأعلى يجب أن يطابق نوع الكمية ويزيد على صفر.' : 'Maximum quantity must be positive and match the quantity type.');
      if (!/^-?\d+$/.test(String(draft.sortOrder)) || Math.abs(Number(draft.sortOrder)) > 100000) throw new Error(ar ? 'ترتيب العرض غير صالح.' : 'Invalid sort order.');
      if (kindsEnabled && draft.kind === 'installation' && !draft.acType) throw new Error(ar ? 'اختر نوع المكيف لبند التركيب.' : 'Choose the AC type of the installation item.');
      const { acType, kind, ...fields } = draft;
      item = { ...fields, ...(kindsEnabled ? { kind, ...(kind === 'installation' ? { acType } : {}) } : {}), referenceUnitPrice: price, maxQuantity: max, sortOrder: Number(draft.sortOrder) };
      for (const key of ['code', 'labelAr', 'labelEn', 'unitAr', 'unitEn', 'reason']) item[key] = item[key].trim();
    } catch (validationError) { setError(validationError.code ? awMessage(validationError, lang) : validationError.message); return; }
    setBusy(true); setError(''); setNotice('');
    try { const updated = await repository.saveCatalog({ expectedCatalogVersion: catalog.catalogVersion, items: [item] }); setCatalog(updated); setDraft(null); setNotice(ar ? 'حُفظ البند بإصدار قائمة أسعار جديد.' : 'Item saved with the current catalog version.'); }
    catch (saveError) {
      if (Number(saveError?.response?.status ?? saveError?.status) === 409) { setDraft(null); await load(); setNotice(ar ? 'تغيّرت قائمة الأسعار. راجع النسخة المحدثة وافتح البند من جديد.' : 'The catalog changed. Review the latest version and reopen the item.'); }
      else setError(awMessage(saveError, lang));
    } finally { setBusy(false); }
  };
  const field = (name, label, maximum) => <label key={name}>{label}<input className="input" name={name} maxLength={maximum} value={draft[name]} disabled={busy || (name === 'code' && Boolean(draft.id))} onChange={event => change(name, event.target.value)} /></label>;
  return <section className="panel aw-catalog"><div className="aw-heading"><h2>{ar ? 'قائمة الأسعار' : 'Price catalog'}</h2><button className="btn-primary" disabled={loading || busy || !catalog} type="button" onClick={() => { setDraft(blank()); setNotice(''); setError(''); }}>{ar ? 'إضافة بند' : 'Add item'}</button></div>
    <p className="muted">{ar ? 'أسعار الوحدة غير شاملة الضريبة. لا تتغير لقطات الطلبات السابقة عند تعديل الكتالوج.' : 'Unit prices exclude VAT. Catalog changes do not rewrite previous request snapshots.'}</p>
    {catalog ? <p>{ar ? 'إصدار قائمة الأسعار' : 'Catalog version'}: {catalog.catalogVersion}</p> : null}
    {loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p> : null}{error ? <p className="form-error" role="alert">{error}</p> : null}{notice ? <p role="status">{notice}</p> : null}
    {!loading && catalog?.items?.length === 0 ? <p>{ar ? 'لا توجد بنود. أضف الأسعار المعتمدة من المحاسبة.' : 'No items. Enter the prices confirmed by accounting.'}</p> : null}
    <div className="aw-catalog-list">{(catalog?.items || []).map(item => <article className="aw-list-row" key={item.id}><div><strong>{ar ? item.labelAr : item.labelEn}</strong><p>{item.code} · {item.kind === 'installation' ? `${ar ? 'تركيب' : 'Installation'} · ${getAcTypeLabel(item.acType, lang)} · ` : ''}{awMoney(item.referenceUnitPrice, lang)} / {ar ? item.unitAr : item.unitEn} · {item.status === 'active' ? (ar ? 'نشط' : 'Active') : (ar ? 'متوقف' : 'Inactive')}</p></div><button className="btn-light" disabled={busy} type="button" onClick={() => { setDraft({ id: item.id, code: item.code, labelAr: item.labelAr, labelEn: item.labelEn, unitAr: item.unitAr, unitEn: item.unitEn, referenceUnitPrice: String(item.referenceUnitPrice), quantityKind: item.quantityKind, maxQuantity: String(item.maxQuantity), requiresPhoto: item.requiresPhoto, status: item.status, sortOrder: String(item.sortOrder), reason: '', kind: item.kind || 'extra', acType: item.acType || '' }); setError(''); }}>{ar ? 'تعديل البند' : 'Edit item'}</button></article>)}</div>
    {draft ? <form className="aw-catalog-form" onSubmit={save} data-aw-catalog-form><h3>{draft.id ? (ar ? 'تعديل بند' : 'Edit item') : (ar ? 'بند جديد' : 'New item')}</h3><div className="aw-form-grid">
      {field('code', ar ? 'رمز ثابت بالإنجليزية' : 'Stable code', 64)}{field('labelAr', ar ? 'الوصف بالعربية' : 'Arabic label', 300)}{field('labelEn', ar ? 'الوصف بالإنجليزية' : 'English label', 300)}{field('unitAr', ar ? 'الوحدة بالعربية' : 'Arabic unit', 60)}{field('unitEn', ar ? 'الوحدة بالإنجليزية' : 'English unit', 60)}
      {kindsEnabled ? <label>{ar ? 'نوع البند' : 'Item kind'}<select className="input" name="kind" value={draft.kind} disabled={busy} onChange={event => change('kind', event.target.value)}><option value="extra">{ar ? 'عمل إضافي' : 'Extra work'}</option><option value="installation">{ar ? 'تركيب' : 'Installation'}</option></select></label> : null}
      {kindsEnabled && draft.kind === 'installation' ? <label>{ar ? 'نوع المكيف' : 'AC type'}<select className="input" name="acType" value={draft.acType} disabled={busy} onChange={event => change('acType', event.target.value)}><option value="">{ar ? 'اختر' : 'Choose'}</option>{[...new Set([...AC_TYPES, ...(draft.acType ? [draft.acType] : [])])].map(value => <option key={value} value={value}>{getAcTypeLabel(value, lang)}</option>)}</select></label> : null}
      <label>{ar ? 'السعر المرجعي دون الضريبة' : 'Reference price excluding VAT'}<input className="input" name="referenceUnitPrice" inputMode="decimal" value={draft.referenceUnitPrice} disabled={busy} onChange={event => change('referenceUnitPrice', event.target.value)} /></label>
      <label>{ar ? 'نوع الكمية' : 'Quantity type'}<select className="input" name="quantityKind" value={draft.quantityKind} disabled={busy} onChange={event => change('quantityKind', event.target.value)}><option value="integer">{ar ? 'عدد صحيح' : 'Whole units'}</option><option value="decimal">{ar ? 'عدد عشري' : 'Decimal units'}</option></select></label>
      <label>{ar ? 'الحد الأعلى للكمية' : 'Maximum quantity'}<input className="input" name="maxQuantity" inputMode="decimal" disabled={busy} value={draft.maxQuantity} onChange={event => change('maxQuantity', event.target.value)} /></label>
      <label>{ar ? 'الحالة' : 'Status'}<select className="input" name="status" value={draft.status} disabled={busy} onChange={event => change('status', event.target.value)}><option value="active">{ar ? 'نشط' : 'Active'}</option><option value="inactive">{ar ? 'متوقف' : 'Inactive'}</option></select></label>
      {field('sortOrder', ar ? 'ترتيب العرض' : 'Sort order', 8)}
      <label><input type="checkbox" name="requiresPhoto" checked={draft.requiresPhoto} disabled={busy} onChange={event => change('requiresPhoto', event.target.checked)} /> {ar ? 'يتطلب صورة إثبات' : 'Photo evidence required'}</label>
    </div><label>{ar ? 'سبب التغيير' : 'Change reason'}<textarea className="input" name="catalogReason" maxLength={1000} disabled={busy} value={draft.reason} onChange={event => change('reason', event.target.value)} /></label><div className="aw-actions"><button className="btn-primary" disabled={busy} type="submit">{busy ? (ar ? 'جارٍ الحفظ...' : 'Saving...') : (ar ? 'حفظ البند' : 'Save item')}</button><button className="btn-light" disabled={busy} type="button" onClick={() => setDraft(null)}>{ar ? 'إلغاء' : 'Cancel'}</button></div></form> : null}
  </section>;
}
