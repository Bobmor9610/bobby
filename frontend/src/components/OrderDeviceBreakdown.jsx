import React, { useEffect, useMemo, useState } from 'react';
import { getAcTypeLabel, getOrderDeviceCount, resolveOrderAcDetails } from '../utils/internalOrders';

const copy = {
  ar: {
    title: 'الأجهزة',
    all: 'الكل',
    total: 'الإجمالي',
    type: 'النوع',
    empty: 'لا توجد أجهزة مسجلة لهذا الطلب.',
  },
  en: {
    title: 'Devices',
    all: 'All',
    total: 'Total',
    type: 'Type',
    empty: 'No devices recorded for this order.',
  },
};

export default function OrderDeviceBreakdown({ order, lang = 'ar', title }) {
  const t = copy[lang] || copy.en;
  const [activeType, setActiveType] = useState('all');

  const acDetails = useMemo(() => resolveOrderAcDetails(order), [order]);

  const typedGroups = useMemo(
    () => {
      const groupMap = new Map();
      acDetails.forEach((item, index) => {
        const type = item?.type || `unknown-${index}`;
        const current = groupMap.get(type) || {
          id: item?.id || `device-${index}`,
          type,
          label: getAcTypeLabel(type, lang),
          quantity: 0,
        };
        current.quantity += Math.max(1, Number(item.quantity) || 1);
        groupMap.set(type, current);
      });
      return Array.from(groupMap.values());
    },
    [acDetails, lang]
  );
  const totalDevices = useMemo(() => getOrderDeviceCount(order), [order]);

  const filterOptions = useMemo(
    () => [
      { key: 'all', label: t.all, count: totalDevices },
      ...typedGroups.map((item) => ({
        key: item.type,
        label: item.label,
        count: item.quantity,
      })),
    ],
    [t.all, totalDevices, typedGroups]
  );

  const productDescription = useMemo(
    () => String(order?.serviceSummary || order?.workType || order?.work_type || '').trim(),
    [order?.serviceSummary, order?.workType, order?.work_type]
  );

  const deviceRows = useMemo(
    () =>
      acDetails.flatMap((item, itemIndex) => {
        const type = item?.type || `unknown-${itemIndex}`;
        const typeLabel = getAcTypeLabel(type, lang);
        const quantity = Math.max(1, Number(item?.quantity) || 1);
        const itemName = String(item?.name || item?.description || '').trim();
        return Array.from({ length: quantity }, (_, index) => {
          const defaultLabel = `${typeLabel} ${quantity > 1 ? index + 1 : ''}`.trim();
          const label =
            itemName ||
            (productDescription && acDetails.length === 1 && quantity === 1 && index === 0
              ? productDescription
              : defaultLabel);
          return {
            id: `${item?.id || type}-${index + 1}`,
            type,
            typeLabel,
            label,
          };
        });
      }),
    [acDetails, lang, productDescription]
  );

  const visibleRows = useMemo(
    () => (activeType === 'all' ? deviceRows : deviceRows.filter((item) => item.type === activeType)),
    [activeType, deviceRows]
  );

  useEffect(() => {
    setActiveType('all');
  }, [order?.id]);

  if (!deviceRows.length) {
    return (
      <div className="task-mini-panel device-breakdown-panel">
        <span>{title || t.title}</span>
        <strong>{t.empty}</strong>
      </div>
    );
  }

  return (
    <div className="task-mini-panel device-breakdown-panel">
      <div className="device-breakdown-header">
        <div>
          <span>{title || t.title}</span>
          <strong>{totalDevices}</strong>
        </div>
      </div>

      <div className="device-filter-strip">
        {filterOptions.map((option) => (
          <button
            className={`device-filter-pill ${activeType === option.key ? 'active' : ''}`}
            key={`${order?.id || 'order'}-${option.key}`}
            type="button"
            onClick={() => setActiveType(option.key)}
          >
            <span>{option.label}</span>
            <strong>{option.count}</strong>
          </button>
        ))}
      </div>

      <div className="device-breakdown-list">
        {visibleRows.map((item, index) => (
          <article className="device-breakdown-item" key={item.id}>
            <strong>{item.label}</strong>
            <small>
              {t.type}: {item.typeLabel}
            </small>
            <small>
              {t.total}: {totalDevices}
            </small>
            <span>{index + 1}</span>
          </article>
        ))}
      </div>
    </div>
  );
}
