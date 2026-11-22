import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { operationsService } from '../services/api';
const unwrap = (response) => response?.data?.data || response?.data || response;

function TriageMessage({ message, linked, refresh }) {
  const [orderId, setOrderId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Keep the same command key across interrupted retries with unchanged inputs.
  const command = useRef(null);
  const submit = async (event, unlink = false) => {
    event.preventDefault();
    if (busy || !reason.trim() || (!unlink && !/^[1-9]\d*$/.test(orderId))) return;
    const signature = JSON.stringify([unlink, orderId, reason.trim(), message.version]);
    if (command.current?.signature !== signature) command.current = { signature, key: crypto.randomUUID() };
    setBusy(true); setError('');
    try {
      const payload = { reason: reason.trim(), expectedVersion: message.version, idempotencyKey: command.current.key };
      if (unlink) await operationsService.unlinkWhatsAppMessage(message.id, payload);
      else await operationsService.linkWhatsAppMessage(message.id, { ...payload, orderId: Number(orderId) });
      await refresh();
    } catch (failure) {
      setError(failure?.response?.status === 409 ? 'تعارض: تغيرت الرسالة. حدّث القائمة وراجع الربط قبل المحاولة.' : failure?.response?.data?.message || 'تعذر إتمام الربط. راجع الطلب والسبب ثم حدّث القائمة.');
    } finally { setBusy(false); }
  };
  return <article className="detail-card">
    <p>{message.contact_name || message.from_phone || 'هوية غير مدعومة'}</p>
    <p>{message.body || 'رسالة دون نص؛ راجع نوع الرسالة.'}</p>
    {message.service_order_id ? <p>معرّف الطلب الداخلي: {message.service_order_id}</p> : null}
    <form onSubmit={submit}>
      <label>معرّف الطلب الداخلي<input className="input" inputMode="numeric" pattern="[1-9][0-9]*" required value={orderId} onChange={e => setOrderId(e.target.value)} /></label>
      <label>سبب الربط أو التصحيح<input className="input" required value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button type="submit" className="btn-primary" disabled={busy || !reason.trim() || !/^[1-9]\d*$/.test(orderId)}>ربط بالطلب المحدد</button>
      {linked ? <button type="button" className="btn-light" disabled={busy || !reason.trim()} onClick={e => submit(e, true)}>فك الربط اليدوي</button> : null}
    </form>
    {error ? <p role="alert">{error}</p> : null}
  </article>;
}
export default function WhatsAppTriagePage() {
  const { user } = useAuth();
  const allowed = ['admin', 'operations_manager'].includes(user?.role);
  const [linked, setLinked] = useState(false);
  const [messages, setMessages] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const load = useCallback(async (next = null) => {
    if (!allowed) return;
    const version = ++generation.current;
    setBusy(true); setError('');
    try {
      const data = unwrap(await operationsService[linked ? 'listWhatsAppLinked' : 'listWhatsAppUnlinked']({ limit: 25, ...(next ? { cursor: next } : {}) }));
      if (generation.current !== version) return;
      setMessages(data?.messages || []); setCursor(data?.nextCursor || null);
    } catch (failure) {
      if (generation.current === version) setError(failure?.response?.data?.message || 'تعذر تحميل قائمة الفرز.');
    } finally { if (generation.current === version) setBusy(false); }
  }, [allowed, linked]);
  useEffect(() => { setMessages([]); load(); return () => { generation.current += 1; }; }, [load]);
  if (!allowed) return <p role="alert">هذه الصفحة للإدارة ومدير العمليات فقط.</p>;
  return <section className="page-shell" dir="rtl">
    <h1>فرز وارد واتساب</h1>
    <p>اختر طلبًا محليًا محددًا. يتحقق الخادم من تطابق هاتف العميل والحساب؛ لا يتغير موعد الطلب أو إسناده.</p>
    <div className="ops-inline-actions">
      <button type="button" className="btn-light" onClick={() => setLinked(false)} aria-pressed={!linked}>غير مرتبط</button>
      <button type="button" className="btn-light" onClick={() => setLinked(true)} aria-pressed={linked}>مرتبط يدويًا / تصحيح</button>
      <button type="button" className="btn-light" disabled={busy} onClick={() => load()}>تحديث القائمة</button>
    </div>
    {error ? <p role="alert">{error}</p> : null}
    {busy ? <p role="status">جارٍ التحميل...</p> : null}
    {!busy && !error && !messages.length ? <p>لا توجد رسائل في هذه القائمة.</p> : null}
    {messages.map(message => <TriageMessage key={`${linked}:${message.id}:${message.version}`} message={message} linked={linked} refresh={() => load()} />)}
    {cursor ? <button type="button" className="btn-light" disabled={busy} onClick={() => load(cursor)}>الصفحة التالية</button> : null}
  </section>;
}
