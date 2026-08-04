import React from 'react';
import { useLang } from '../context/LangContext';
import { legalBrandStatement, legalIdentity } from '../utils/legalInfo';

export default function PrivacyPolicy() {
  const { lang } = useLang();
  const statement = legalBrandStatement[lang] || legalBrandStatement.ar;

  return (
    <section className="legal-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="legal-page-hero">
        <span className="legal-page-kicker">{lang === 'ar' ? 'سياسة الخصوصية' : 'Privacy Policy'}</span>
        <h1>{lang === 'ar' ? 'سياسة الخصوصية' : 'Privacy Policy'}</h1>
        <p>
          {lang === 'ar'
            ? 'توضح هذه الصفحة نطاق استخدام البيانات داخل مساحة العمليات عبر kumeelalnahab.com وحدود هذا التعريف.'
            : 'This page explains how information is used within the operations workspace at kumeelalnahab.com and the limits of this notice.'}
        </p>
      </div>

      <div className="legal-page-grid">
        <article className="legal-card legal-card-wide">
          <h2>{lang === 'ar' ? 'نطاق السياسة' : 'Scope of this policy'}</h2>
          {statement.map((line) => (
            <p key={line}>{line}</p>
          ))}
          <p>{lang === 'ar'
            ? 'تُعالج بيانات العملاء والطلبات فقط ضمن الصلاحيات والعلاقة التشغيلية المعتمدة، ولا يجوز استخدامها لإثبات ملكية البرنامج أو البيانات.'
            : 'Customer and order data is processed only within authorized operational access and relationships, and must not be used to establish ownership of the software or data.'}</p>
        </article>

        <article className="legal-card">
          <h2>{lang === 'ar' ? 'ما الذي نجمعه' : 'What we collect'}</h2>
          <ul className="legal-list">
            <li>{lang === 'ar' ? 'بيانات التواصل مثل الاسم ورقم الجوال والبريد الإلكتروني.' : 'Contact details such as name, phone number, and email address.'}</li>
            <li>{lang === 'ar' ? 'بيانات الطلب والعنوان والملاحظات المتعلقة بخدمة التركيب أو الصيانة.' : 'Order, address, and service notes related to installation or maintenance.'}</li>
            <li>{lang === 'ar' ? 'البيانات التشغيلية اللازمة لمتابعة الطلبات وخدمة العملاء.' : 'Operational information needed to manage orders and customer support.'}</li>
          </ul>
        </article>

        <article className="legal-card">
          <h2>{lang === 'ar' ? 'كيف نستخدم البيانات' : 'How we use data'}</h2>
          <ul className="legal-list">
            <li>{lang === 'ar' ? 'لتأكيد الحجوزات ومتابعة تنفيذ الطلبات وخدمة ما بعد البيع.' : 'To confirm bookings, process service orders, and provide after-sales support.'}</li>
            <li>{lang === 'ar' ? 'للتواصل مع العميل بشأن المواعيد والتحديثات والوثائق ذات الصلة.' : 'To contact customers about appointments, updates, and related documentation.'}</li>
            <li>{lang === 'ar' ? 'للامتثال للمتطلبات التجارية والتنظيمية المعمول بها.' : 'To comply with applicable business and regulatory requirements.'}</li>
          </ul>
        </article>

        <article className="legal-card legal-card-wide">
          <h2>{lang === 'ar' ? 'نطاق الوصول وحدود الملكية' : 'Access domain and ownership boundary'}</h2>
          <div className="legal-link-grid">
            <a className="legal-link-card" href={legalIdentity.websiteUrl} target="_blank" rel="noreferrer">
              <strong>{lang === 'ar' ? 'نطاق الوصول' : 'Access domain'}</strong>
              <span>{legalIdentity.websiteHost}</span>
            </a>
            <div className="legal-link-card">
              <strong>{lang === 'ar' ? 'مرجعية الحقوق' : 'Rights reference'}</strong>
              <span>{lang === 'ar' ? 'العقود والأنظمة المعمول بها' : 'Applicable contracts and law'}</span>
            </div>
          </div>
        </article>
      </div>
    </section>
  );
}
