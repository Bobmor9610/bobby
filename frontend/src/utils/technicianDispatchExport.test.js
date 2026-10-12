import {
  buildTechnicianDispatchPdfElement,
  buildTechnicianDispatchPrintDocument,
  buildTechnicianDispatchRows,
  buildWarehouseRows,
} from './technicianDispatchExport';

const order = (id, date, patch = {}) => ({
  id,
  requestNumber: `SO-${id}`,
  serviceCategory: 'split_installation',
  phone: `05000000${id}`,
  mapLink: `https://maps.google.com/?q=${id}`,
  scheduledDate: date,
  city: 'Riyadh',
  district: `District ${id}`,
  status: 'scheduled',
  ...patch,
});

test('builds a concise technician dispatch ordered by installation date', () => {
  const rows = buildTechnicianDispatchRows([
    order(2, '2026-08-25'),
    order(1, '2026-08-24', {
      acDetails: [
        { type: 'split', quantity: 2 },
        { type: 'window', quantity: 1 },
      ],
    }),
  ], 'en');

  expect(rows.map((row) => row.orderNumber)).toEqual(['SO-1', 'SO-2']);
  expect(rows[0]).toMatchObject({
    sequence: 1,
    phone: '050000001',
    installationDate: '2026-08-24',
    mapLink: expect.stringMatching(/^https:\/\//),
    deviceCount: 3,
    deviceTypes: 'Split × 2 • Window × 1',
  });
  expect(rows[0].serviceType).not.toBe('—');
});

test('uses SO ID instead of WO ID in dispatch, warehouse, and PDF exports', () => {
  const sourceOrder = order(1, '2026-08-24', {
    soId: 'SO-659100',
    woId: 'WO-659200',
  });
  const dispatchRows = buildTechnicianDispatchRows([sourceOrder], 'en');
  const warehouseRows = buildWarehouseRows([sourceOrder], 'en');
  const element = buildTechnicianDispatchPdfElement({
    orders: [sourceOrder],
    lang: 'en',
    fileDate: '2026-08-24',
  });

  expect(dispatchRows[0].orderNumber).toBe('SO-659100');
  expect(warehouseRows[0].orderNumber).toBe('SO-659100');
  expect(element.textContent).toContain('SO-659100');
  expect(element.textContent).not.toContain('WO-659200');
});

test('builds the warehouse sheet with an explicit yes or no receipt state', () => {
  const rows = buildWarehouseRows([
    order(1, '2026-08-24', {
      warehouseReceivedAt: '2026-08-23T10:00:00.000Z',
      acDetails: [
        { type: 'split', quantity: 2 },
        { type: 'window', quantity: 1 },
      ],
    }),
    order(2, '2026-08-25'),
  ], 'en');

  expect(rows.map((row) => row.received)).toEqual(['Yes', 'No']);
  expect(rows[0].receivedAt).toBe('2026-08-23 10:00');
  expect(rows[0]).toMatchObject({
    deviceCount: 3,
    deviceTypes: 'Split × 2 • Window × 1',
  });
});

test('builds a visible, in-flow PDF source containing the dispatch data', () => {
  const element = buildTechnicianDispatchPdfElement({
    orders: [order(1, '2026-08-24')],
    lang: 'ar',
    fileDate: '2026-08-23',
  });

  expect(element.style.position).toBe('relative');
  expect(element.style.width).toBe('1060px');
  expect(element.style.maxWidth).toBe('1060px');
  expect(element.textContent).toContain('جدول توجيه مهام الفنيين');
  expect(element.textContent).toContain('SO-1');
  expect(element.textContent).toContain('050000001');
  expect(element.querySelectorAll('tbody tr')).toHaveLength(1);
});

test('builds a native print document with real selectable text instead of a canvas image', () => {
  const html = buildTechnicianDispatchPrintDocument({
    orders: [order(1, '2026-08-24')],
    lang: 'ar',
    fileDate: '2026-08-23',
  });

  expect(html).toContain('جدول توجيه مهام الفنيين');
  expect(html).toContain('SO-1');
  expect(html).toContain('050000001');
  expect(html).toContain('@page { size: A4 landscape;');
  expect(html).not.toContain('<canvas');
  expect(html).not.toContain('<img');
});
