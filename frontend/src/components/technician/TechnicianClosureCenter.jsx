import React from 'react';
import { FiCheckCircle, FiKey, FiMapPin, FiSend, FiTool } from 'react-icons/fi';
import { getTechnicianClosureAction } from '../../utils/technicianClosure';

const copyByLanguage = {
  en: {
    pendingTitle: 'Waiting for the customer OTP',
    pendingHint: 'The Zamil code was requested. Enter it to finish the task.',
    readyTitle: 'Ready to close today',
    readyHint: 'Request the Zamil OTP once you finish on site. Internal orders close directly.',
    closedTitle: 'Closed today',
    empty: 'No orders need closing right now.',
    stepRequest: 'Request code',
    stepEnter: 'Enter code',
    stepDone: 'Closed',
    requestOtp: 'Request OTP',
    enterOtp: 'Enter OTP',
    completeDirect: 'Close directly',
    details: 'Details',
    devices: 'devices',
  },
  ar: {
    pendingTitle: 'بانتظار رمز العميل',
    pendingHint: 'طُلب رمز الزامل. أدخله لإنهاء المهمة.',
    readyTitle: 'جاهزة للإغلاق اليوم',
    readyHint: 'اطلب رمز الزامل بعد الانتهاء في الموقع. الطلبات الداخلية تُغلق مباشرة.',
    closedTitle: 'أُغلقت اليوم',
    empty: 'لا توجد طلبات تحتاج إغلاقاً الآن.',
    stepRequest: 'طلب الرمز',
    stepEnter: 'إدخال الرمز',
    stepDone: 'تم الإغلاق',
    requestOtp: 'طلب OTP',
    enterOtp: 'إدخال OTP',
    completeDirect: 'إغلاق مباشر',
    details: 'التفاصيل',
    devices: 'أجهزة',
  },
};

export const getClosureCenterCopy = (lang = 'ar') => copyByLanguage[lang] || copyByLanguage.en;

export function groupClosureCenterOrders(orders = []) {
  const groups = { pending: [], ready: [], closed: [] };
  (Array.isArray(orders) ? orders : []).forEach((order) => {
    const action = getTechnicianClosureAction(order);
    if (action === 'otp') groups.pending.push(order);
    else if (action === 'request' || action === 'direct') groups.ready.push(order);
    else if (action === 'closed') groups.closed.push(order);
  });
  return groups;
}

const stepIndexForAction = (action) => (action === 'otp' ? 1 : action === 'closed' ? 2 : 0);

function ClosureSteps({ action, copy }) {
  const current = stepIndexForAction(action);
  const steps = action === 'direct' ? [copy.completeDirect, copy.stepDone] : [copy.stepRequest, copy.stepEnter, copy.stepDone];
  const activeIndex = action === 'direct' ? 0 : current;
  return (
    <ol className="closure-center-steps" aria-label={steps.join(' / ')}>
      {steps.map((label, index) => (
        <li className={index < activeIndex ? 'is-done' : index === activeIndex ? 'is-current' : ''} key={label}>
          {label}
        </li>
      ))}
    </ol>
  );
}

function ClosureRow({ copy, getReference, getDeviceCount, onOpenClosure, onOpenOrder, order }) {
  const action = getTechnicianClosureAction(order);
  const actionLabel = action === 'otp' ? copy.enterOtp : action === 'direct' ? copy.completeDirect : copy.requestOtp;
  const ActionIcon = action === 'otp' ? FiKey : FiSend;
  return (
    <article className={`closure-center-row tone-${action}`}>
      <div className="closure-center-row-main">
        <strong className="closure-center-reference">{getReference(order)}</strong>
        <span>{order.customerName || '—'}</span>
        <div className="closure-center-meta">
          <span><FiMapPin aria-hidden="true" />{[order.district, order.city].filter(Boolean).join(' - ') || '—'}</span>
          <span><FiTool aria-hidden="true" />{getDeviceCount(order)} {copy.devices}</span>
        </div>
        <ClosureSteps action={action} copy={copy} />
      </div>
      <div className="closure-center-row-actions">
        {action === 'closed' ? (
          <span className="closure-center-done" role="status"><FiCheckCircle aria-hidden="true" />{copy.stepDone}</span>
        ) : (
          <button className="btn-primary" onClick={(event) => onOpenClosure(order, event.currentTarget)} type="button">
            <ActionIcon aria-hidden="true" />
            {actionLabel}
          </button>
        )}
        <button className="btn-light" onClick={() => onOpenOrder(order)} type="button">{copy.details}</button>
      </div>
    </article>
  );
}

export default function TechnicianClosureCenter({
  getDeviceCount = () => 0,
  getReference = (order) => String(order?.id || ''),
  lang = 'ar',
  onOpenClosure,
  onOpenOrder,
  orders = [],
}) {
  const copy = getClosureCenterCopy(lang);
  const groups = groupClosureCenterOrders(orders);
  const rowProps = { copy, getDeviceCount, getReference, onOpenClosure, onOpenOrder };

  if (!groups.pending.length && !groups.ready.length && !groups.closed.length) {
    return <div className="tech-empty-state">{copy.empty}</div>;
  }

  const sections = [
    { key: 'pending', title: copy.pendingTitle, hint: copy.pendingHint, orders: groups.pending },
    { key: 'ready', title: copy.readyTitle, hint: copy.readyHint, orders: groups.ready },
    { key: 'closed', title: copy.closedTitle, hint: '', orders: groups.closed },
  ].filter((section) => section.orders.length);

  return (
    <div className="closure-center">
      {sections.map((section) => (
        <section className={`closure-center-group is-${section.key}`} key={section.key} aria-label={section.title}>
          <header>
            <h4>{section.title} <strong>{section.orders.length}</strong></h4>
            {section.hint ? <p className="muted">{section.hint}</p> : null}
          </header>
          {section.orders.map((order) => <ClosureRow key={order.id} order={order} {...rowProps} />)}
        </section>
      ))}
    </div>
  );
}
