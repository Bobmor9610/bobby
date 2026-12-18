import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import useAwStatus from '../hooks/useAwStatus';
import SummaryBar from '../components/installationAccounting/SummaryBar';
import ExceptionsSection from '../components/installationAccounting/ExceptionsSection';
import PriceRulesSection from '../components/installationAccounting/PriceRulesSection';
import ClaimsSection from '../components/installationAccounting/ClaimsSection';
import CollectionsSection from '../components/installationAccounting/CollectionsSection';
import SettlementsSection from '../components/installationAccounting/SettlementsSection';
import CopperSection from '../components/installationAccounting/CopperSection';
import { SECTION_TITLES, installationEnabled, sectionsFor, useLookups } from '../components/installationAccounting/shared';
import { AW_WRITES_OFF_TEXT } from '../utils/awV2';
import '../components/awFinance/AwFinance.css';
import '../components/installationAccounting/InstallationAccounting.css';

// Sections render through this table.
const SECTION_VIEWS = { exceptions: ExceptionsSection, rules: PriceRulesSection, claims: ClaimsSection, collections: CollectionsSection, settlements: SettlementsSection, copper: CopperSection };

// One lookups() call for the page while it is enabled; the sections that show names get it.
function SectionBody({ section, ...props }) {
  const lookups = useLookups();
  const View = SECTION_VIEWS[section];
  return <View section={section} lookups={lookups} {...props} />;
}

export default function InstallationAccounting({ section: sectionProp }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { user } = useAuth();
  const params = useParams();
  const role = user?.role;
  const status = useAwStatus({ enabled: role === 'accountant' || role === 'admin' });
  if (role !== 'accountant' && role !== 'admin') return null;
  const requested = sectionProp || params.section;
  const sections = sectionsFor(status);
  const section = sections.includes(requested) ? requested : 'exceptions';
  const isAdmin = role === 'admin';
  // The accountant's write controls follow the finance writes flag; with it off they see what the admin sees, plus the notice.
  const readOnly = isAdmin || !status.financeWrites;
  // The system owner (admin) may still confirm a settlement transfer (as the contractor settlement screen allows); nothing else.
  const canConfirm = status.financeWrites && (!isAdmin || status.isSystemOwner === true);
  const basePath = isAdmin ? '/admin/accounting/installations' : '/accountant/installations';
  const enabled = installationEnabled(status);
  return (
    <section className="page-shell finance-workspace" data-section="installation-accounting" dir={ar ? 'rtl' : 'ltr'}>
      <header className="panel">
        <h1>{ar ? 'محاسبة التركيب' : 'Installation accounting'}</h1>
        {isAdmin ? <p className="aw2-badge aw2-state-info">{ar ? 'عرض فقط' : 'Read-only'}</p> : null}
      </header>
      {status.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>
        : !enabled ? <article className="panel"><p role="status">{ar ? 'هذه الشاشة غير مفعّلة بعد.' : 'This screen is not enabled yet.'}</p></article>
          : (
            <>
              <nav aria-label={ar ? 'الأقسام' : 'Sections'} className="aw2-tabs">
                {sections.map((s) => (
                  <Link key={s} to={`${basePath}/${s}`} aria-current={s === section ? 'page' : undefined} className={s === section ? 'is-active' : undefined}>
                    {SECTION_TITLES[s][ar ? 0 : 1]}
                  </Link>
                ))}
              </nav>
              {!isAdmin && readOnly ? <p className="aw2-hint" role="status">{AW_WRITES_OFF_TEXT[ar ? 0 : 1]}</p> : null}
              <SummaryBar lang={lang} />
              <SectionBody section={section} lang={lang} readOnly={readOnly} canConfirm={canConfirm} basePath={basePath} />
            </>
          )}
    </section>
  );
}
