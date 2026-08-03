import React from 'react';
import { Link } from 'react-router-dom';
import { useLang } from '../context/LangContext';
import { legalIdentity } from '../utils/legalInfo';

const supportEmail = legalIdentity.emails[0];

export default function DataDeletion() {
  const { lang } = useLang();

  return (
    <section className="legal-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="legal-page-hero">
        <span className="legal-page-kicker">{lang === 'ar' ? 'حذف بيانات المستخدم' : 'User data deletion'}</span>
        <h1>{lang === 'ar' ? 'تعليمات حذف البيانات' : 'Data deletion instructions'}</h1>
        <p>
          {lang === 'ar'
            ? 'يمكنك طلب حذف أو تصحيح بياناتك الشخصية المرتبطة بخدمات kumeelalnahab.com.'
            : 'You can request deletion or correction of personal data associated with kumeelalnahab.com services.'}
        </p>
      </div>

      <div className="legal-page-grid">
        <article className="legal-card legal-card-wide">
          <h2>{lang === 'ar' ? 'كيف تطلب الحذف' : 'How to request deletion'}</h2>
          <ol className="legal-list">
            <li>
              {lang === 'ar'
                ? `أرسل بريدًا إلى ${supportEmail} من عنوان البريد المسجل لدينا إن أمكن.`
                : `Email ${supportEmail} from the address we have on file when possible.`}
            </li>
            <li>
              {lang === 'ar'
                ? 'اذكر اسمك ورقم الجوال أو رقم الطلب لتسهيل التحقق.'
                : 'Include your name and phone number or order reference for verification.'}
            </li>
            <li>
              {lang === 'ar'
                ? 'اكتب "طلب حذف بيانات" في موضوع الرسالة.'
                : 'Use the subject line "Data deletion request".'}
            </li>
          </ol>
          <p>
            {lang === 'ar'
              ? 'سنرد خلال فترة معقولة ونؤكد ما تم حذفه أو الاحتفاظ به لأسباب قانونية/تشغيلية (مثل سجلات الفواتير).'
              : 'We will respond within a reasonable time and confirm what was deleted or retained for legal/operational reasons (such as billing records).'}
          </p>
        </article>

        <article className="legal-card">
          <h2>{lang === 'ar' ? 'ما الذي قد يُحذف' : 'What may be deleted'}</h2>
          <ul className="legal-list">
            <li>{lang === 'ar' ? 'بيانات التواصل (الاسم، الجوال، البريد).' : 'Contact details (name, phone, email).'}</li>
            <li>{lang === 'ar' ? 'ملاحظات الطلب غير المطلوبة للامتثال.' : 'Order notes not required for compliance.'}</li>
            <li>{lang === 'ar' ? 'سجل رسائل واتساب التشغيلية عند الطلب والتحقق.' : 'Operational WhatsApp message history upon request and verification.'}</li>
          </ul>
        </article>

        <article className="legal-card">
          <h2>{lang === 'ar' ? 'تواصل مباشر' : 'Direct contact'}</h2>
          <div className="legal-link-grid">
            <a className="legal-link-card" href={`mailto:${supportEmail}?subject=${encodeURIComponent(lang === 'ar' ? 'طلب حذف بيانات' : 'Data deletion request')}`}>
              <strong>{lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}</strong>
              <span>{supportEmail}</span>
            </a>
            <Link className="legal-link-card" to="/privacy">
              <strong>{lang === 'ar' ? 'سياسة الخصوصية' : 'Privacy Policy'}</strong>
              <span>{legalIdentity.websiteHost}/privacy</span>
            </Link>
          </div>
        </article>
      </div>
    </section>
  );
}
