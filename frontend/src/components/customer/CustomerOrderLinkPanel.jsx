import React, { useState } from 'react';
import apiClient from '../../services/api';

const labels = {
  ar: { open: 'إدارة رابط العميل', load: 'عرض حالة الرابط', close: 'إغلاق', choose: 'اختر جوال المستفيد', confirm: 'تحققت من أن الرقم المختار يعود للمستفيد من هذا الطلب', issue: 'إصدار رابط العميل', revoke: 'إبطال الرابط والجلسة', confirmRevoke: 'تأكيد الإبطال', cancel: 'تراجع', active: 'الرابط الصادر صالح حتى', expired: 'انتهت صلاحية الرابط في', none: 'لا يوجد جوال صالح في سجل الطلب.', link: 'انسخ الرابط لتسليمه للمستفيد المتحقق منه', conflict: 'تغيّرت حالة الطلب. اعرض الحالة مجددًا.', failed: 'تعذر إتمام العملية. حدّث الحالة قبل المحاولة مجددًا.', unavailable: 'إدارة الرابط غير متاحة لهذا الطلب.', revoked: 'تم إبطال الرابط والجلسة المرتبطة به.' },
  en: { open: 'Manage customer link', load: 'Read link status', close: 'Close', choose: 'Select beneficiary phone', confirm: 'I verified that the selected number belongs to this order’s beneficiary', issue: 'Issue customer link', revoke: 'Revoke link and session', confirmRevoke: 'Confirm revocation', cancel: 'Cancel', active: 'Issued link valid until', expired: 'Link expired on', none: 'No valid phone is recorded on this order.', link: 'Copy the link for the verified beneficiary', conflict: 'The order changed. Reload its status.', failed: 'Could not complete the operation. Reload its status before retrying.', unavailable: 'Link management is unavailable for this order.', revoked: 'The link and its session were revoked.' },
};

export default function CustomerOrderLinkPanel({ order, lang = 'ar' }) {
  const t = labels[lang] || labels.ar;
  const id = String(order.numericId || order.id || '').replace(/^ORD-/, '');
  const [open, setOpen] = useState(false);
  const [state, setState] = useState(null);
  const [recipient, setRecipient] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  const [message, setMessage] = useState('');
  if (!/^[1-9]\d*$/.test(id)) return null;
  const path = '/customer-service/orders/' + id + '/access-link';

  async function run(action) {
    setBusy(true);
    setMessage('');
    setLink('');
    try {
      if (action === 'read') {
        const { data } = await apiClient.get(path);
        setRecipient('');
        setState(data);
      } else if (action === 'issue') {
        const { data } = await apiClient.post(path, { recipient, confirmed, revision: state.revision, customerName: state.customerName });
        setState({ ...state, revision: data.revision, version: data.version, validUntil: data.validUntil, recipient });
        setLink(window.location.origin + data.path);
      } else {
        const { data } = await apiClient.post(path + '/revoke', { version: state.version, revision: state.revision });
        setState({ ...state, revision: data.revision, version: null, validUntil: null, recipient: null });
        setRecipient('');
        setMessage(t.revoked);
      }
    } catch (error) {
      const status = error.response?.status;
      setState(null);
      setMessage(status === 409 ? t.conflict : status === 404 || status === 403 ? t.unavailable : t.failed);
    } finally {
      setConfirmed(false);
      setRevoking(false);
      setBusy(false);
    }
  }

  return <section className="task-mini-panel">
    <button type="button" disabled={busy} aria-expanded={open} onClick={() => {
      setOpen(!open);
      if (!open) void run('read');
      else { setLink(''); setState(null); setRevoking(false); }
    }}>{open ? t.close : t.open}</button>
    {open && <>
      {message && <p role="status">{message}</p>}
      {!state && !busy && <button type="button" onClick={() => run('read')}>{t.load}</button>}
      {state && <><strong>{state.customerName}</strong>
        {state.version ? <>
          <p>{Date.parse(state.validUntil) > Date.now() ? t.active : t.expired} {new Date(state.validUntil).toLocaleDateString(lang)} · <bdi>{state.recipient}</bdi></p>
          {link && <label>{t.link}<input dir="ltr" readOnly value={link} onFocus={e => e.target.select()} /></label>}
          {revoking ? <>
            <button type="button" disabled={busy} onClick={() => run('revoke')}>{t.confirmRevoke}</button>
            <button type="button" disabled={busy} onClick={() => setRevoking(false)}>{t.cancel}</button>
          </> : <button type="button" onClick={() => setRevoking(true)}>{t.revoke}</button>}
        </> : state.contacts.length ? <>
          <label>{t.choose}<select disabled={busy} value={recipient} onChange={e => { setRecipient(e.target.value); setConfirmed(false); }}>
            <option value="">—</option>{state.contacts.map(phone => <option key={phone} value={phone}>{phone}</option>)}
          </select></label>
          <label><input type="checkbox" checked={confirmed} disabled={!recipient || busy} onChange={e => setConfirmed(e.target.checked)} /> {t.confirm}</label>
          <button type="button" disabled={!confirmed || !recipient || busy} onClick={() => run('issue')}>{t.issue}</button>
        </> : <p>{t.none}</p>}
      </>}
    </>}
  </section>;
}
