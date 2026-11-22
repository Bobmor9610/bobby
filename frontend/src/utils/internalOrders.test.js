import * as internalOrders from './internalOrders';
import {
  CLOSED_ORDER_STATUSES,
  TERMINAL_ORDER_STATUSES,
  buildOrdersReportPayload,
  getOrderDisplayStatus,
  getDetailedOrderDevices,
  getOrderExternalStatus,
  getOrderManagerStatusOptions,
  getOrderReportReference,
  getOrderServiceType,
  getOrderServiceTypeLabel,
  isDeliveryTaskOrder,
  isOrderCanceledStatus,
  isOrderClosedStatus,
  isOrderTerminalStatus,
  nextStatusFor,
  normalizeOrderStatus,
} from './internalOrders';

test('uses SO ID as the only visible order identity in Excel and PDF reports', () => {
  const order = {
    id: 41,
    requestNumber: 'REQUEST-41',
    soId: 'SO-659100',
    woId: 'WO-659200',
    customerName: 'Regional customer',
    status: 'scheduled',
  };
  const payload = buildOrdersReportPayload([order], 'en', 'all-orders', '2026-08-28');
  const element = internalOrders.buildOrdersPdfElement({
    orders: [order],
    lang: 'en',
    scopeLabel: 'all-orders',
    fileDate: '2026-08-28',
  });

  expect(getOrderReportReference(order)).toBe('SO-659100');
  expect(payload.excelHeader[0]).toBe('SO ID');
  expect(payload.excelHeader).not.toContain('WO ID');
  expect(payload.excelHeader).not.toContain('Reference');
  expect(payload.excelRows[0][0]).toBe('SO-659100');
  expect(payload.excelRows[0]).not.toContain('WO-659200');
  expect(element.textContent).toContain('SO-659100');
  expect(element.textContent).not.toContain('WO-659200');
});

test('keeps device model, inferred tonnage, and quantity in the individual task form', () => {
  expect(getDetailedOrderDevices({ serviceSummary: '2 x ZAMIL TDZ24CCXRD - TCZ24CDBCIRD\n1 x ZAMIL 18000 BTU Window' })).toEqual([
    { name: 'ZAMIL TDZ24CCXRD - TCZ24CDBCIRD', tons: 2, quantity: 2 },
    { name: 'ZAMIL 18000 BTU Window', tons: 1.5, quantity: 1 },
  ]);

  const element = internalOrders.buildSingleOrderInstallationElement({
    requestNumber: 'SO-55', serviceSummary: '2 x ZAMIL TDZ24CCXRD - TCZ24CDBCIRD', status: 'scheduled',
  }, 'ar');
  expect(element.textContent).toContain('اسم الجهاز / الموديل');
  expect(element.textContent).toContain('ZAMIL TDZ24CCXRD - TCZ24CDBCIRD');
  expect(element.textContent).toContain('2 طن');
  expect(element.textContent).toContain('2');
});

test('builds the single-order installation and commissioning form with selectable source text', () => {
  expect(typeof internalOrders.buildOrdersPdfElement).toBe('function');

  const element = internalOrders.buildOrdersPdfElement({
    orders: [{
      id: 'ord-41',
      requestNumber: 'SO-41',
      customerName: 'Regional customer',
      phone: '0500000041',
      status: 'scheduled',
      scheduledDate: '2026-08-24',
      city: 'Riyadh',
      serviceSummary: '1 x Window AC',
    }],
    lang: 'en',
    scopeLabel: 'technician-order',
    fileDate: '2026-08-24',
    reportTitle: 'Technician order details',
  });

  expect(element.style.position).toBe('relative');
  expect(element.style.width).toBe('1060px');
  expect(element.style.maxWidth).toBe('1060px');
  expect(element.textContent).toContain('SO-41');
  expect(element.textContent).toContain('Regional customer');

  const singleOrderElement = internalOrders.buildSingleOrderInstallationElement({
    id: 'ord-41', requestNumber: 'SO-41', customerName: 'Regional customer', phone: '0500000041',
    status: 'scheduled', scheduledDate: '2026-08-24', city: 'Riyadh', technicianName: 'Field tech',
    serviceSummary: '1 x Window AC',
  }, 'en');
  expect(singleOrderElement.textContent).toContain('Installation Order / Commissioning Report');
  expect(singleOrderElement.textContent).toContain('Operation / Performance Check');
  expect(singleOrderElement.textContent).toContain('Acknowledgement and Sign-off');
  expect(singleOrderElement.textContent).toContain('SO-41');
  expect(singleOrderElement.querySelectorAll('canvas,img')).toHaveLength(0);
});

describe('order status semantics', () => {
  it('falls back to the internal status label when no external status exists', () => {
    const order = { status: 'pending' };

    expect(getOrderExternalStatus(order)).toBe('');
    expect(getOrderDisplayStatus(order, 'ar')).toBe('طلب جديد');
    expect(getOrderDisplayStatus(order, 'en')).toBe('New request');
  });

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

  it('exports device details as an aggregated type and quantity breakdown', () => {
    const payload = buildOrdersReportPayload(
      [{
        id: 'ord-devices',
        status: 'scheduled',
        acDetails: [
          { type: 'split', quantity: 2 },
          { type: 'window', quantity: 1 },
        ],
      }],
      'en',
      'all-orders',
      '2026-08-28'
    );
    const countIndex = payload.excelHeader.indexOf('Device Count');
    const detailsIndex = payload.excelHeader.indexOf('Device Details');

    expect(payload.excelRows[0][countIndex]).toBe(3);
    expect(payload.excelRows[0][detailsIndex]).toBe('Split × 2 • Window × 1');
  });
});

test('internal appointment and exports follow the local date after rescheduling, while provider dates stay authoritative', () => {
  const order = { closurePolicy: 'internal_direct', scheduledDate: '2026-11-17', taskDate: '2026-11-13', installationDate: '2026-11-13', notes: 'Installation date: 2026-11-13' };
  expect(internalOrders.getOrderTaskDate(order)).toBe('2026-11-17');
  expect(internalOrders.getOrderInstallationDate(order)).toBe('2026-11-17');
  expect(internalOrders.getOrderTaskDate({ ...order, closurePolicy: 'provider_otp' })).toBe('2026-11-13');
  expect(internalOrders.getOrderInstallationDate({ ...order, closurePolicy: 'provider_otp' })).toBe('2026-11-13');
});


test('exports textual addresses, source and slots and translates suspended status', () => {
  const order = { id: 91, soId: 'SO-91', status: 'suspended', city: 'Dammam', addressText: 'Synthetic street', sourceChannel: 'customer_service', scheduledDate: '2026-11-14', scheduledTime: '09:00', preferredDate: '2026-11-15', preferredTime: '10:00', acCount: 2 };
  const payload = buildOrdersReportPayload([order], 'en', 'end-of-day-report', '2026-11-14');
  const cell = label => payload.excelRows[0][payload.excelHeader.indexOf(label)];
  expect(cell('Address')).toContain('Synthetic street');
  expect(typeof cell('Address')).toBe('string');
  expect(cell('Order Source')).toBe('Manual - customer service');
  expect(cell('Scheduled Slot')).toContain('Nov 14, 2026');
  expect(cell('Preferred Slot')).toContain('Nov 15, 2026');
  expect(getOrderDisplayStatus(order, 'ar')).toBe('معلق');
  expect(getOrderDisplayStatus(order, 'en')).toBe('Suspended');
  const element = internalOrders.buildOrdersPdfElement({ orders: [order], lang: 'ar', fileDate: '2026-11-14' });
  expect(element.textContent).toContain('معلق');
  expect(element.textContent).not.toContain('[object Object]');
});

test('uses Riyadh calendar days for returns and the selected report date for historical exports', () => {
  const order = { id: 92, soId: 'SO-92', status: 'return_request', returnPhase: 'open', returnDeadline: '2026-11-13', acCount: 1 };
  expect(internalOrders.getOrderReturnDaysRemaining(order, new Date('2026-11-13T22:00:00Z'))).toBe(-1);
  expect(internalOrders.formatOrderReturnSlaLabel(order, 'en', new Date('2026-11-14T08:00:00Z'))).toBe('Overdue by 1d');
  const payload = buildOrdersReportPayload([order], 'en', 'end-of-day-report', '2026-11-14');
  expect(payload.excelRows[0][payload.excelHeader.indexOf('Return SLA')]).toBe('Overdue by 1d');
  const pdf = internalOrders.buildOrdersPdfElement({ orders: [order], lang: 'en', fileDate: '2026-11-14' });
  expect(pdf.textContent).toContain('Overdue by 1d');
});

test('labels the entire weekly export period while retaining original order dates', () => {
  const order = { id: 93, soId: 'SO-93', status: 'return_request', returnPhase: 'open', returnDeadline: '2026-11-13', scheduledDate: '2026-11-10', acCount: 2 };
  const payload = buildOrdersReportPayload([order], 'en', 'weekly-tasks', '2026-11-09', undefined, '2026-11-15');
  expect(payload.periodLabel).toBe('2026-11-09 → 2026-11-15');
  expect(payload.filePeriod).toBe('2026-11-09_2026-11-15');
  expect(payload.excelRows[0][payload.excelHeader.indexOf('Return SLA')]).toBe('Overdue by 2d');
  expect(payload.sortedOrders[0].scheduledDate).toBe('2026-11-10');
  const pdf = internalOrders.buildOrdersPdfElement({ orders: [order], lang: 'en', scopeLabel: 'weekly-tasks', fileDate: '2026-11-09', fileDateTo: '2026-11-15' });
  expect(pdf.textContent).toContain('2026-11-09 → 2026-11-15');
  expect(pdf.textContent).toContain('Overdue by 2d');
  const day = buildOrdersReportPayload([order], 'en', 'daily-tasks', '2026-11-14');
  expect(day.periodLabel).toBe('2026-11-14');
  expect(day.filePeriod).toBe('2026-11-14');
});
