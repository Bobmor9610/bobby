import React, { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import OperationsOrderPageView from '../components/operations/Tasks/OperationsOrderPageView';
import CustomerPaidOrderPanel from '../components/CustomerPaidOrderPanel';
import AwOrderFinanceSummary from '../components/awFinance/AwOrderFinanceSummary';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { orderNumberId } from '../services/customerPaidOrdersApi';
import { getOrderDisplayStatus, getOrderSoId } from '../utils/internalOrders';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';
import { canUserManageOperationsTeams, canUserRescheduleOrders } from '../utils/workspaceAccess';
import { orderStatusTone } from '../utils/orderStatusTone';

const defaultCopy = {
  ar: { back: 'العودة إلى المهام', loading: 'جارٍ تحميل الطلب...', notFound: 'الطلب غير موجود', failed: 'تعذر تحميل تفاصيل الطلب', title: 'تفاصيل الطلب', backReport: 'العودة إلى تقرير نهاية اليوم', backMonitoring: 'العودة إلى تقرير المتابعة اليومية', backDashboard: 'العودة إلى لوحة العمليات' },
  en: { back: 'Back to tasks', loading: 'Loading order...', notFound: 'Order not found', failed: 'Unable to load order details', title: 'Order details', backReport: 'Back to end-of-day report', backMonitoring: 'Back to daily monitoring report', backDashboard: 'Back to the operations dashboard' },
};

// A returnTo carried in router state is only honoured when it is a same-origin path inside the
// workspace base path (open-redirect guard); anything else falls back to the default back link.
export const resolveReturnTo = (returnTo, basePath) => {
  const value = typeof returnTo === 'string' ? returnTo : '';
  const base = String(basePath || '');
  // eslint-disable-next-line no-control-regex
  if (!value || !base || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) return '';
  try {
    const parsed = new URL(value, 'https://return-to.invalid');
    if (parsed.origin !== 'https://return-to.invalid') return '';
    if (parsed.pathname !== base && !parsed.pathname.startsWith(`${base}/`)) return '';
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '';
  }
};

// The roles the additional-works order summary route allows. Other roles (customer service) never mount the chip, so they never ask /api/aw/status.
const FINANCE_CHIP_ROLES = ['operations_manager', 'admin', 'accountant'];

const loadOperationsOrder = (orderId, config) => coreRepository.operations.getOrderById(orderId, config);

export default function OperationsOrderPage() {
  const { orderId } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const { isRTL, lang } = useLang();
  const t = defaultCopy[lang] || defaultCopy.en;
  const basePath = getWorkspaceBasePath(user?.role);
  const returnTo = resolveReturnTo(location.state?.returnTo, basePath);
  const from = location.state?.from;
  const backLabel = !returnTo ? t.back : from === 'daily-monitoring' ? t.backMonitoring : from === 'operations-dashboard' ? t.backDashboard : t.backReport;
  const backTo = returnTo || `${basePath}/${user?.role === 'customer_service' ? 'orders' : 'daily'}`;
  const initialOrder = String(location.state?.order?.id || '') === String(orderId) ? location.state.order : null;

  const [shownOrder, setShownOrder] = useState(null);

  return (
    <section className="page-shell operations-order-page" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="section-heading operations-order-page-head">
        <div>
          <p className="eyebrow">{t.title}</p>
          <h1>{getOrderSoId(initialOrder) || orderId}</h1>
          {initialOrder ? <span className={`status-badge ${initialOrder.status || ''}`} data-tone={orderStatusTone(initialOrder)}>{getOrderDisplayStatus(initialOrder, lang)}</span> : null}
        </div>
        <Link className="btn-light" to={backTo}>{backLabel}</Link>
      </div>
      <section className="panel operations-order-page-content">
        <OperationsOrderPageView
          canManageAssignment={canUserManageOperationsTeams(user)}
          canReschedule={canUserRescheduleOrders(user)}
          initialOrder={initialOrder}
          labels={t}
          lang={lang}
          loadOrder={loadOperationsOrder}
          onOrderUpdated={setShownOrder}
          orderId={orderId}
        />
      </section>
      <CustomerPaidOrderPanel order={orderNumberId(shownOrder?.id) === orderNumberId(orderId) ? shownOrder : null} />
      {FINANCE_CHIP_ROLES.includes(user?.role) ? <AwOrderFinanceSummary orderId={orderId} lang={lang} /> : null}
    </section>
  );
}
