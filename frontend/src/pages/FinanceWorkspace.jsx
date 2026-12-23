import React from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import useAwStatus from '../hooks/useAwStatus';
import AwQueues from '../components/awFinance/AwQueues';
import AwRequestFile from '../components/awFinance/AwRequestFile';
import CustomerAccounts from '../components/awFinance/CustomerAccounts';
import BankReconciliation from '../components/awFinance/BankReconciliation';
import ContractorSettlement from '../components/awFinance/ContractorSettlement';
import FinanceReports from '../components/awFinance/FinanceReports';
import DaftraClients from '../components/awFinance/DaftraClients';
import AccountantSetupGuide from '../components/awFinance/AccountantSetupGuide';
import '../components/awFinance/AwFinance.css';

const TITLES = {
  requests: ['طلبات الأعمال الإضافية', 'Additional works requests'],
  request: ['ملف الطلب', 'Request file'],
  customers: ['حسابات العملاء', 'Customer accounts'],
  bank: ['البنك والمطابقة', 'Bank and reconciliation'],
  contractors: ['تسويات المقاولين', 'Contractor settlement'],
  reports: ['التقارير المالية', 'Finance reports'],
  daftra: ['عملاء دفترة', 'Daftra clients'],
  setup: ['خطوات إكمال النظام', 'Finish setting up'],
};

export default function FinanceWorkspace({ view = 'requests' }) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const { user } = useAuth();
  const { requestId } = useParams();
  const role = user?.role;
  const status = useAwStatus({ enabled: role === 'accountant' || role === 'admin' });
  if (role !== 'accountant' && role !== 'admin') return null;
  const readOnly = role === 'admin';
  const basePath = readOnly ? '/admin/accounting' : '/accountant';
  // One switch for the whole accounting area: the three flags are flipped together.
  // The Daftra view also needs its own switch (DAFTRA_SYNC_ENABLED).
  const enabled = status.awHttp && status.awWrites && status.financeHttp && (view !== 'daftra' || status.daftraSync);
  const props = { lang, readOnly, basePath };
  return (
    <section className="page-shell finance-workspace" data-section="finance" dir={ar ? 'rtl' : 'ltr'}>
      <header className="panel">
        <h1>{(TITLES[view] || TITLES.requests)[ar ? 0 : 1]}</h1>
        {readOnly ? <p className="aw2-badge aw2-state-info">{ar ? 'عرض فقط — الإلغاء الكامل متاح' : 'Read-only — full cancellation allowed'}</p> : null}
      </header>
      {status.loading ? <p role="status">{ar ? 'جارٍ التحميل...' : 'Loading...'}</p>
        : !enabled ? <article className="panel"><p role="status">{ar ? 'هذه الشاشة غير مفعّلة بعد.' : 'This screen is not enabled yet.'}</p></article>
          : view === 'request' ? <AwRequestFile requestId={requestId} {...props} />
            : view === 'customers' ? <CustomerAccounts {...props} />
              : view === 'bank' ? <BankReconciliation {...props} />
                : view === 'contractors' ? <ContractorSettlement {...props} isSystemOwner={status.isSystemOwner} />
                  : view === 'reports' ? <FinanceReports {...props} />
                    : view === 'daftra' ? <DaftraClients {...props} />
                    : view === 'setup' ? <AccountantSetupGuide lang={lang} basePath={basePath} />
                    : <AwQueues {...props} />}
    </section>
  );
}
