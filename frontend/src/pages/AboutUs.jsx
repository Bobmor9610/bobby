import React from 'react';
import { useLang } from '../context/LangContext';
import { legalIdentity } from '../utils/legalInfo';

const aboutContent = {
  ar: {
    kicker: 'من نحن',
    title: 'كميل ال نهاب | Kumeel Al Nahab',
    intro:
      'نحن جهة متخصصة في تقديم حلول وخدمات خدمة العملاء، نعمل على بناء تجارب احترافية تبدأ من أول تواصل مع العميل وتنتهي بنتيجة واضحة قابلة للتنفيذ.',
    origin:
      'بدأنا من واقع عملي في إدارة الطلبات والتنسيق بين الفرق، وتوسّعنا لنقدم خدمات أشمل في تنظيم وتحسين تجربة العميل عبر مختلف القطاعات.',
    whatTitle: 'ما الذي نقدمه',
    whatIntro: 'نقدم حلولًا متكاملة في خدمة العملاء تشمل:',
    services: [
      'إدارة الطلبات وتنظيمها',
      'تحسين تجربة العميل (Customer Experience)',
      'تصميم أنظمة متابعة واضحة للطلبات',
      'تطوير آليات التواصل بين العميل والفِرق التشغيلية',
      'بناء نماذج عمل قابلة للتوسع',
    ],
    serviceClose:
      'نحن لا نقدم خدمة تقليدية، بل نبني نظامًا يجعل الخدمة واضحة، قابلة للمتابعة، وقابلة للتطوير.',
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
      'أن نكون جهة رائدة في تطوير وتنظيم خدمات العملاء من خلال بناء أنظمة واضحة وقابلة للتوسع على مستوى إقليمي وعالمي.',
    missionTitle: 'مهمتنا',
    mission:
      'مساعدة الشركات والأفراد على تقديم خدمة عملاء احترافية من خلال الوضوح، التنظيم، والمتابعة الدقيقة.',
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
      'في كميل ال نهاب، نؤمن أن خدمة العملاء ليست مجرد تواصل، بل نظام متكامل يربط بين الفهم، التنظيم، والتنفيذ.',
    ownerLabel: 'المالك والمشغل',
  },
  en: {
    kicker: 'About Us',
    title: 'Kumeel Al Nahab',
    intro:
      'We specialize in customer service solutions, building professional experiences that start with the first customer contact and end with a clear, actionable outcome.',
    origin:
      'We started from hands-on work in request management and team coordination, then expanded into broader services for organizing and improving customer experience across sectors.',
    whatTitle: 'What We Offer',
    whatIntro: 'We provide integrated customer service solutions, including:',
    services: [
      'Request management and organization',
      'Customer Experience improvement',
      'Clear request tracking systems',
      'Communication workflows between customers and operations teams',
      'Scalable operating models',
    ],
    serviceClose:
      'We do not provide a traditional service. We build a system that makes service clear, trackable, and scalable.',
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
      'To become a leading organization in developing and structuring customer service through clear, scalable systems at regional and global levels.',
    missionTitle: 'Our Mission',
    mission:
      'To help companies and individuals deliver professional customer service through clarity, organization, and precise follow-up.',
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
      'At Kumeel Al Nahab, we believe customer service is not just communication. It is an integrated system connecting understanding, organization, and execution.',
    ownerLabel: 'Owner and operator',
  },
};

export default function AboutUs() {
  const { lang } = useLang();
  const content = aboutContent[lang] || aboutContent.ar;
  const ownerName = lang === 'ar' ? legalIdentity.ownerNameAr : legalIdentity.ownerNameEn;

  return (
    <section className="about-page" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="about-hero">
        <p className="about-kicker">{content.kicker}</p>
        <h1>{content.title}</h1>
        <p>{content.intro}</p>
        <p>{content.origin}</p>
        <div className="about-owner-pill">
          <span>{content.ownerLabel}</span>
          <strong>{ownerName}</strong>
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
