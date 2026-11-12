import { downloadTextPdf } from './downloadTextPdf';
import * as orders from './internalOrders';
import * as dispatch from './technicianDispatchExport';
jest.mock('./downloadTextPdf', () => ({ downloadTextPdf: jest.fn().mockResolvedValue(undefined) }));

const order = { id: 'ORD-41', soId: 'SO-SELECTABLE-41', customerName: 'عميل الاختبار', phone: '0500000041', taskDate: '2026-11-09', status: 'scheduled', technicianName: 'فني الاختبار', city: 'الرياض', serviceSummary: '2 x ZAMIL TDZ24CCXRD - TCZ24CDBCIRD' };
afterEach(() => jest.restoreAllMocks());

test('individual task uses a text installation form with SO identity and equipment', () => {
  expect(typeof orders.buildOrdersPrintDocument).toBe('function');
  const payload = orders.buildOrdersReportPayload([order], 'ar', 'technician-order', '2026-11-09');
  const html = orders.buildOrdersPrintDocument(payload, 'technician-order', 'ar');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect(doc.body.textContent).toContain('SO-SELECTABLE-41');
  expect(doc.body.textContent).toContain('أمر تركيب وتقرير تشغيل');
  expect(doc.body.textContent).toContain('ZAMIL TDZ24CCXRD');
  expect(doc.querySelectorAll('canvas,img')).toHaveLength(0);
  expect(html).toContain('A4 portrait');
});

test('daily and dispatch reports keep selectable text and use landscape pagination', () => {
  expect(typeof orders.buildOrdersPrintDocument).toBe('function');
  expect(typeof dispatch.buildTechnicianDispatchPrintDocument).toBe('function');
  const payload = orders.buildOrdersReportPayload([order, { ...order, id: 'ORD-42', soId: 'SO-SELECTABLE-42' }], 'en', 'end-of-day-report', '2026-11-09');
  for (const html of [orders.buildOrdersPrintDocument(payload, 'end-of-day-report', 'en'), dispatch.buildTechnicianDispatchPrintDocument({ orders: [order], lang: 'ar', fileDate: '2026-11-09' })]) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.body.textContent).toContain('SO-SELECTABLE-41');
    expect(doc.querySelectorAll('canvas,img')).toHaveLength(0);
    expect(html).toContain('landscape');
  }
});

test('PDF export downloads text directly without opening a print window', async () => {
  const open = jest.spyOn(window, 'open').mockImplementation(() => { throw new Error('Popup must not be used'); });
  await orders.exportOrdersReport({ orders: [order], format: 'pdf', scopeLabel: 'technician-order', fileDate: '2026-11-09', lang: 'ar' });
  expect(open).not.toHaveBeenCalled();
  expect(downloadTextPdf).toHaveBeenCalledWith(expect.any(HTMLElement), { filename: 'technician-order-2026-11-09.pdf', orientation: 'portrait' });
  const element = downloadTextPdf.mock.calls[0][0];
  expect(element.textContent).toContain(order.soId);
  expect(element.querySelectorAll('canvas,img')).toHaveLength(0);
});
