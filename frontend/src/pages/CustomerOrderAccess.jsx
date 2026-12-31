import React, { useEffect, useState } from 'react';

const base = '/api/customer/access';
export default function CustomerOrderAccess() {
  const [link, setLink] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    function readNewLink() {
      setLink(window.location.hash.slice(1));
    }
    window.addEventListener('hashchange', readNewLink);
    return () => window.removeEventListener('hashchange', readNewLink);
  }, []);
  return <OrderVerification key={link} link={link} />;
}

function OrderVerification({ link }) {
  const [challenge, setChallenge] = useState('');
  const [code, setCode] = useState('');
  const [reference, setReference] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);

  useEffect(() => {
    if (link) window.history.replaceState(window.history.state, '', window.location.pathname);
    else {
      let active = true;
      fetch(base + '/session', { cache: 'no-store' }).then(async response => {
        if (response.ok) {
          const data = await response.json();
          if (active) setReference(data.reference);
        }
      }).catch(() => {});
      return () => { active = false; };
    }
  }, [link]);

  useEffect(() => {
    if (!resendAt) return;
    const timer = setTimeout(() => setResendAt(0), Math.max(0, resendAt - Date.now()));
    return () => clearTimeout(timer);
  }, [resendAt]);

  async function submit(verify) {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(base + (verify ? '/challenges/verify' : '/challenges'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(verify ? { challengeId: challenge, code } : { link }),
      });
      if (!response.ok) throw new Error(verify && response.status === 401 ? 'الرمز غير صحيح أو انتهت صلاحيته.' : 'تعذر إكمال الطلب. حاول لاحقًا.');
      if (verify) {
        const session = await fetch(base + '/session', { cache: 'no-store' });
        if (!session.ok) throw new Error('تعذر فتح جلسة الطلب.');
        setReference((await session.json()).reference);
        setCode('');
      } else {
        setChallenge((await response.json()).challengeId);
        setCode('');
        setResendAt(Date.now() + 60000);
        setMessage('إذا كان الرابط صالحًا سيصلك الرمز على واتساب المستفيد.');
      }
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  return <section dir="rtl" className="customer-portal-page">
    <h1>الدخول إلى طلبك</h1>
    {reference ? <p>تم التحقق من طلبك رقم <bdi>{reference}</bdi>.</p> :
      /^[0-9a-f]{64}$/.test(link) ? <>
        <button disabled={busy || Boolean(resendAt)} onClick={() => submit(false)}>{challenge ? 'إعادة إرسال الرمز' : 'أرسل رمز التحقق'}</button>
        {challenge && <form onSubmit={event => { event.preventDefault(); submit(true); }}>
          <label>رمز التحقق <input dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
            value={code} onChange={event => setCode(event.target.value.replace(/[٠-٩]/g, n => String('٠١٢٣٤٥٦٧٨٩'.indexOf(n))))} /></label>
          <button disabled={busy || !/^\d{6}$/.test(code)}>تحقق وافتح الطلب</button>
        </form>}
      </> : <p>افتح الرابط الخاص بطلبك من رسالة الضمان أو امسح الرمز المطبوع على الشهادة.</p>}
    <p role="status">{message}</p>
  </section>;
}
