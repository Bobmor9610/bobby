import React from 'react';
import { Link } from 'react-router-dom';
import { useLang } from '../context/LangContext';
import { legalBrandStatement, legalIdentity } from '../utils/legalInfo';

export default function TermsOfService() {
  const { lang } = useLang();
  const statement = legalBrandStatement[lang] || legalBrandStatement.ar;

  return (
    <section className="legal-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="legal-page-hero">
        <span className="legal-page-kicker">{lang === 'ar' ? 'شروط الاستخدام' : 'Terms of Service'}</span>
        <h1>{lang === 'ar' ? 'شروط الاستخدام' : 'Terms of Service'}</h1>
        <p>
          {lang === 'ar'
            ? 'تنظم هذه الشروط استخدام مساحة العمليات الخاصة عبر kumeelalnahab.com من قبل الحسابات المصرح لها.'
            : 'These terms govern use of the private operations workspace at kumeelalnahab.com by authorized accounts.'}
        </p>
      </div>

      <div className="legal-page-grid">
        <article className="legal-card legal-card-wide">
          <h2>{lang === 'ar' ? 'نطاق الاستخدام' : 'Usage scope'}</h2>
          {statement.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </article>

        <article className="legal-card">
          <h2>{lang === 'ar' ? 'قبول الشروط' : 'Acceptance'}</h2>
          <p>
            {lang === 'ar'
              ? 'باستخدام حساب مصرح به، فإنك توافق على الالتزام بهذه الشروط وسياسة الخصوصية والصلاحيات الممنوحة لحسابك.'
              : 'By using an authorized account, you agree to these terms, the privacy policy, and the permissions assigned to your account.'}
          </p>
        </article>

        <article className="legal-card">
          <h2>{lang === 'ar' ? 'الخدمة' : 'The service'}</h2>
          <ul className="legal-list">
            <li>
              {lang === 'ar'
                ? 'يدعم النظام تنظيم طلبات الخدمة والتواصل المصرح به مع العملاء والفرق الداخلية.'
                : 'The system supports service-order management and authorized communication with customers and internal teams.'}
            </li>
            <li>
              {lang === 'ar'
                ? 'قد نرسل رسائل تشغيلية (تأكيد موعد، تذكير، متابعة) عبر واتساب أو قنوات أخرى عند موافقتك أو طلبك.'
                : 'We may send operational messages (appointment confirmation, reminders, follow-up) via WhatsApp or other channels when you request or consent.'}
            </li>
          </ul>
        </article>

        <article className="legal-card">
          <h2>{lang === 'ar' ? 'مسؤوليات المستخدم' : 'User responsibilities'}</h2>
          <ul className="legal-list">
            <li>{lang === 'ar' ? 'تقديم بيانات تواصل صحيحة.' : 'Provide accurate contact details.'}</li>
            <li>{lang === 'ar' ? 'عدم إساءة استخدام المنصة أو محاولة الوصول غير المصرح به.' : 'Do not misuse the platform or attempt unauthorized access.'}</li>
          </ul>
        </article>

        <article className="legal-card legal-card-wide">
          <h2>{lang === 'ar' ? 'روابط ذات صلة' : 'Related links'}</h2>
          <div className="legal-link-grid">
            <Link className="legal-link-card" to="/privacy">
              <strong>{lang === 'ar' ? 'سياسة الخصوصية' : 'Privacy Policy'}</strong>
              <span>{legalIdentity.websiteHost}/privacy</span>
            </Link>
            <Link className="legal-link-card" to="/data-deletion">
              <strong>{lang === 'ar' ? 'حذف البيانات' : 'Data deletion'}</strong>
              <span>{legalIdentity.websiteHost}/data-deletion</span>
            </Link>
            <a className="legal-link-card" href={`mailto:${legalIdentity.emails[0]}`}>
              <strong>{lang === 'ar' ? 'التواصل' : 'Contact'}</strong>
              <span>{legalIdentity.emails[0]}</span>
            </a>
          </div>
        </article>
      </div>
    </section>
  );
}
