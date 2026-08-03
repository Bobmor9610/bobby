import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiActivity, FiCheckCircle, FiCompass, FiLayers, FiMessageCircle } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { buildWhatsAppUrl, homeService } from '../services/api';
import { createDefaultHomeSettings, localizeHomeSettings, normalizeHomeSettings } from '../utils/homepageSettings';

const inspirationImages = [
  '/kumeel-live-learn-grow.jpeg',
  '/kumeel-dream-plan-do.jpeg',
  '/kumeel-night-progress.jpeg',
];

const customerPromiseMessages = [
  {
    title: 'نسمعك أولًا',
    body: 'نبدأ دائمًا بفهم احتياجك بشكل دقيق قبل أي تنفيذ، لأن الحل الصحيح يبدأ من الاستماع الجيد.',
  },
  {
    title: 'نوضح لك الخطوة القادمة',
    body: 'لن تظل في حالة انتظار غير واضحة، سنخبرك دائمًا ما الذي سيحدث ومتى.',
  },
  {
    title: 'نحترم وقتك',
    body: 'نلتزم بالمواعيد قدر الإمكان، ونبلغك مسبقًا في حال وجود أي تغيير.',
  },
  {
    title: 'نتابع حتى النهاية',
    body: 'لا نغلق الطلب إلا بعد التأكد من اكتماله بشكل صحيح ورضاك عن الخدمة.',
  },
  {
    title: 'نكون واضحين دائمًا',
    body: 'لا مفاجآت، لا معلومات ناقصة. كل التفاصيل المهمة ستكون واضحة لك.',
  },
  {
    title: 'نحسن باستمرار',
    body: 'كل تجربة نأخذ منها درسًا لنقدم خدمة أفضل في المرة القادمة.',
  },
];

const customerPromiseMessagesEn = [
  {
    title: 'We listen first',
    body: 'We begin by understanding your need clearly before any action, because the right solution starts with good listening.',
  },
  {
    title: 'We clarify the next step',
    body: 'You will not be left waiting without clarity. We tell you what will happen next and when.',
  },
  {
    title: 'We respect your time',
    body: 'We commit to appointments as much as possible and notify you early if anything changes.',
  },
  {
    title: 'We follow through',
    body: 'We do not close a request until we confirm it is completed correctly and you are satisfied.',
  },
  {
    title: 'We stay clear',
    body: 'No surprises and no missing information. Important details stay visible to you.',
  },
  {
    title: 'We keep improving',
    body: 'Every experience teaches us something so we can serve you better next time.',
  },
];

const careFlowSteps = [
  {
    step: '01',
    title: 'استقبال واضح',
    body: 'نسجل تفاصيل الطلب والقناة المناسبة للتواصل حتى تكون البداية منظمة من أول دقيقة.',
  },
  {
    step: '02',
    title: 'توجيه ومتابعة',
    body: 'نحدد المسؤول والخطوة القادمة، ثم نتابع الحالة دون ترك العميل في انتظار غير واضح.',
  },
  {
    step: '03',
    title: 'إغلاق موثق',
    body: 'نراجع النتيجة النهائية ونوثق الملاحظات المهمة حتى تتحسن التجربة في الطلبات القادمة.',
  },
];

const careFlowStepsEn = [
  {
    step: '01',
    title: 'Clear intake',
    body: 'We capture the request details and preferred contact channel so the work starts organized.',
  },
  {
    step: '02',
    title: 'Routing and follow-up',
    body: 'We assign ownership, define the next step, and keep the customer out of unclear waiting.',
  },
  {
    step: '03',
    title: 'Documented closure',
    body: 'We review the final result and keep useful notes so the next experience becomes better.',
  },
];

const copy = {
  ar: {
    adminCta: 'إدارة الصفحة الرئيسية',
    heroVisualTitle: 'منهجية العمل',
    featuredWork: 'إلهام الواجهة',
    contactPhone: 'رقم الجوال',
    contactWhatsapp: 'واتساب',
    contactCoverage: 'نطاق الخدمة',
    contactHours: 'ساعات العمل',
    footerNote: 'خدمة عملاء احترافية تبدأ بالاستماع وتنتهي بخطوة واضحة قابلة للتنفيذ.',
    promise: 'Live Learn Grow',
    plan: 'Dream Plan Do',
    progress: 'Progress over perfection',
    messagesTitle: 'ما نعدك به في كل طلب',
    messagesIntro: 'هذه ليست شعارات، بل التزام نطبقه فعليًا في كل عملية خدمة من أول تواصل حتى إغلاق الطلب.',
    messages: customerPromiseMessages,
    trustSignals: ['استجابة أوضح', 'متابعة موثقة', 'تحكم موحد', 'تحسين مستمر'],
    flowTitle: 'كيف نخدمك',
    flowIntro: 'نحوّل الطلب من محادثة عابرة إلى مسار واضح يعرف فيه العميل والفريق ماذا يحدث الآن وماذا بعد.',
    flowSteps: careFlowSteps,
    visualKicker: 'Customer care operating system',
    visualTitle: 'وضوح يتحرك مع كل خطوة',
    visualSteps: ['استقبال منظم', 'متابعة واضحة', 'إغلاق موثق'],
    visualSignal: 'متابعة مستمرة',
    methodDescriptions: {
      'Live Learn Grow':
        'نؤمن أن كل عملية خدمة هي فرصة للتعلم والتطوير، ونحرص على تحسين تجربتنا بشكل مستمر لخدمة عملائنا بشكل أفضل.',
      'Live • Learn • Grow':
        'نؤمن أن كل عملية خدمة هي فرصة للتعلم والتطوير، ونحرص على تحسين تجربتنا بشكل مستمر لخدمة عملائنا بشكل أفضل.',
      'Dream Plan Do':
        'لا نكتفي بتنفيذ الطلب، بل نبدأ بفهم الهدف، ثم التخطيط الدقيق، ثم التنفيذ باحترافية عالية.',
      'Dream • Plan • Do':
        'لا نكتفي بتنفيذ الطلب، بل نبدأ بفهم الهدف، ثم التخطيط الدقيق، ثم التنفيذ باحترافية عالية.',
      'Progress over perfection':
        'نركز على الإنجاز المستمر والتطوير التدريجي بدل انتظار الكمال، لضمان سرعة الخدمة مع جودة عالية.',
      'وضوح في المتابعة':
        'نحرص على تحديث حالة الطلب بشكل مستمر، وإبقاء العميل على اطلاع بكل خطوة من البداية حتى الإغلاق.',
      'تحكم موحد':
        'نستخدم نظامًا مركزيًا لإدارة الطلبات والفرق الفنية، لضمان توزيع المهام بكفاءة وتقليل الأخطاء والتأخير.',
    },
  },
  en: {
    adminCta: 'Edit homepage',
    heroVisualTitle: 'Operating rhythm',
    featuredWork: 'Interface inspiration',
    contactPhone: 'Phone',
    contactWhatsapp: 'WhatsApp',
    contactCoverage: 'Coverage',
    contactHours: 'Working hours',
    footerNote: 'Professional customer care starts with listening and ends with a clear next step.',
    promise: 'Live Learn Grow',
    plan: 'Dream Plan Do',
    progress: 'Progress over perfection',
    messagesTitle: 'What we promise in every request',
    messagesIntro: 'These are not slogans. They are commitments we apply in every service process from first contact to closure.',
    messages: customerPromiseMessagesEn,
    trustSignals: ['Clearer response', 'Documented follow-up', 'Unified control', 'Continuous improvement'],
    flowTitle: 'How we serve you',
    flowIntro: 'We turn each request from a loose conversation into a clear path where the customer and team know what is happening now and what comes next.',
    flowSteps: careFlowStepsEn,
    visualKicker: 'Customer care operating system',
    visualTitle: 'Clarity that moves with every step',
    visualSteps: ['Organized intake', 'Clear follow-up', 'Documented closure'],
    visualSignal: 'Continuous follow-up',
    methodDescriptions: {
      'Live Learn Grow':
        'We believe every service interaction is a chance to learn and improve, so we continuously refine the customer experience.',
      'Live • Learn • Grow':
        'We believe every service interaction is a chance to learn and improve, so we continuously refine the customer experience.',
      'Dream Plan Do':
        'We do not only execute requests. We start by understanding the goal, planning carefully, then delivering with professionalism.',
      'Dream • Plan • Do':
        'We do not only execute requests. We start by understanding the goal, planning carefully, then delivering with professionalism.',
      'Progress over perfection':
        'We focus on steady achievement and gradual improvement instead of waiting for perfection, keeping service fast and high quality.',
      'Clear follow-up':
        'We keep the request status updated and make sure the customer knows each step from start to closure.',
      'Unified control':
        'We use one central system to manage requests and technical teams, reducing errors, delays, and duplicated effort.',
    },
  },
};

const isExternalUrl = (url = '') => /^(https?:|tel:|mailto:)/i.test(url);
const isHashUrl = (url = '') => String(url || '').startsWith('#');

function ActionButton({ className, label, url }) {
  if (isHashUrl(url) || isExternalUrl(url)) {
    return (
      <a
        className={className}
        href={url}
        rel={isExternalUrl(url) && !String(url).startsWith('tel:') ? 'noreferrer' : undefined}
        target={String(url).startsWith('http') ? '_blank' : undefined}
      >
        {label}
      </a>
    );
  }

  return (
    <Link className={className} to={url || '/'}>
      {label}
    </Link>
  );
}

export default function Home() {
  const { lang } = useLang();
  const { user, isAdmin } = useAuth();
  const ui = copy[lang] || copy.ar;
  const [homeSettings, setHomeSettings] = useState(() => createDefaultHomeSettings());
  const displaySettings = useMemo(() => localizeHomeSettings(homeSettings, lang), [homeSettings, lang]);

  useEffect(() => {
    let mounted = true;

    const load = async () => {
      try {
        const response = await homeService.get();
        if (mounted) {
          setHomeSettings(normalizeHomeSettings(response.data?.homeSettings));
        }
      } catch {
        if (mounted) {
          setHomeSettings(createDefaultHomeSettings());
        }
      }
    };

    load();
    window.addEventListener('home-settings-updated', load);

    return () => {
      mounted = false;
      window.removeEventListener('home-settings-updated', load);
    };
  }, []);

  const whatsappUrl = useMemo(
    () => buildWhatsAppUrl(displaySettings.whatsappNumber || displaySettings.phone),
    [displaySettings.phone, displaySettings.whatsappNumber]
  );
  const galleryImages = useMemo(
    () =>
      displaySettings.galleryImages.filter((item) => item.imageUrl).length
        ? displaySettings.galleryImages.filter((item) => item.imageUrl)
        : inspirationImages.map((imageUrl) => ({ imageUrl, title: '', caption: '' })),
    [displaySettings.galleryImages]
  );

  const contactCards = [
    { label: ui.contactPhone, value: displaySettings.phone, url: `tel:${displaySettings.phone}` },
    { label: ui.contactWhatsapp, value: displaySettings.whatsappNumber || displaySettings.phone, url: whatsappUrl },
    { label: ui.contactCoverage, value: displaySettings.coverageText, url: null },
    { label: ui.contactHours, value: displaySettings.hoursText, url: null },
  ];

  return (
    <section className="home-page marketing-home kumeel-home" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <div className="kumeel-hero">
        <div className="public-hero-mesh" aria-hidden="true">
          <span className="public-hero-grid" />
        </div>
        <div className="kumeel-hero-overlay" />
        <div className="home-hero-copy">
          {isAdmin ? (
            <div className="home-admin-bar">
              <span>{user?.email}</span>
              <a className="btn-light" href="/admin/homepage">
                {ui.adminCta}
              </a>
            </div>
          ) : null}

          <p className="eyebrow">{ui.promise}</p>
          <h1>{displaySettings.heroTitle}</h1>
          <p className="hero-text">{displaySettings.heroSubtitle}</p>

          <div className="home-trust-strip" aria-label={ui.flowTitle}>
            {ui.trustSignals.map((item) => (
              <span key={item}>{item}</span>
            ))}
          </div>

          <div className="home-highlight-row">
            {[ui.promise, ui.plan, ui.progress].map((item) => (
              <span className="home-highlight-pill" key={item}>
                {item}
              </span>
            ))}
          </div>

          <div className="hero-actions">
            <ActionButton className="btn-primary" label={displaySettings.primaryButtonText} url={displaySettings.primaryButtonUrl} />
            <ActionButton
              className="btn-light"
              label={displaySettings.secondaryButtonText}
              url={displaySettings.secondaryButtonUrl || whatsappUrl}
            />
          </div>

          <div className="hero-note">{displaySettings.heroNote}</div>
        </div>

        <div className="public-hero-showcase" aria-hidden="true">
          <div className="public-showcase-head">
            <div>
              <span>{ui.visualKicker}</span>
              <strong>{ui.visualTitle}</strong>
            </div>
            <FiCompass />
          </div>
          <div className="public-showcase-flow">
            {ui.visualSteps.map((item, index) => (
              <article key={item}>
                <span>0{index + 1}</span>
                <div>
                  <strong>{item}</strong>
                  <small>{ui.visualSignal}</small>
                </div>
                {index === 0 ? <FiMessageCircle /> : index === 1 ? <FiActivity /> : <FiCheckCircle />}
              </article>
            ))}
          </div>
          <div className="public-showcase-footer">
            <FiLayers />
            <span>{ui.footerNote}</span>
          </div>
        </div>
      </div>

      <div className="kumeel-principles">
        {displaySettings.stats.map((item) => (
          <article className="stat-card" key={`${item.value}-${item.label}`}>
            <strong>{item.value}</strong>
            <span>{item.label}</span>
          </article>
        ))}
      </div>

      <div className="panel home-about-panel kumeel-about-panel">
        <div className="section-heading">
          <p className="eyebrow">{displaySettings.aboutTitle}</p>
          <h2>{displaySettings.aboutTitle}</h2>
        </div>
        <p className="home-section-body">{displaySettings.aboutText}</p>
      </div>

      <section className="care-flow-section">
        <div className="care-flow-copy">
          <p className="eyebrow">{ui.flowTitle}</p>
          <h2>{ui.flowTitle}</h2>
          <p>{ui.flowIntro}</p>
        </div>
        <div className="care-flow-grid">
          {ui.flowSteps.map((item) => (
            <article className="care-flow-card" key={item.step}>
              <span>{item.step}</span>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </article>
          ))}
        </div>
      </section>

      <div className="feature-section">
        <div className="section-heading">
          <p className="eyebrow">{displaySettings.servicesTitle}</p>
          <h2>{displaySettings.servicesTitle}</h2>
        </div>
        <div className="home-service-grid">
          {displaySettings.services.map((item) => (
            <article className="home-service-card" key={item}>
              <strong>{item}</strong>
            </article>
          ))}
        </div>
      </div>

      <div className="feature-section">
        <div className="section-heading">
          <p className="eyebrow">{displaySettings.featuresTitle}</p>
          <h2>{displaySettings.featuresTitle}</h2>
        </div>
        <div className="home-why-grid">
          {displaySettings.features.map((item) => (
            <article className="workflow-card home-why-card" key={item}>
              <h3>{item}</h3>
              <p>{ui.methodDescriptions[item] || ui.footerNote}</p>
            </article>
          ))}
        </div>
      </div>

      <div className="feature-section">
        <div className="section-heading">
          <p className="eyebrow">{ui.featuredWork}</p>
          <h2>{displaySettings.galleryTitle}</h2>
        </div>
        <div className="home-gallery-grid">
          {galleryImages.map((item, index) => (
            <article className="home-gallery-card" key={`${item.imageUrl}-${index}`}>
              <img alt={item.title || displaySettings.galleryTitle} src={item.imageUrl} />
              {item.title || item.caption ? (
                <div className="home-gallery-copy">
                  {item.title ? <strong>{item.title}</strong> : null}
                  {item.caption ? <p>{item.caption}</p> : null}
                </div>
              ) : null}
            </article>
          ))}
        </div>
      </div>

      <section className="messages-section">
        <div className="messages-container">
          <p className="section-label">{displaySettings.testimonialsTitle}</p>
          <h2>{ui.messagesTitle}</h2>
          <p className="section-intro">{ui.messagesIntro}</p>

          <div className="messages-grid">
            {ui.messages.map((item) => (
              <article className="message-card" key={item.title}>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <div className="home-contact-section" id="contact">
        <div className="panel home-contact-panel">
          <div className="section-heading">
            <p className="eyebrow">{displaySettings.contactTitle}</p>
            <h2>{displaySettings.contactTitle}</h2>
          </div>

          <div className="home-contact-grid">
            {contactCards.map((item) => (
              <article className="home-contact-card" key={item.label}>
                <span>{item.label}</span>
                {item.url ? (
                  <a href={item.url} rel={String(item.url).startsWith('http') ? 'noreferrer' : undefined} target={String(item.url).startsWith('http') ? '_blank' : undefined}>
                    {item.value}
                  </a>
                ) : (
                  <strong>{item.value}</strong>
                )}
              </article>
            ))}
          </div>

          <div className="hero-actions">
            <ActionButton className="btn-primary" label={displaySettings.primaryButtonText} url={`tel:${displaySettings.phone}`} />
            <ActionButton className="btn-light" label={displaySettings.secondaryButtonText} url={whatsappUrl} />
          </div>
        </div>
      </div>
    </section>
  );
}
