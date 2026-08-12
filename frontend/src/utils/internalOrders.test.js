import {
  buildOrdersReportPayload,
  CLOSED_ORDER_STATUSES,
  TERMINAL_ORDER_STATUSES,
  fetchAllOrdersForDateRange,
  getOrderManagerStatusOptions,
  getOrderInstallationDate,
  getOrderExternalStatus,
  getOrderServiceLabel,
  getOrderServiceType,
  getOrderServiceTypeLabel,
  isDeliveryOnlyTaskOrder,
  isDeliveryTaskOrder,
  isOrderCanceledStatus,
  isOrderClosedStatus,
  isOrderTerminalStatus,
  nextStatusFor,
  normalizeOrderStatus,
} from './internalOrders';

describe('order status semantics', () => {
  it.each([
    ['canceled', 'canceled'],
    ['cancelled', 'canceled'],
    [' CANCELLED ', 'canceled'],
    ['Completed', 'completed'],
    [null, ''],
  ])('normalizes %p to %p', (status, expected) => {
    expect(normalizeOrderStatus(status)).toBe(expected);
  });

  it('keeps the canonical closed status list explicit and immutable', () => {
    expect(CLOSED_ORDER_STATUSES).toEqual(['completed', 'canceled']);
    expect(Object.isFrozen(CLOSED_ORDER_STATUSES)).toBe(true);
    expect(isOrderClosedStatus('completed')).toBe(true);
    expect(isOrderClosedStatus('cancelled')).toBe(true);
    expect(isOrderClosedStatus('returned')).toBe(false);
  });

  it('treats return and refund outcomes as terminal without marking them closed', () => {
    expect(TERMINAL_ORDER_STATUSES).toEqual(['completed', 'canceled', 'returned', 'refunded']);
    expect(isOrderTerminalStatus('returned')).toBe(true);
    expect(isOrderTerminalStatus(' Refunded ')).toBe(true);
    expect(isOrderTerminalStatus('scheduled')).toBe(false);
  });

  it('recognizes both cancellation spellings', () => {
    expect(isOrderCanceledStatus('canceled')).toBe(true);
    expect(isOrderCanceledStatus('cancelled')).toBe(true);
    expect(isOrderCanceledStatus('completed')).toBe(false);
  });

  it('does not render a missing external status as the word undefined', () => {
    expect(getOrderExternalStatus({ status: 'pending' })).toBe('');
  });

  it('advances through the operational workflow in a logical sequence', () => {
    expect(nextStatusFor('pending')).toBe('scheduled');
    expect(nextStatusFor('scheduled')).toBe('in_transit');
    expect(nextStatusFor('in_transit')).toBe('completed');
    expect(nextStatusFor('completed')).toBeNull();
  });

  it('offers manager actions that match the current workflow stage', () => {
    expect(getOrderManagerStatusOptions({ status: 'pending' }).map((action) => action.status)).toEqual(['scheduled', 'canceled']);
    expect(getOrderManagerStatusOptions({ status: 'scheduled' }).map((action) => action.status)).toEqual(['in_transit', 'completed', 'canceled']);
    expect(getOrderManagerStatusOptions({ status: 'in_transit' }).map((action) => action.status)).toEqual(['completed', 'canceled']);
    expect(getOrderManagerStatusOptions({ status: 'completed' })).toEqual([]);
  });

  it('adds return-request handling when the order carries return metadata', () => {
    const actions = getOrderManagerStatusOptions({ status: 'pending', hasOpenReturn: true, sourceChannel: 'complaint' }).map((action) => action.status);
    expect(actions).toEqual(['scheduled', 'return_request', 'canceled']);
  });

  it('keeps an explicitly identified installation order from being mislabeled as delivery', () => {
    expect(isDeliveryOnlyTaskOrder({
      deliveryDate: '2026-08-10',
      workType: 'Installation',
    })).toBe(false);
    expect(isDeliveryOnlyTaskOrder({
      deliveryDate: '2026-08-10',
      serviceCategory: 'split_installation',
    })).toBe(false);
    expect(isDeliveryOnlyTaskOrder({
      deliveryDate: '2026-08-10',
      taskDateBasis: 'installation',
    })).toBe(false);
  });

  it('treats a real installation date as the strongest task-type signal', () => {
    const order = {
      deliveryType: 'delivery_only',
      importMeta: { installationDate: '2026-08-12' },
    };

    expect(getOrderInstallationDate(order)).toBe('2026-08-12');
    expect(isDeliveryOnlyTaskOrder(order)).toBe(false);
  });

  it('still recognizes an explicitly delivery-only order without installation evidence', () => {
    expect(isDeliveryOnlyTaskOrder({
      deliveryType: 'delivery_only',
      deliveryDate: '2026-08-10',
      workType: 'Delivery',
    })).toBe(true);
  });

  it('labels a pickup-status order as installation when its task basis says installation', () => {
    const order = {
      externalStatus: 'Ready To Pickup',
      workType: 'Delivery',
      taskDateBasis: 'installation',
      installationDate: '2026-08-10',
      notes: 'Task date basis: installation',
    };

    expect(isDeliveryOnlyTaskOrder(order)).toBe(false);
    expect(getOrderServiceLabel(order, 'ar')).toBe('تركيب');
    expect(getOrderServiceLabel(order, 'en')).toBe('Installation');
  });
});

describe('bounded report order reads', () => {
  it('uses capped cursor pages and never requests an unused exact total', async () => {
    const calls = [];
    const responses = [
      { data: { orders: [{ id: 1 }], hasMore: true, nextCursor: 'next' } },
      { data: { orders: [{ id: 2 }], hasMore: false, nextCursor: null } },
    ];
    const operationsService = {
      getOrders: async (params) => {
        calls.push(params);
        return responses.shift();
      },
    };

    await expect(fetchAllOrdersForDateRange(operationsService, {
      dateFrom: '2026-08-10',
      dateTo: '2026-08-16',
      pageSize: 200,
    })).resolves.toEqual([{ id: 1 }, { id: 2 }]);
    expect(calls.map(({ page, pageSize, cursor, includeTotal }) => ({ page, pageSize, cursor, includeTotal }))).toEqual([
      { page: 1, pageSize: 100, cursor: undefined, includeTotal: false },
      { page: 2, pageSize: 100, cursor: 'next', includeTotal: false },
    ]);
  });
});

describe('order service type semantics', () => {
  it('keeps installation evidence authoritative over a delivered provider status', () => {
    const order = {
      installationDate: '2026-08-11',
      externalStatus: 'Delivered',
      workType: 'Delivery',
      serviceSummary: '2x Split AC',
    };

    expect(getOrderServiceType(order)).toBe('installation');
    expect(getOrderServiceTypeLabel(order, 'ar')).toBe('تركيب');
    expect(isDeliveryTaskOrder(order)).toBe(false);
  });

  it.each([
    [{ taskDateBasis: 'delivery', serviceSummary: 'Split AC' }, 'delivery', 'توصيل'],
    [{ taskDateBasis: 'pickup', serviceSummary: 'Window AC' }, 'pickup', 'استلام'],
    [{ workType: 'Installation', serviceSummary: 'Cassette AC' }, 'installation', 'تركيب'],
    [{ serviceSummary: '2x Split AC' }, 'unknown', 'غير محدد'],
  ])('resolves %# without treating device descriptions as a service type', (order, key, arabicLabel) => {
    expect(getOrderServiceType(order)).toBe(key);
    expect(getOrderServiceTypeLabel(order, 'ar')).toBe(arabicLabel);
  });

  it('exports service type separately from delivery type and service summary', () => {
    const payload = buildOrdersReportPayload(
      [{
        id: 'ord-1',
        status: 'scheduled',
        taskDateBasis: 'installation',
        deliveryType: 'standard',
        serviceSummary: '2x Split AC',
      }],
      'ar',
      'daily-tasks',
      '2026-08-11'
    );
    const serviceTypeIndex = payload.excelHeader.indexOf('نوع الخدمة');
    const deliveryTypeIndex = payload.excelHeader.indexOf('نوع التوصيل');
    const summaryIndex = payload.excelHeader.indexOf('ملخص الخدمة');

    expect(payload.excelRows[0]).toHaveLength(payload.excelHeader.length);
    expect(payload.excelRows[0][serviceTypeIndex]).toBe('تركيب');
    expect(payload.excelRows[0][deliveryTypeIndex]).toBe('توصيل عادي');
    expect(payload.excelRows[0][summaryIndex]).toBe('2x Split AC');
  });

  it('exports internal external and display statuses as separate values', () => {
    const payload = buildOrdersReportPayload(
      [{
        id: 'ord-status',
        status: 'scheduled',
        externalStatus: 'Ready To Pickup',
        returnPhase: 'open',
        returnDeadline: '2026-08-15',
      }],
      'en',
      'technician-all',
      '2026-08-12'
    );
    const row = payload.excelRows[0];

    expect(row[payload.excelHeader.indexOf('Internal Status')]).toBe('scheduled');
    expect(row[payload.excelHeader.indexOf('External Status')]).toBe('Ready To Pickup');
    expect(row[payload.excelHeader.indexOf('Display Status')]).toBe('Return request');
    expect(row[payload.excelHeader.indexOf('Status')]).toBe('Return request');
    expect(row[payload.excelHeader.indexOf('Return Phase')]).toBe('open');
    expect(row[payload.excelHeader.indexOf('Return Deadline')]).toBe('2026-08-15');
  });
});
