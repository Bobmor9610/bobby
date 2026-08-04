import React from 'react';
import { useLang } from '../context/LangContext';
import { legalIdentity } from '../utils/legalInfo';

const aboutContent = {
  ar: {
    kicker: 'من نحن',
    title: 'عن مساحة العمليات',
    intro:
      'نظام خاص لتنظيم الطلبات وربط المتابعة بالتنفيذ، بحيث تتحول كل حالة إلى خطوة واضحة ومسؤولية معروفة وأثر قابل للمراجعة.',
    origin:
      'نشأ النظام من احتياج عملي لإدارة الطلبات والتنسيق بين الفرق. ولا تمثل هذه الصفحة عرضًا عامًا للخدمات أو حسمًا لحقوق الملكية بين الأطراف.',
    whatTitle: 'ما الذي يدعمه النظام',
    whatIntro: 'يدعم النظام دورة العمل التشغيلية من خلال:',
    services: [
      'إدارة الطلبات وتنظيمها',
      'تحسين تجربة العميل (Customer Experience)',
      'تصميم أنظمة متابعة واضحة للطلبات',
      'تطوير آليات التواصل بين العميل والفِرق التشغيلية',
      'بناء نماذج عمل قابلة للتوسع',
    ],
    serviceClose:
      'الغاية هي جعل العمل واضحًا وقابلًا للمتابعة والتطوير، ضمن صلاحيات كل مستخدم.',
    howTitle: 'كيف نعمل',
    howIntro: 'نعتمد على منهجية واضحة ترتكز على:',
    workflow: [
      {
        title: 'فهم العميل',
        body: 'نبدأ بالاستماع وتحليل احتياج العميل الحقيقي.',
      },
      {
        title: 'تنظيم العملية',
        body: 'نحول الطلب إلى خطوات واضحة قابلة للإدارة.',
      },
      {
        title: 'تنفيذ ومتابعة',
        body: 'نتابع كل مرحلة بدقة حتى إغلاق الطلب.',
      },
      {
        title: 'تحسين مستمر',
        body: 'نطوّر الأداء بناءً على البيانات والتجربة.',
      },
    ],
    visionTitle: 'رؤيتنا',
    vision:
      'بناء عمليات أكثر وضوحًا وقابلية للمراجعة، مع نمو مدروس لا يسبق القدرة التشغيلية.',
    missionTitle: 'مهمتنا',
    mission:
      'مساعدة المستخدمين المصرح لهم على متابعة الطلبات من خلال الوضوح والتنظيم والتوثيق الدقيق.',
    valuesTitle: 'قيمنا',
    values: [
      'الوضوح في كل خطوة',
      'التركيز على تجربة العميل',
      'التنفيذ العملي',
      'التحسين المستمر',
      'بناء أنظمة قابلة للنمو',
    ],
    finalTitle: 'كلمة أخيرة',
    final:
      'نؤمن أن خدمة العملاء ليست مجرد تواصل، بل نظام يربط بين الفهم والتنظيم والتنفيذ.',
    accessLabel: 'نطاق الوصول',
  },
  en: {
    kicker: 'About Us',
    title: 'About the operations workspace',
    intro:
      'A private system for organizing orders and connecting follow-up to execution, turning each case into a clear step, known responsibility, and reviewable trace.',
    origin:
      'The system grew from a practical need to manage requests and coordinate teams. This page is not a public service offer or a determination of ownership rights between parties.',
    whatTitle: 'What the system supports',
    whatIntro: 'The system supports the operational workflow through:',
    services: [
      'Request management and organization',
      'Customer Experience improvement',
      'Clear request tracking systems',
      'Communication workflows between customers and operations teams',
      'Scalable operating models',
    ],
    serviceClose:
      'The aim is to make work clear, trackable, and improvable within each user’s permissions.',
    howTitle: 'How We Work',
    howIntro: 'We rely on a clear methodology built around:',
    workflow: [
      {
        title: 'Understanding the customer',
        body: 'We begin by listening and analyzing the customer’s real need.',
      },
      {
        title: 'Organizing the process',
        body: 'We turn the request into clear, manageable steps.',
      },
      {
        title: 'Execution and follow-up',
        body: 'We follow every stage carefully until the request is closed.',
      },
      {
        title: 'Continuous improvement',
        body: 'We improve performance based on data and real experience.',
      },
    ],
    visionTitle: 'Our Vision',
    vision:
      'Build clearer, reviewable operations with measured growth that never outruns operational capacity.',
    missionTitle: 'Our Mission',
    mission:
      'Help authorized users follow orders through clarity, organization, and precise documentation.',
    valuesTitle: 'Our Values',
    values: [
      'Clarity in every step',
      'Focus on customer experience',
      'Practical execution',
      'Continuous improvement',
      'Building systems that grow',
    ],
    finalTitle: 'A Final Word',
    final:
      'We believe customer service is not just communication. It is a system connecting understanding, organization, and execution.',
    accessLabel: 'Access domain',
  },
};

export default function AboutUs() {
  const { lang } = useLang();
  const content = aboutContent[lang] || aboutContent.ar;

  return (
    <section className="about-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="about-hero">
        <p className="about-kicker">{content.kicker}</p>
        <h1>{content.title}</h1>
        <p>{content.intro}</p>
        <p>{content.origin}</p>
        <div className="about-owner-pill">
          <span>{content.accessLabel}</span>
          <strong>{legalIdentity.websiteHost}</strong>
        </div>
      </div>

      <section className="about-section about-section-wide">
        <div className="section-heading">
          <p className="eyebrow">{content.whatTitle}</p>
          <h2>{content.whatTitle}</h2>
        </div>
        <p className="about-section-intro">{content.whatIntro}</p>
        <div className="about-service-grid">
          {content.services.map((item) => (
            <article className="about-service-card" key={item}>
              <strong>{item}</strong>
            </article>
          ))}
        </div>
        <p className="about-section-intro">{content.serviceClose}</p>
      </section>

      <section className="about-section about-section-wide">
        <div className="section-heading">
          <p className="eyebrow">{content.howTitle}</p>
          <h2>{content.howTitle}</h2>
        </div>
        <p className="about-section-intro">{content.howIntro}</p>
        <div className="about-workflow-grid">
          {content.workflow.map((item, index) => (
            <article className="about-workflow-card" key={item.title}>
              <span>{String(index + 1).padStart(2, '0')}</span>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </article>
          ))}
        </div>
      </section>

      <div className="about-split-grid">
        <section className="about-section">
          <div className="section-heading">
            <p className="eyebrow">{content.visionTitle}</p>
            <h2>{content.visionTitle}</h2>
          </div>
          <p>{content.vision}</p>
        </section>

        <section className="about-section">
          <div className="section-heading">
            <p className="eyebrow">{content.missionTitle}</p>
            <h2>{content.missionTitle}</h2>
          </div>
          <p>{content.mission}</p>
        </section>
      </div>

      <section className="about-section about-section-wide">
        <div className="section-heading">
          <p className="eyebrow">{content.valuesTitle}</p>
          <h2>{content.valuesTitle}</h2>
        </div>
        <div className="about-values">
          {content.values.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      </section>

      <section className="about-final">
        <p className="about-kicker">{content.finalTitle}</p>
        <h2>{content.final}</h2>
      </section>
    </section>
  );
}
