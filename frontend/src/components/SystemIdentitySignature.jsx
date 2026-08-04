import React from 'react';
import { FiCode } from 'react-icons/fi';

const identityCopy = {
  ar: {
    ownerLabel: 'مالك النظام والكود',
    name: 'كميل',
    latinName: 'Kumeel',
    title: 'نصفُ الكمال يترك للنصف الآخر مساحةً كي ينمو.',
    philosophy:
      'في فلسفة هذه الهوية، كميل هو نصف الكمال: وضوحٌ يكفي للبدء، وتواضعٌ يترك ما تبقى للتعلّم والتحسين والأثر الذي يصنعه العمل الحقيقي.',
    scope: 'ملكية المنتج البرمجي مستقلة عن ملكية بيانات التشغيل الخاصة بالجهات المستخدمة.',
  },
  en: {
    ownerLabel: 'System & code owner',
    name: 'Kumeel',
    latinName: 'كميل',
    title: 'Half of perfection leaves the other half room to grow.',
    philosophy:
      'In this identity, Kumeel stands for half of perfection: enough clarity to begin, and enough humility to leave the rest to learning, refinement, and the trace created by real work.',
    scope: 'Software-product ownership is distinct from ownership of operational data held by its users.',
  },
};

export default function SystemIdentitySignature({ lang = 'ar' }) {
  const copy = identityCopy[lang] || identityCopy.ar;
  const titleId = `system-identity-title-${lang}`;

  return (
    <section className="philosophy-identity" aria-labelledby={titleId}>
      <div className="philosophy-identity-owner">
        <FiCode aria-hidden="true" />
        <span>{copy.ownerLabel}</span>
        <h2 id={titleId}>
          {copy.name}
          <small>{copy.latinName}</small>
        </h2>
        <p>{copy.scope}</p>
      </div>
      <blockquote>
        <strong>{copy.title}</strong>
        <p>{copy.philosophy}</p>
      </blockquote>
    </section>
  );
}
