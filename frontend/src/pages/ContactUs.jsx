import React from 'react';
import { useLang } from '../context/LangContext';
import { legalBrandStatement, legalIdentity } from '../utils/legalInfo';

export default function ContactUs() {
  const { lang } = useLang();
  const statement = legalBrandStatement[lang] || legalBrandStatement.ar;

  return (
    <section className="legal-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="legal-page-hero">
        <span className="legal-page-kicker">{lang === 'ar' ? 'تواصل معنا' : 'Contact Us'}</span>
        <h1>{lang === 'ar' ? 'تواصل معنا' : 'Contact Us'}</h1>
        <p>
          {lang === 'ar'
            ? 'يمكن للمستخدمين المصرح لهم التواصل بشأن الوصول والدعم التشغيلي عبر القنوات التالية.'
            : 'Authorized users can contact the team about access and operational support through the channels below.'}
        </p>
      </div>

      <div className="legal-page-grid">
        <article className="legal-card legal-card-wide">
          <h2>{lang === 'ar' ? 'نطاق التواصل' : 'Contact scope'}</h2>
          {statement.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </article>

        <article className="legal-card">
          <h2>{lang === 'ar' ? 'قنوات البريد الرسمية' : 'Official email channels'}</h2>
          <div className="legal-contact-list">
            {legalIdentity.emails.map((email) => (
              <a key={email} href={`mailto:${email}`} className="legal-contact-item">
                {email}
              </a>
            ))}
          </div>
        </article>

        <article className="legal-card">
          <h2>{lang === 'ar' ? 'الموقع الرسمي' : 'Official website'}</h2>
          <a className="legal-contact-item" href={legalIdentity.websiteUrl} target="_blank" rel="noreferrer">
            {legalIdentity.websiteHost}
          </a>
          <p>
            {lang === 'ar'
              ? 'هذا النطاق هو نقطة الوصول التقنية للنظام ولا يُستخدم وحده لإثبات ملكية البرنامج أو البيانات.'
              : 'This domain is the technical access point for the system and does not by itself establish ownership of the software or data.'}
          </p>
        </article>

        <article className="legal-card legal-card-wide">
          <h2>{lang === 'ar' ? 'حدود التعريف' : 'Identity boundary'}</h2>
          <div className="legal-link-grid">
            <div className="legal-link-card">
              <strong>{lang === 'ar' ? 'حقوق الأطراف' : 'Party rights'}</strong>
              <span>{lang === 'ar' ? 'تُحدَّد بالعقود والأنظمة، لا بالهوية البصرية' : 'Governed by contracts and law, not visual branding'}</span>
            </div>
          </div>
        </article>
      </div>
    </section>
  );
}
