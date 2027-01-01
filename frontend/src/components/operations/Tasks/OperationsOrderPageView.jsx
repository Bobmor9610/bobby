import React, { useEffect, useRef, useState } from 'react';
import OperationsOrderDetails from '../Workbench/OperationsOrderDetails';

const fallbackCopy = {
  ar: { loading: 'جارٍ تحميل الطلب...', notFound: 'الطلب غير موجود', failed: 'تعذر تحميل تفاصيل الطلب' },
  en: { loading: 'Loading order...', notFound: 'Order not found', failed: 'Unable to load order details' },
};

export default function OperationsOrderPageView({ canManageAssignment = false, canReschedule = false, initialOrder = null, labels = {}, lang = 'ar', loadOrder, onOrderUpdated, orderId }) {
  const [order, setOrder] = useState(initialOrder);
  const [state, setState] = useState(initialOrder ? 'ready' : 'loading');
  const initialOrderRef = useRef(initialOrder);
  initialOrderRef.current = initialOrder;
  const initialOrderId = initialOrder?.id || '';
  const languageCopy = fallbackCopy[lang] || fallbackCopy.en;

  // Reports the order shown here, as loaded and after each change made on this page.
  useEffect(() => { onOrderUpdated?.(order); }, [onOrderUpdated, order]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const optimisticOrder = initialOrderRef.current;
    setOrder(optimisticOrder);
    setState(optimisticOrder ? 'ready' : 'loading');
    Promise.resolve(loadOrder(orderId, { signal: controller.signal })).then(
      (freshOrder) => {
        if (!active) return;
        if (freshOrder) {
          setOrder(freshOrder);
          setState('ready');
        } else {
          setOrder(null);
          setState('not-found');
        }
      },
      (error) => {
        if (!active) return;
        setOrder(null);
        setState(Number(error?.response?.status || 0) === 404 ? 'not-found' : 'error');
      }
    );
    return () => {
      active = false;
      controller.abort();
    };
  }, [initialOrderId, loadOrder, orderId]);

  if (state === 'loading') return <p className="muted">{labels.loading || languageCopy.loading}</p>;
  if (state === 'not-found') return <div className="operations-order-route-state" role="status">{labels.notFound || languageCopy.notFound}</div>;
  if (state === 'error') return <div className="operations-order-route-state" role="alert">{labels.failed || languageCopy.failed}</div>;
  return <OperationsOrderDetails canManageAssignment={canManageAssignment} canReschedule={canReschedule} lang={lang} onOrderUpdated={setOrder} order={order} />;
}
