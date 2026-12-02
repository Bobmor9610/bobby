import React, { memo, useCallback, useMemo } from 'react';
import { FiAlertTriangle, FiCalendar, FiChevronDown, FiMap, FiMapPin, FiMessageCircle, FiPhone, FiTool, FiUserCheck } from 'react-icons/fi';

import CopySoIdButton from '../../CopySoIdButton';
import OrderDetailCoreSections, { buildDefaultOrderContactActions } from '../../OrderDetailCoreSections';
import OrderInternalChatPanel from '../../OrderInternalChatPanel';
import OrderWhatsAppChatPanel from '../../OrderWhatsAppChatPanel';
import { buildWhatsAppUrl, formatSaudiPhoneDisplay } from '../../../services/api';
import {
  getOrderDeviceCount,
  getOrderDisplayStatus,
  getOrderExceedSLA,
  formatOrderSourceLabel,
  getOrderMapsLink,
  getOrderManagerStatusOptions,
  isOrderClosedStatus,
} from '../../../utils/internalOrders';
import { getAssignmentSourceLabel } from '../../../utils/orderBoardFilters';
import { getOperationsOrderReference, getTaskDateReasonLabel } from '../../../utils/operations/workspace';
import { getTechnicianCoverageLabels } from '../../../utils/technicianCoverage';
import { orderStatusTone } from '../../../utils/orderStatusTone';

function OperationsTaskCard({
  assignedOutsideCoverage,
  assignedTechnician,
  assignableTechnicians,
  assignmentSuggestions,
  isFocused,
  lang,
  onAssignOrder,
  onFocusOrder,
  onQuickStatus,
  order,
  registerOrderNode,
  t,
  updating,
}) {
  const contactActions = useMemo(() => buildDefaultOrderContactActions({
    lang,
    labels: { call: t.call, whatsapp: t.whatsapp, map: t.map },
    getOrderReference: getOperationsOrderReference,
    formatSaudiPhoneDisplay,
  }), [lang, t.call, t.map, t.whatsapp]);
  const taskCardRef = useCallback((node) => registerOrderNode(order.id, node), [order.id, registerOrderNode]);
  const assignedCoverage = assignedTechnician
    ? getTechnicianCoverageLabels(assignedTechnician.coverageKeys || assignedTechnician.zone, lang).slice(0, 4).join('، ')
    : '';
  const locationLabel = [order.city, order.district].filter(Boolean).join(' - ') || '—';
  const preferredSlot = [order.preferredDate, order.preferredTime].filter(Boolean).join(' - ') || '—';
  const scheduledSlot = [order.scheduledDate, order.scheduledTime].filter(Boolean).join(' - ') || '—';
  const orderSourceLabel = formatOrderSourceLabel(order, lang);
  const assignmentSourceLabel = getAssignmentSourceLabel(order.assignmentSource, {
    excelCode: t.assignmentFromExcel,
    assignmentFromExcel: t.assignmentFromExcel,
    coverageExact: t.assignmentExactDistrict,
    exactDistrict: t.assignmentExactDistrict,
    coverageNearby: t.assignmentNearbyDistrict,
    nearbyDistrict: t.assignmentNearbyDistrict,
    coverageCity: t.assignmentCityCoverage,
    assignmentFromCoverage: t.assignmentFromCoverage,
    assignmentManual: t.assignmentManual,
  });
  const riskLabels = [
    !order.technicianId && !isOrderClosedStatus(order.status) ? t.unassigned : '',
    order.priority === 'urgent' ? t.urgentOrders : '',
    ['delayed', 'suspended'].includes(String(order.status || '').trim()) ? t.delayedOrders : '',
    getOrderExceedSLA(order) === 'Yes' ? t.slaRisk : '',
  ].filter(Boolean);
  const managerStatusOptions = useMemo(() => getOrderManagerStatusOptions(order), [order]);

  return (
    <article
      className={`ops-task-card${order.technicianId ? '' : ' is-unassigned'}${order.priority === 'urgent' ? ' is-urgent' : ''}${order.status === 'completed' ? ' is-completed' : ''}`}
      id={`ops-order-${order.id}`}
      ref={taskCardRef}
      tabIndex="-1"
    >
      <div className="ops-task-card-top">
        <div className="ops-task-identity"><strong>{getOperationsOrderReference(order)}</strong><p>{order.customerName}</p></div>
        <span className={`status-pill status-${order.status}`} data-tone={orderStatusTone(order)}>{getOrderDisplayStatus(order, lang)}</span>
      </div>
      <div className="ops-task-glance">
        <span><FiMapPin aria-hidden="true" /> {locationLabel}</span>
        <span><FiTool aria-hidden="true" /> {getOrderDeviceCount(order)} {t.devices}</span>
        <span className="ops-order-source-chip"><strong>{t.orderSourceLabel}</strong>{orderSourceLabel}</span>
      </div>
      {riskLabels.length ? <div className="ops-task-risk-row">{riskLabels.map((label) => <span key={label}><FiAlertTriangle aria-hidden="true" /> {label}</span>)}</div> : null}
      <div className="ops-task-schedule">
        <div><span><FiCalendar aria-hidden="true" /> {t.scheduledSlot}</span><strong>{scheduledSlot}</strong></div>
        <div><span>{t.preferredSlot}</span><small>{preferredSlot}</small></div>
      </div>
      <div className="ops-task-actions">
        <div className="ops-task-assignment-control">
          <div className="ops-task-assignment-head"><span><FiUserCheck aria-hidden="true" /> {t.assignmentControl}</span><strong>{order.technicianName || t.unassigned}</strong></div>
          <select className="input" disabled={updating || isOrderClosedStatus(order.status)} value={order.technicianId || ''} onChange={(event) => onAssignOrder(order.id, event.target.value)}>
            <option value="">{t.unassigned}</option>
            {assignableTechnicians.map((technician) => <option key={technician.id} value={technician.id}>{technician.name}</option>)}
          </select>
          <p className="muted ops-coverage-hint">
            {assignableTechnicians.length ? `${t.eligibleTeams}: ${assignableTechnicians.length}${assignedCoverage ? ` · ${assignedCoverage}` : ''}` : t.noMatchingTechnician}
          </p>
          {!order.technicianId ? (
            <div className="ops-assignment-suggestions">
              <span>{t.assignmentSuggestionsTitle}</span>
              {assignmentSuggestions.length ? (
                <div className="ops-assignment-suggestion-list">
                  {assignmentSuggestions.map(({ technician, score, reasons, taskDate, dateLoad, dateDevices }) => (
                    <button className={`ops-assignment-suggestion-chip${score >= 20 ? ' is-strong' : ''}`} disabled={updating} key={technician.id} onClick={() => onAssignOrder(order.id, technician.id)} type="button">
                      <strong>{technician.name}</strong>
                      <small>{reasons.filter(Boolean).join(' - ')}</small>
                      <small>{t.assignmentSuggestionDateLoad({ date: taskDate || '—', orders: dateLoad, devices: dateDevices })} · {score} {t.assignmentSuggestionScore}</small>
                      <em>{t.assignmentSuggestionApply}</em>
                    </button>
                  ))}
                </div>
              ) : <small>{t.assignmentSuggestionsEmpty}</small>}
            </div>
          ) : null}
        </div>
        {assignedOutsideCoverage ? <p className="ops-coverage-warning">{t.assignmentOutsideCoverage}</p> : null}
        <OrderInternalChatPanel lang={lang} order={order} />
        <OrderWhatsAppChatPanel lang={lang} order={order} />
        <details className="ops-task-details ops-order-detail-panel" open={isFocused} onToggle={(event) => event.currentTarget.open && onFocusOrder(order.id)}>
          <summary><span>{t.fullOrderDetails}</span><FiChevronDown aria-hidden="true" /></summary>
          <div className="ops-order-detail-body drawer-task-content">
            <OrderDetailCoreSections
              contactActions={contactActions}
              getOrderReference={getOperationsOrderReference}
              labels={{ preferred: t.preferredSlot, scheduled: t.scheduledSlot, deviceCount: t.devices, devicesTitle: t.orderDevicesTitle, serviceTitle: t.serviceTitle, notes: t.fullAuditTrail }}
              lang={lang}
              order={order}
              trailingSections={<div className="ops-task-details-grid">
                <span>{t.taskDateReason}: <strong>{getTaskDateReasonLabel(order, t)}</strong></span>
                <span>{t.assignLabel}: <strong>{order.technicianName || t.unassigned}</strong></span>
                {order.assignmentSource ? <span>{t.assignmentSourceLabel}: <strong>{assignmentSourceLabel}</strong></span> : null}
                {order.assignmentReason ? <p>{order.assignmentReason}</p> : null}
                {order.priority === 'urgent' ? <span>{t.urgentOrders}: <strong>{t.yes}</strong></span> : null}
              </div>}
            />
          </div>
        </details>
        <div className="ops-task-buttons">
          {managerStatusOptions.length ? managerStatusOptions.map((option) => (
            <button
              className={option.status === 'completed' ? 'btn-secondary' : 'btn-light'}
              disabled={updating}
              key={option.status}
              type="button"
              onClick={() => onQuickStatus(order.id, option.status)}
            >
              {t[option.labelKey] || option.status}
            </button>
          )) : null}
        </div>
        <div className="ops-task-contact">
          <CopySoIdButton lang={lang} order={order} />
          <a className="btn-light" href={`tel:${order.phone || ''}`}><FiPhone aria-hidden="true" /> {t.call}</a>
          <a className="btn-light" href={buildWhatsAppUrl(order.whatsappPhone || order.phone, `SO ID: ${getOperationsOrderReference(order)}`)} rel="noreferrer" target="_blank"><FiMessageCircle aria-hidden="true" /> {t.whatsapp}</a>
          {getOrderMapsLink(order) ? <a className="btn-light" href={getOrderMapsLink(order)} rel="noreferrer" target="_blank"><FiMap aria-hidden="true" /> {t.map}</a> : null}
        </div>
      </div>
    </article>
  );
}

export default memo(OperationsTaskCard);
