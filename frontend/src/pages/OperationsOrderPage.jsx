import React from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import OperationsOrderPageView from '../components/operations/Tasks/OperationsOrderPageView';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LangContext';
import coreRepository from '../repositories/coreRepository';
import { getOrderDisplayStatus, getOrderSoId } from '../utils/internalOrders';
import { getWorkspaceBasePath } from '../utils/workspaceRoles';
import { canUserManageOperationsTeams, canUserRescheduleOrders } from '../utils/workspaceAccess';

const defaultCopy = {
  ar: { back: 'العودة إلى المهام', loading: 'جارٍ تحميل الطلب...', notFound: 'الطلب غير موجود', failed: 'تعذر تحميل تفاصيل الطلب', title: 'تفاصيل الطلب' },
  en: { back: 'Back to tasks', loading: 'Loading order...', notFound: 'Order not found', failed: 'Unable to load order details', title: 'Order details' },
};

const loadOperationsOrder = (orderId, config) => coreRepository.operations.getOrderById(orderId, config);

export default function OperationsOrderPage() {
  const { orderId } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const { isRTL, lang } = useLang();
  const t = defaultCopy[lang] || defaultCopy.en;
  const basePath = getWorkspaceBasePath(user?.role);
  const initialOrder = String(location.state?.order?.id || '') === String(orderId) ? location.state.order : null;

  return (
    <section className="page-shell operations-order-page" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="section-heading operations-order-page-head">
        <div>
          <p className="eyebrow">{t.title}</p>
          <h1>{getOrderSoId(initialOrder) || orderId}</h1>
          {initialOrder ? <span className={`status-badge ${initialOrder.status || ''}`}>{getOrderDisplayStatus(initialOrder, lang)}</span> : null}
        </div>
        <Link className="btn-light" to={`${basePath}/${user?.role === 'customer_service' ? 'orders' : 'daily'}`}>{t.back}</Link>
      </div>
      <section className="panel operations-order-page-content">
        <OperationsOrderPageView
          canManageAssignment={canUserManageOperationsTeams(user)}
          canReschedule={canUserRescheduleOrders(user)}
          initialOrder={initialOrder}
          labels={t}
          lang={lang}
          loadOrder={loadOperationsOrder}
          orderId={orderId}
        />
      </section>
    </section>
  );
}
