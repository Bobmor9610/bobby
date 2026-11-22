import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import coreRepository from '../../../repositories/coreRepository';

const COLLAPSED_COUNT = 8;

const COPY = {
  ar: {
    title: 'طلبات تحتاج إجراء',
    hint: 'كل طلب مفتوح بلا إسناد مع سبب توقفه. تعمل القائمة حتى لو كان الإسناد التلقائي متوقفًا.',
    empty: 'لا توجد طلبات تحتاج إجراء.',
    loading: 'جارٍ التحميل…',
    failed: 'تعذر تحميل القائمة.',
    retry: 'إعادة المحاولة',
    policyDown: 'تعذرت قراءة سياسات الإسناد، لذلك قد تكون الأسباب غير مكتملة.',
    automationOff: 'الإسناد التلقائي متوقف الآن. يمكنك الاستمرار في الإسناد اليدوي.',
    engineCodes: {
      DAILY_ORDER_LIMIT: 'بلغ المدير حد الطلبات اليومي',
      DAILY_DEVICE_LIMIT: 'بلغ المدير حد الأجهزة اليومي',
      CAPACITY_INCOMPLETE: 'بيانات حمولة الفريق غير مكتملة',
      MANAGER_INELIGIBLE: 'لا يوجد مدير مؤهل',
      MANAGER_OUTSIDE_POOL: 'المدير خارج قائمة السياسة',
      NO_ELIGIBLE_MANAGER: 'لا يوجد مدير مؤهل',
    },
    truncated: 'تعرض القائمة أقدم 500 طلب فقط.',
    showAll: (count) => `عرض كل الطلبات (${count})`,
    showLess: 'عرض أقل',
    showWaiting: (count) => `عرض ${count} طلب بانتظار المحرك أو موعده القادم`,
    hideWaiting: 'إخفاء الطلبات المنتظرة',
    overdue: (days) => `متأخر ${days} يوم`,
    noDate: 'بلا تاريخ',
    open: 'فتح الطلب',
    reasons: {
      OVERDUE_DATE: 'فات تاريخه، ويحتاج تاريخًا جديدًا أو إغلاقًا',
      MISSING_DATE: 'بلا تاريخ تنفيذ',
      MISSING_DEVICE_COUNT: 'عدد الأجهزة غير محدد',
      CITY_UNKNOWN: 'المدينة غير معروفة',
      NO_AREA_POLICY: 'لا توجد سياسة إسناد سارية لهذه المدينة',
      AREA_POLICY_DISABLED: 'سياسة الإسناد لهذه المدينة موقوفة',
      AUTOMATION_PAUSED: 'الإسناد التلقائي متوقف',
      ENGINE_REVIEW: 'رفضه الإسناد التلقائي، ويحتاج إسنادًا يدويًا',
      AUTOMATION_PENDING: 'بانتظار دورة الإسناد التلقائي',
      SCHEDULED_LATER: 'موعده لاحق، ولم يصل إليه المحرك بعد',
    },
  },
  en: {
    title: 'Orders needing action',
    hint: 'Every open unassigned order with the reason it stopped. This list works even when auto-assignment is off.',
    empty: 'No orders need action.',
    loading: 'Loading…',
    failed: 'Could not load the list.',
    retry: 'Retry',
    policyDown: 'Assignment policies could not be read, so reasons may be incomplete.',
    automationOff: 'Auto-assignment is off. Manual assignment keeps working.',
    engineCodes: {
      DAILY_ORDER_LIMIT: 'Manager reached the daily order limit',
      DAILY_DEVICE_LIMIT: 'Manager reached the daily device limit',
      CAPACITY_INCOMPLETE: 'Team load data is incomplete',
      MANAGER_INELIGIBLE: 'No eligible manager',
      MANAGER_OUTSIDE_POOL: 'Manager is outside the policy list',
      NO_ELIGIBLE_MANAGER: 'No eligible manager',
    },
    truncated: 'Showing the oldest 500 orders only.',
    showAll: (count) => `Show all orders (${count})`,
    showLess: 'Show less',
    showWaiting: (count) => `Show ${count} orders waiting for the engine or a later date`,
    hideWaiting: 'Hide waiting orders',
    overdue: (days) => `${days} days overdue`,
    noDate: 'No date',
    open: 'Open order',
    reasons: {
      OVERDUE_DATE: 'Date has passed; needs a new date or closure',
      MISSING_DATE: 'No task date',
      MISSING_DEVICE_COUNT: 'Device count missing',
      CITY_UNKNOWN: 'Unknown city',
      NO_AREA_POLICY: 'No active assignment policy for this city',
      AREA_POLICY_DISABLED: 'Assignment policy for this city is off',
      AUTOMATION_PAUSED: 'Auto-assignment is off',
      ENGINE_REVIEW: 'Auto-assignment declined it; assign it manually',
      AUTOMATION_PENDING: 'Waiting for the next auto-assignment run',
      SCHEDULED_LATER: 'Later date; the engine has not reached it yet',
    },
  },
};

export default function OrdersAttentionPanel({ lang = 'ar', ordersPath = '' }) {
  const copy = COPY[lang] || COPY.ar;
  const [state, setState] = useState({ status: 'loading', data: null });
  const [showWaiting, setShowWaiting] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const load = useCallback(async () => {
    setState((current) => ({ ...current, status: 'loading' }));
    try {
      const data = await coreRepository.operations.getOrdersAttention();
      setState({ status: 'ready', data });
    } catch {
      setState((current) => ({ ...current, status: 'failed' }));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const items = Array.isArray(state.data?.items) ? state.data.items : [];
  const actionItems = items.filter((item) => item.needsAction);
  const waitingItems = items.filter((item) => !item.needsAction);
  const listed = showWaiting ? [...actionItems, ...waitingItems] : actionItems;
  const visible = expanded ? listed : listed.slice(0, COLLAPSED_COUNT);

  return (
    <section aria-label={copy.title} className="panel ops-section-panel">
      <div className="panel-header">
        <div>
          <h3>{copy.title}{state.data ? ` (${actionItems.length})` : ''}</h3>
          <p>{copy.hint}</p>
        </div>
      </div>
      {state.status === 'failed' ? (
        <div role="alert">
          <p>{copy.failed}</p>
          <button className="btn-light" onClick={load} type="button">{copy.retry}</button>
        </div>
      ) : null}
      {state.status === 'loading' && !state.data ? <p>{copy.loading}</p> : null}
      {state.data?.policyDataAvailable === false ? <p role="status">{copy.policyDown}</p> : null}
      {state.data?.policyDataAvailable !== false && state.data?.automationRunning === false ? <p role="status">{copy.automationOff}</p> : null}
      {state.data?.truncated ? <p role="status">{copy.truncated}</p> : null}
      {state.data && !actionItems.length ? <p>{copy.empty}</p> : null}
      {visible.length ? (
        <ul className="list-none space-y-2 p-0">
          {visible.map((item) => (
            <li className="flex flex-wrap items-center justify-between gap-2 border-b py-2" key={item.id}>
              <div className="min-w-0">
                <strong>{item.externalOrderId || item.requestNumber || item.id}</strong>
                <span> · {[item.city, item.district].filter(Boolean).join(' - ')}</span>
                <div>{copy.reasons[item.reason] || item.reason}</div>
                {item.engineReasons?.length ? (
                  <small>{item.engineReasons.map((code) => copy.engineCodes[code] || code).join('، ')}</small>
                ) : null}
                <small>
                  {item.taskDate || copy.noDate}
                  {item.daysOverdue ? ` · ${copy.overdue(item.daysOverdue)}` : ''}
                </small>
              </div>
              <Link className="btn-light" to={`${ordersPath}/${item.id}`}>{copy.open}</Link>
            </li>
          ))}
        </ul>
      ) : null}
      {listed.length > COLLAPSED_COUNT ? (
        <button className="btn-light" onClick={() => setExpanded((value) => !value)} type="button">
          {expanded ? copy.showLess : copy.showAll(listed.length)}
        </button>
      ) : null}
      {waitingItems.length ? (
        <button className="btn-light" onClick={() => setShowWaiting((value) => !value)} type="button">
          {showWaiting ? copy.hideWaiting : copy.showWaiting(waitingItems.length)}
        </button>
      ) : null}
    </section>
  );
}
