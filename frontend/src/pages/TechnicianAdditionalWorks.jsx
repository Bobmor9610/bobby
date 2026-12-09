import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useLang } from '../context/LangContext';
import repository from '../repositories/additionalWorksRepository';
import coreRepository from '../repositories/coreRepository';
import AdditionalWorkForm from '../components/additionalWorks/AdditionalWorkForm';
import { awMessage, awMoney, awStatus } from '../utils/additionalWorks';
import useAwStatus from '../hooks/useAwStatus';
import v2Repository from '../repositories/awV2Repository';
import AwRequestForm from '../components/awV2/AwRequestForm';
import AwRequestDetail from '../components/awV2/AwRequestDetail';
import AwCustodyPanel from '../components/awV2/AwCustodyPanel';
import { formatSar } from '../utils/awMoneyText';
import { awV2Message, awV2NextAction, awV2Status } from '../utils/awV2';
import '../components/awV2/AwV2.css';
import '../components/additionalWorks/TechnicianAdditionalWorks.css';

function Photos({ request, lang }) {
  const [photos, setPhotos] = useState([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true; const urls = [];
    setPhotos([]); setFailed(false);
    Promise.all((request.files || []).map(async file => {
      try {
        const url = await repository.photoUrl(request.id, file.id);
        if (!active) { URL.revokeObjectURL(url); return null; }
        urls.push(url); return { ...file, url };
      } catch { if (active) setFailed(true); return null; }
    })).then(rows => { if (active) setPhotos(rows.filter(Boolean)); });
    return () => { active = false; urls.forEach(url => URL.revokeObjectURL(url)); };
  }, [request]);
  return <section className="aw-technician-files">
    {failed ? <p role="alert">{lang === 'ar' ? 'تعذر تحميل بعض الصور.' : 'Some photos could not be loaded.'}</p> : null}
    {photos.map(photo => <a href={photo.url} target="_blank" rel="noreferrer" key={photo.id}><img src={photo.url} alt={`${photo.kind}: ${photo.fileName}`} /></a>)}
  </section>;
}

function LegacyTechnicianAdditionalWorks({ view = 'list', readOnly = false, embedded = false }) {
  const { orderId } = useParams();
  const { lang } = useLang(); const ar = lang === 'ar';
  const [order, setOrder] = useState(null);
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0), detailGeneration = useRef(0);

  const readList = async (next = null) => {
    const current = ++generation.current;
    setLoading(true); setError('');
    try {
      const data = await repository.listTechnician({ status, ...(next ? { cursorId: next.id, cursorSubmittedAt: next.submittedAt } : {}) });
      if (current !== generation.current) return;
      setRows(old => next ? [...old, ...(data.items || [])] : data.items || []); setCursor(data.nextCursor || null);
    } catch (cause) { if (current === generation.current) setError(awMessage(cause, lang)); }
    finally { if (current === generation.current) setLoading(false); }
  };

  useEffect(() => {
    if (view === 'create') {
      let active = true; setLoading(true); setError(''); setOrder(null); setSelected(null);
      coreRepository.technicians.getOrderById(orderId).then(data => {
        if (active) { setOrder(data); if (!data) setError(ar ? 'طلب الخدمة غير موجود.' : 'Service order not found.'); }
      }, cause => { if (active) setError(awMessage(cause, lang)); }).finally(() => { if (active) setLoading(false); });
      return () => { active = false; };
    }
    readList();
    return () => { generation.current += 1; detailGeneration.current += 1; };
    // The selected filter and route define each independent server read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, orderId, status, lang]);

  const open = async id => {
    const current = ++detailGeneration.current; setLoading(true); setError(''); setSelected(null); setEditing(false);
    try { const detail = await repository.getTechnician(id); if (current === detailGeneration.current) setSelected(detail); }
    catch (cause) { if (current === detailGeneration.current) setError(awMessage(cause, lang)); }
    finally { if (current === detailGeneration.current) setLoading(false); }
  };
  const download = async kind => {
    try { setError(''); await repository.download(selected.id, kind); }
    catch (cause) { setError(awMessage(cause, lang)); }
  };
  const saved = detail => { setSelected(detail); setEditing(false); if (view === 'list') readList(); };

  return <section className={embedded ? undefined : 'page-shell'} dir={ar ? 'rtl' : 'ltr'}>
    {embedded ? null : <header className="panel"><h1>{ar ? 'الأعمال الإضافية' : 'Additional works'}</h1>
      <p>{ar ? 'طلباتك وطلبات فريقك بحسب الصلاحية. ارفع الطلب من صفحة أمر الخدمة المحدد.' : 'Your scoped requests and team requests. Submit from a specific service order.'}</p>
      <Link className="btn-light" to="/technician">{ar ? 'العودة للمهام' : 'Back to tasks'}</Link>{view === 'create' ? <Link className="btn-light" to="/technician/additional-works">{ar ? 'قائمة الأعمال الإضافية' : 'Additional works list'}</Link> : null}
    </header>}
    {error ? <p className="panel" role="alert">{error}</p> : null}
    {loading ? <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p> : null}
    {view === 'create' && order && !selected ? <section className="panel">
      <h2>{order.soId || order.requestNumber || order.id}</h2>
      {['in_transit', 'completed'].includes(order.status) ? <AdditionalWorkForm key={order.id} order={order} lang={lang} onSaved={saved} /> : <p role="status">{awMessage({ code: 'ADDITIONAL_WORK_ORDER_NOT_ELIGIBLE' }, lang)}</p>}
    </section> : null}
    {view === 'list' ? <section className="panel aw-technician-list">
      <label>{ar ? 'حالة الطلب' : 'Request status'}<select className="input" value={status} onChange={event => { setRows([]); setCursor(null); setStatus(event.target.value); }}>
        <option value="">{ar ? 'جميع الحالات' : 'All states'}</option>{['submitted', 'returned_for_correction', 'approved', 'rejected', 'voided'].map(value => <option key={value} value={value}>{awStatus(value, lang)}</option>)}
      </select></label>
      <button className="btn-light" disabled={loading} onClick={() => readList()} type="button">{ar ? 'تحديث' : 'Refresh'}</button>
      {!rows.length && !loading && !error ? <p>{ar ? 'لا توجد طلبات ضمن هذا النطاق.' : 'No requests in this scope.'}</p> : null}
      {rows.map(row => <article key={row.id}><strong>{row.requestNumber}</strong><span>{row.orderReference} · {row.city} · {row.technicianName}</span><span>{awStatus(row.status, lang)}</span><span>{awMoney(row.approvedTotal ?? row.proposedTotal, lang)}</span><button type="button" className="btn-light" disabled={loading} onClick={() => open(row.id)}>{ar ? 'فتح الطلب' : 'Open request'}</button></article>)}
      {cursor ? <button className="btn-light" disabled={loading} type="button" onClick={() => readList(cursor)}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
    </section> : null}
    {selected ? <section className="panel aw-technician-detail">
      <h2>{selected.requestNumber} · {awStatus(selected.status, lang)}</h2>
      {selected.decisionNote ? <p>{ar ? 'ملاحظة المحاسبة' : 'Accounting note'}: {selected.decisionNote}</p> : null}
      <p>{ar ? 'المقترح شامل الضريبة' : 'Proposed total including VAT'}: {awMoney(selected.proposedTotal, lang)} · {ar ? 'المستلم' : 'Collected'}: {awMoney(selected.collectedAmount, lang)}</p>
      {selected.approvedTotal !== null && selected.approvedTotal !== undefined ? <p>{ar ? 'المعتمد شامل الضريبة' : 'Approved total including VAT'}: {awMoney(selected.approvedTotal, lang)}</p> : null}
      {editing ? <AdditionalWorkForm key={`${selected.id}-${selected.version}`} order={{ id: selected.serviceOrderId }} initialRequest={selected} lang={lang} onSaved={saved} onConflict={open} /> : <>
        {(selected.lines || []).map(line => <article key={line.id}><strong>{ar ? line.labelAr : line.labelEn || line.labelAr}</strong><p>{line.quantity} {ar ? line.unitAr : line.unitEn || line.unitAr} · {ar ? 'سعر مقترح' : 'Proposed price'} {awMoney(line.proposedUnitPrice, lang)}</p></article>)}
        <Photos request={selected} lang={lang} />
        {selected.status === 'returned_for_correction' && !readOnly ? <button className="btn-primary" type="button" onClick={() => setEditing(true)}>{ar ? 'تصحيح وإعادة إرسال' : 'Correct and resubmit'}</button> : null}
      </>}
      <button className="btn-light" type="button" onClick={() => download('receipt')}>{ar ? 'تحميل إيصال مبدئي — غير معتمد' : 'Download provisional receipt — not approved'}</button>
      {selected.status === 'approved' ? <button className="btn-primary" type="button" onClick={() => download('certificate')}>{ar ? 'تحميل الشهادة المعتمدة' : 'Download approved certificate'}</button> : null}
      <details><summary>{ar ? 'سجل الطلب' : 'Request history'}</summary><ol>{(selected.events || []).map(event => <li key={event.id}>{event.createdAt} · {event.actorName} · {event.action} · {event.note}</li>)}</ol></details>
      <button className="btn-light" type="button" onClick={() => { detailGeneration.current += 1; setSelected(null); setEditing(false); }}>{ar ? 'إغلاق التفاصيل' : 'Close detail'}</button>
    </section> : null}
  </section>;
}

function TechnicianAwV2({ view, orderId, lang }) {
  const ar = lang === 'ar';
  const [rows, setRows] = useState([]); const [cursor, setCursor] = useState(null); const [selected, setSelected] = useState(null);
  const [error, setError] = useState(''); const [increase, setIncrease] = useState(false);
  const [loading, setLoading] = useState(false); const [loaded, setLoaded] = useState(false);
  const busy = useRef(false);
  const load = async (next) => {
    if (busy.current) return;
    busy.current = true; setLoading(true);
    try { const page = await v2Repository.listTechnician(next); setRows((old) => (next ? [...old, ...page.items] : page.items)); setCursor(page.nextCursor || null); setError(''); setLoaded(true); }
    catch (cause) { setError(awV2Message(cause, lang)); }
    finally { busy.current = false; setLoading(false); }
  };
  // The list is read once per view change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (view !== 'create') load(null); }, [view]);
  const onMode = useCallback((mode) => setIncrease(Boolean(mode.increase)), []);
  const backToTasks = <Link className="btn-light" to="/technician">{ar ? 'العودة للمهام' : 'Back to tasks'}</Link>;
  const help = <details className="panel"><summary>{ar ? 'كيف تعمل الأعمال الإضافية' : 'How additional works work'}</summary><ol>
    <li>{ar ? 'اختر البند والكمية؛ السعر من قائمة المنشأة ولا يُعدَّل.' : 'Pick the item and quantity; the price comes from the company list and cannot be edited.'}</li>
    <li>{ar ? 'اطلب الخصم بالريال مع السبب، وانتظر قرار المحاسب قبل التحصيل.' : 'Request a discount in riyals with a reason, and wait for the accountant before collecting.'}</li>
    <li>{ar ? 'حصّل المبلغ المعروض كاملًا، وورّد كل طلب بتحويل مستقل.' : 'Collect the displayed amount in full, and remit each request in a separate transfer.'}</li></ol></details>;
  if (view === 'create') {
    return <section className="page-shell" dir={ar ? 'rtl' : 'ltr'}><header className="panel"><h1>{increase ? (ar ? 'زيادة كمية على طلب مدفوع' : 'Increase on a paid request') : (ar ? 'طلب أعمال إضافية' : 'Additional works request')}</h1>
      {backToTasks}<Link className="btn-light" to="/technician/additional-works">{ar ? 'قائمة الأعمال الإضافية' : 'Additional works list'}</Link></header>
      {help}
      <article className="panel"><AwRequestForm key={orderId} orderId={orderId} lang={lang} onMode={onMode} onSubmitted={(r) => setSelected(r.id)} onOpenRequest={setSelected} /></article>
      {selected ? <AwRequestDetail requestId={selected} lang={lang} onBack={() => setSelected(null)} /> : null}</section>;
  }
  if (selected) return <section className="page-shell" dir={ar ? 'rtl' : 'ltr'}>
    <header className="panel"><h1>{ar ? 'الأعمال الإضافية' : 'Additional works'}</h1>{backToTasks}</header>
    <AwRequestDetail requestId={selected} lang={lang} onBack={() => { setSelected(null); load(null); }} /></section>;
  return <section className="page-shell" dir={ar ? 'rtl' : 'ltr'}>
    <header className="panel"><h1>{ar ? 'الأعمال الإضافية' : 'Additional works'}</h1>{backToTasks}</header>
    {help}
    <AwCustodyPanel lang={lang} />
    <article className="panel">
      {loading && !rows.length ? <p role="status">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p> : null}
      {loaded && !rows.length && !error ? <p role="status" data-empty>{ar ? 'لا توجد طلبات.' : 'No requests.'}</p> : null}
      {rows.map((row) => <div className="aw2-row" key={row.id}><div><strong>{row.requestNumber}</strong>
      <p>{awV2Status(row.status, lang)} · <span className="aw2-amount">{row.status === 'pricing_pending' ? (ar ? 'بانتظار التسعير' : 'Awaiting price') : formatSar(row.grossTotal, lang)}</span></p><p>{awV2NextAction(row.nextAction, lang)}</p></div>
      <button type="button" className="btn-primary" onClick={() => setSelected(row.id)}>{ar ? 'فتح' : 'Open'}</button></div>)}
      {cursor ? <button type="button" className="btn-light" data-action="load-more" disabled={loading} onClick={() => load(cursor)}>{ar ? 'تحميل المزيد' : 'Load more'}</button> : null}
      {error ? <p role="alert" className="form-error">{error}</p> : null}</article>
    <h2>{ar ? 'طلبات سابقة (النظام السابق)' : 'Earlier requests (previous system)'}</h2>
    <LegacyTechnicianAdditionalWorks view="list" readOnly embedded />
  </section>;
}

// v2 renders only when both cut-over flags are on. While the status loads, and on any error or timeout (all off),
// no v2 request is made: the loading state shows, then the November page.
export default function TechnicianAdditionalWorks(props) {
  const { orderId } = useParams(); const { lang } = useLang(); const status = useAwStatus();
  if (status.loading) return <p role="status">{lang === 'ar' ? 'جارٍ التحميل…' : 'Loading…'}</p>;
  if (status.awHttp && status.awWrites) return <TechnicianAwV2 view={props.view || 'list'} orderId={orderId} lang={lang} />;
  return <LegacyTechnicianAdditionalWorks {...props} />;
}
