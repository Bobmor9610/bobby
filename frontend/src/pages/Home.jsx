import React, { useEffect, useMemo, useState } from 'react';
import { FiArrowLeft, FiArrowRight, FiCheckCircle, FiLayers, FiTarget } from 'react-icons/fi';
import { Link } from 'react-router-dom';
import SystemIdentitySignature from '../components/SystemIdentitySignature';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import { homeService } from '../services/api';
import { createDefaultHomeSettings, localizeHomeSettings, normalizeHomeSettings } from '../utils/homepageSettings';

const philosophyCopy = {
  ar: {
    adminCta: 'تحرير محتوى الهوية',
    systemLabel: 'نظام إدارة العمليات والطلبات',
    methodAnchor: 'المنهج',
    methodTitle: 'من الطلب إلى أثرٍ يمكن الرجوع إليه',
    methodIntro: 'ثلاث حركات تحفظ للعمل معناه: فهم ما حدث، تحديد من يتحمل الخطوة، ثم توثيق ما انتهى إليه.',
    methodSteps: [
      { number: '01', title: 'نرى بوضوح', body: 'نجمع الطلب وسياقه وموعده في صورة واحدة لا تحتاج إلى التخمين.' },
      { number: '02', title: 'نتحمل المسؤولية', body: 'لكل خطوة صاحب معروف، ووقت معلوم، وحالة يفهمها الفريق.' },
      { number: '03', title: 'نحفظ الأثر', body: 'لا ينتهي العمل عند التنفيذ؛ يبقى القرار والنتيجة قابلين للمراجعة.' },
    ],
    systemTitle: 'ما يحفظه النظام',
    systemIntro: 'ليس الهدف جمع المزيد من الشاشات، بل تقليل المسافة بين السؤال والقرار.',
    principlesTitle: 'مبادئ لا شعارات',
    principlesIntro: 'الهوية لا تكتفي باسم صاحبها؛ تكشفه أيضًا طريقة ترتيبها للعمل.',
    galleryLabel: 'من رحلة العمل',
    reflectionTitle: 'ما يبقى بعد كل مهمة',
    closingLead: 'لسنا نبحث عن المزيد من العمل.',
    closingTitle: 'نبحث عن عملٍ أوضح، ومسؤوليةٍ أهدأ، وأثرٍ يبقى.',
    closingText: 'هذه الصفحة مدخل إلى مساحة تشغيل خاصة لإدارة الطلبات ومتابعة تنفيذها.',
    enterWorkspace: 'دخول النظام',
    privacy: 'الخصوصية',
    terms: 'شروط الاستخدام',
    internalStatement: 'مساحة تشغيل خاصة · ليست عرضًا عامًا للخدمات',
    orbitCenter: 'الأثر',
    orbitLabels: ['وضوح', 'مسؤولية', 'تحسّن'],
  },
  en: {
    adminCta: 'Edit identity content',
    systemLabel: 'Operations and order management system',
    methodAnchor: 'Method',
    methodTitle: 'From a request to a trace worth keeping',
    methodIntro: 'Three movements preserve the meaning of work: understand what happened, assign the next step, and document the outcome.',
    methodSteps: [
      { number: '01', title: 'See clearly', body: 'Bring the request, context, and date into one view that leaves no room for guesswork.' },
      { number: '02', title: 'Own the next step', body: 'Every action has a known owner, a visible time, and a state the team understands.' },
      { number: '03', title: 'Preserve the trace', body: 'Work does not end at execution; the decision and outcome remain reviewable.' },
    ],
    systemTitle: 'What the system preserves',
    systemIntro: 'The goal is not more screens. It is less distance between a question and a decision.',
    principlesTitle: 'Principles, not slogans',
    principlesIntro: 'The identity does not stop at naming its maker; the way it organizes work also reveals the thinking behind it.',
    galleryLabel: 'From the work journey',
    reflectionTitle: 'What remains after each task',
    closingLead: 'We are not looking for more work.',
    closingTitle: 'We seek clearer work, calmer responsibility, and a trace that remains.',
    closingText: 'This page is the entrance to a private workspace for managing requests and following their execution.',
    enterWorkspace: 'Enter the system',
    privacy: 'Privacy',
    terms: 'Terms of use',
    internalStatement: 'Private operational workspace · not a public service offering',
    orbitCenter: 'Trace',
    orbitLabels: ['Clarity', 'Ownership', 'Growth'],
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

  return <Link className={className} to={url || '/'}>{label}</Link>;
}

export default function Home() {
  const { lang } = useLang();
  const { user, isAdmin } = useAuth();
  const ui = philosophyCopy[lang] || philosophyCopy.ar;
  const ArrowIcon = lang === 'ar' ? FiArrowLeft : FiArrowRight;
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

  const galleryImages = useMemo(
    () => displaySettings.galleryImages.filter((item) => item.imageUrl),
    [displaySettings.galleryImages]
  );

  return (
    <section className="philosophy-home" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <section className="philosophy-hero" aria-labelledby="philosophy-home-title">
        <div className="philosophy-hero-lines" aria-hidden="true" />
        <div className="philosophy-hero-copy">
          {isAdmin ? (
            <div className="philosophy-admin-bar">
              <span>{user?.email}</span>
              <Link to="/admin/homepage">{ui.adminCta}</Link>
            </div>
          ) : null}

          <p className="philosophy-system-label">{displaySettings.heroKicker || ui.systemLabel}</p>
          <h1 id="philosophy-home-title">{displaySettings.heroTitle}</h1>
          <p className="philosophy-hero-subtitle">{displaySettings.heroSubtitle}</p>

          <div className="philosophy-hero-actions">
            <ActionButton className="philosophy-primary-action" label={displaySettings.primaryButtonText} url={displaySettings.primaryButtonUrl} />
            <ActionButton className="philosophy-text-action" label={displaySettings.secondaryButtonText} url={displaySettings.secondaryButtonUrl} />
          </div>

          <p className="philosophy-hero-note">{displaySettings.heroNote}</p>
          <div className="philosophy-axioms" aria-label={lang === 'ar' ? 'مبادئ الهوية' : 'Identity principles'}>
            {displaySettings.heroHighlights.map((item) => <span key={item}>{item}</span>)}
          </div>
        </div>

        <div className="philosophy-orbit" aria-hidden="true">
          <div className="philosophy-orbit-ring philosophy-orbit-ring-outer" />
          <div className="philosophy-orbit-ring philosophy-orbit-ring-inner" />
          <strong>{ui.orbitCenter}</strong>
          {ui.orbitLabels.map((label, index) => (
            <span className={`philosophy-orbit-label position-${index + 1}`} key={label}>{label}</span>
          ))}
        </div>

        <div className="philosophy-hero-index" aria-hidden="true">01</div>
      </section>

      <section className="philosophy-manifesto" aria-labelledby="philosophy-manifesto-title">
        <div className="philosophy-section-index" aria-hidden="true">02</div>
        <div>
          <p className="philosophy-section-label">{displaySettings.aboutTitle}</p>
          <h2 id="philosophy-manifesto-title">{displaySettings.aboutText}</h2>
        </div>
        <div className="philosophy-values-rail">
          {displaySettings.stats.map((item) => (
            <article key={`${item.value}-${item.label}`}>
              <strong>{item.value}</strong>
              <span>{item.label}</span>
            </article>
          ))}
        </div>
      </section>

      <SystemIdentitySignature lang={lang} />

      <section className="philosophy-method" id="method" aria-labelledby="philosophy-method-title">
        <header className="philosophy-section-heading">
          <span>{ui.methodAnchor}</span>
          <div>
            <h2 id="philosophy-method-title">{ui.methodTitle}</h2>
            <p>{ui.methodIntro}</p>
          </div>
        </header>
        <div className="philosophy-method-list">
          {ui.methodSteps.map((step) => (
            <article key={step.number}>
              <span>{step.number}</span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
              <FiCheckCircle aria-hidden="true" />
            </article>
          ))}
        </div>
      </section>

      <section className="philosophy-system" aria-labelledby="philosophy-system-title">
        <header>
          <FiLayers aria-hidden="true" />
          <div>
            <h2 id="philosophy-system-title">{displaySettings.servicesTitle || ui.systemTitle}</h2>
            <p>{ui.systemIntro}</p>
          </div>
        </header>
        <ol>
          {displaySettings.services.map((item, index) => (
            <li key={item}>
              <span>{String(index + 1).padStart(2, '0')}</span>
              <strong>{item}</strong>
              <ArrowIcon aria-hidden="true" />
            </li>
          ))}
        </ol>
      </section>

      <section className="philosophy-principles" aria-labelledby="philosophy-principles-title">
        <div className="philosophy-principles-copy">
          <FiTarget aria-hidden="true" />
          <h2 id="philosophy-principles-title">{displaySettings.featuresTitle || ui.principlesTitle}</h2>
          <p>{ui.principlesIntro}</p>
        </div>
        <div className="philosophy-principles-list">
          {displaySettings.features.map((item, index) => (
            <p key={item}><span>{String(index + 1).padStart(2, '0')}</span>{item}</p>
          ))}
        </div>
      </section>

      {galleryImages.length ? (
        <section className="philosophy-gallery" aria-labelledby="philosophy-gallery-title">
          <header>
            <span>{ui.galleryLabel}</span>
            <h2 id="philosophy-gallery-title">{displaySettings.galleryTitle}</h2>
          </header>
          <div>
            {galleryImages.map((item, index) => (
              <figure key={`${item.imageUrl}-${index}`}>
                <img alt={item.title || displaySettings.galleryTitle} loading="lazy" src={item.imageUrl} />
                {item.title || item.caption ? (
                  <figcaption>
                    {item.title ? <strong>{item.title}</strong> : null}
                    {item.caption ? <span>{item.caption}</span> : null}
                  </figcaption>
                ) : null}
              </figure>
            ))}
          </div>
        </section>
      ) : null}

      <section className="philosophy-reflections" aria-labelledby="philosophy-reflections-title">
        <h2 id="philosophy-reflections-title">{displaySettings.testimonialsTitle || ui.reflectionTitle}</h2>
        <div>
          {displaySettings.testimonials.map((item, index) => (
            <blockquote key={item}>
              <span>{String(index + 1).padStart(2, '0')}</span>
              <p>{item}</p>
            </blockquote>
          ))}
        </div>
      </section>

      <section className="philosophy-closing" aria-labelledby="philosophy-closing-title">
        <p>{displaySettings.contactTitle || ui.closingLead}</p>
        <h2 id="philosophy-closing-title">{ui.closingTitle}</h2>
        <span>{ui.closingText}</span>
        <Link className="philosophy-primary-action" to="/signin">
          {ui.enterWorkspace}
          <ArrowIcon aria-hidden="true" />
        </Link>
      </section>

      <footer className="philosophy-footer">
        <strong>{lang === 'ar' ? 'كميل · Kumeel' : 'Kumeel · كميل'}</strong>
        <span>{ui.internalStatement}</span>
        <nav aria-label={lang === 'ar' ? 'روابط قانونية' : 'Legal links'}>
          <Link to="/privacy">{ui.privacy}</Link>
          <Link to="/terms">{ui.terms}</Link>
          <Link to="/signin">{ui.enterWorkspace}</Link>
        </nav>
      </footer>
    </section>
  );
}
