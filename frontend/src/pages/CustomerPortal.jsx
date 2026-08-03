import React from 'react';
import { FiCheckCircle, FiClock, FiMessageCircle } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';

const copy = {
  ar: {
    title: 'بوابة العميل',
    subtitle: 'مساحتك لمتابعة الطلبات والتواصل مع خدمة العملاء بوضوح.',
    cards: [
      ['متابعة الطلب', 'سيتم عرض حالة طلباتك وتحديثاتها هنا.'],
      ['تواصل واضح', 'يمكنك معرفة الخطوة القادمة وما يحتاجه الفريق منك.'],
      ['إغلاق بثقة', 'نغلق الطلب بعد اكتماله ووضوح النتيجة.'],
    ],
  },
  en: {
    title: 'Customer Portal',
    subtitle: 'Your space to follow requests and communicate clearly with customer care.',
    cards: [
      ['Request tracking', 'Your request status and updates will appear here.'],
      ['Clear communication', 'You can see the next step and what the team needs from you.'],
      ['Confident closure', 'Requests close after completion and a clear outcome.'],
    ],
  },
};

const icons = [FiClock, FiMessageCircle, FiCheckCircle];

export default function CustomerPortal() {
  const { user } = useAuth();
  const { lang } = useLang();
  const ui = copy[lang] || copy.ar;

  return (
    <section className="customer-portal-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="customer-portal-hero">
        <p className="program-control-kicker">{user?.email}</p>
        <h1>{ui.title}</h1>
        <p>{ui.subtitle}</p>
      </div>
      <div className="customer-portal-grid">
        {ui.cards.map(([title, body], index) => {
          const Icon = icons[index] || FiCheckCircle;
          return (
            <article className="customer-portal-card" key={title}>
              <Icon aria-hidden="true" />
              <h2>{title}</h2>
              <p>{body}</p>
            </article>
          );
        })}
      </div>
    </section>
  );
}
