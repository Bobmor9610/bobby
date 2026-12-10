import React, { useRef } from 'react';
import { useLang } from '../context/LangContext';
import useAwStatus from '../hooks/useAwStatus';
import CompanyProfileForm from '../components/awFinance/CompanyProfileForm';
import FinanceSettingsForm from '../components/awFinance/FinanceSettingsForm';
import '../components/awFinance/AwFinance.css';

// System-owner page: company profile versions and accounting settings. The Worker re-checks the owner grant on every read and write.
export default function FinanceSettingsPage() {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const status = useAwStatus();
  // One lock for both forms, so two saves never overlap.
  const guard = useRef(false);
  const shell = (children) => <section className="page-shell" data-section="finance" dir={ar ? 'rtl' : 'ltr'}>
    <header className="panel"><h1>{ar ? 'بيانات المنشأة المالية' : 'Company finance settings'}</h1></header>{children}</section>;
  if (status.loading) return shell(<p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>);
  if (!status.isSystemOwner) return shell(<article className="panel"><p role="status">{ar ? 'هذه الصفحة لمالك النظام فقط.' : 'System owner only.'}</p></article>);
  if (!status.financeHttp) return shell(<article className="panel"><p role="status">{ar ? 'هذه الشاشة غير مفعّلة بعد.' : 'This screen is not enabled yet.'}</p></article>);
  const canWrite = status.financeWrites === true;
  return shell(<div className="finance-grid">
    <CompanyProfileForm lang={lang} canWrite={canWrite} guard={guard} />
    <FinanceSettingsForm lang={lang} canWrite={canWrite} guard={guard} />
  </div>);
}
