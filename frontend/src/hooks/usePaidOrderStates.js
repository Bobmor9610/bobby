import { useCallback, useEffect, useState } from 'react';
import repository from '../repositories/awV2Repository';
import { isCustomerPaidOrder } from '../services/customerPaidOrdersApi';
import { isQuotePaid, quoteRequestOf } from '../utils/paidQuote';

const isOpenPaidOrder = (order) => isCustomerPaidOrder(order) && !['completed', 'canceled'].includes(String(order?.status || '').trim());

// Marks the open customer-paid orders that may not be completed yet: paymentPending until the quote context
// says paid (also while it loads or cannot be read), awaitingPayment once it says unpaid. The server refuses
// completion anyway; this only keeps the action off the screen. `revision` rereads when the list is reloaded.
export default function usePaidOrderStates(orders, { enabled, revision }) {
  const key = enabled ? [...new Set(orders.filter(isOpenPaidOrder).map((order) => String(order.id)))].sort().join(',') : '';
  const [states, setStates] = useState({});
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    const set = (orderId, state) => { if (active) setStates((old) => ({ ...old, [orderId]: state })); };
    key.split(',').filter(Boolean).forEach((orderId) => repository.quoteContext(orderId).then(
      (context) => set(orderId, isQuotePaid(quoteRequestOf(context)) ? 'paid' : 'unpaid'),
      () => set(orderId, 'unknown'),
    ));
    return () => { active = false; };
  }, [key, revision, version]);

  const gate = useCallback((list) => (!enabled ? list : list.map((order) => {
    const state = states[String(order.id)];
    if (!isOpenPaidOrder(order) || state === 'paid') return order;
    return { ...order, paymentPending: true, awaitingPayment: state === 'unpaid' };
  })), [enabled, states]);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { gate, reload };
}
