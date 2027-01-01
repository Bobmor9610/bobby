import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import CustomerPaidOrderPanel from './CustomerPaidOrderPanel';
import apiClient from '../services/api';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
let mockRole = 'customer_service';
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: mockRole } }) }));
jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

global.IS_REACT_ACT_ENVIRONMENT = true;
if (!global.crypto?.getRandomValues) Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto });

// Production id shapes: the orders API answers `ORD-<n>`, the customer-paid-orders API numbers.
const DELIVERY = { id: 'ORD-7', status: 'completed', deliveryDate: '2026-12-20', closurePolicy: 'provider_otp', phone: '0500000000', acType: 'split', acCount: 3 };
const PAID = { id: 'ORD-50', status: 'pending', orderSourceCode: 'customer_paid', source: 'customer_paid', technicianId: '4' };
const read = (over = {}, order = {}) => ({
  order: { id: 50, requestNumber: 'CPO-2027-000001', status: 'pending', technicianId: 4, sourceOrderId: 7, ...order },
  source: { id: 7, requestNumber: 'SO-7' }, request: null, paymentCleared: false, needsPricing: false, customLineProposals: [],
  lines: [{ id: 1, labelAr: 'تركيب سبليت', quantity: '2', unitPrice: '150.00', lineGross: '345.00' }],
  totals: { net: '300.00', vat: '45.00', gross: '345.00' }, ...over,
});

let enabled;
let reads;
let linked;
let host;
let root;
const button = (text) => [...host.querySelectorAll('button')].find((item) => item.textContent === text);
const link = (text) => [...host.querySelectorAll('a')].find((item) => item.textContent === text);
const click = async (element) => { await act(async () => { element.click(); }); };
const mount = async (order, role = 'customer_service') => {
  mockRole = role;
  await act(async () => {
    root.render(<MemoryRouter><CustomerPaidOrderPanel order={order} /></MemoryRouter>);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  enabled = true;
  reads = { 50: read() };
  linked = [];
  apiClient.get.mockImplementation(async (path) => {
    if (path === '/customer-paid-orders/status') return { data: { enabled } };
    if (path === '/customer-paid-orders') return { data: { orders: linked } };
    return { data: reads[path.split('/').pop()] };
  });
  apiClient.post.mockResolvedValue({ data: {} });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

test.each(['accountant', 'technician'])('%s sees nothing and nothing is read', async (role) => {
  await mount(PAID, role);
  expect(host.textContent).toBe('');
  expect(apiClient.get).not.toHaveBeenCalled();
});

describe('completed delivery order', () => {
  test('shows the button to the create page when enabled', async () => {
    await mount(DELIVERY);
    expect(link('طلب تركيب مدفوع').getAttribute('href')).toBe('/customer-service/paid-installation/new?source=ORD-7');
  });

  test('shows nothing when the feature is off', async () => {
    enabled = false;
    await mount(DELIVERY);
    expect(host.textContent).toBe('');
    expect(apiClient.get).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['not completed', { status: 'scheduled' }],
    ['with an installation date', { installationDate: '2026-12-21' }],
    ['not a delivery', { deliveryDate: '' }],
  ])('asks nothing for an order that is %s', async (_name, over) => {
    await mount({ ...DELIVERY, ...over });
    expect(host.textContent).toBe('');
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  test('lists the paid orders of this order from the list-by-source route', async () => {
    linked = [
      { orderId: 51, orderNumber: 'CPO-2027-000002', status: 'canceled', paymentCleared: false, totals: { gross: '57.50' } },
      { orderId: 50, orderNumber: 'CPO-2027-000001', status: 'pending', paymentCleared: false, totals: { gross: '345.00' } },
    ];
    await mount(DELIVERY, 'operations_manager');
    expect(apiClient.get).toHaveBeenCalledWith('/customer-paid-orders', { params: { sourceOrderId: '7' } });
    expect(link('CPO-2027-000001').getAttribute('href')).toBe('/operations-manager/orders/ORD-50');
    expect([...host.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
      'CPO-2027-000002 · 57.50 ر.س · ملغي', 'CPO-2027-000001 · 345.00 ر.س · بانتظار الدفع',
    ]);
  });

  test('says when the list cannot be read', async () => {
    apiClient.get.mockImplementation(async (path) => {
      if (path === '/customer-paid-orders/status') return { data: { enabled: true } };
      throw Object.assign(new Error('x'), { response: { status: 503, data: { message: 'الخدمة غير متاحة مؤقتاً.' } } });
    });
    await mount(DELIVERY);
    expect(host.querySelector('[role="alert"]').textContent).toBe('الخدمة غير متاحة مؤقتاً.');
    expect(link('طلب تركيب مدفوع')).toBeDefined();
  });
});

describe('paid order', () => {
  test('shows «بانتظار الدفع», the quote and the source, and submits', async () => {
    await mount(PAID);
    expect(host.textContent).toContain('بانتظار الدفع');
    expect(host.textContent).toContain('345.00');
    expect(link('SO-7').getAttribute('href')).toBe('/customer-service/orders/ORD-7');
    await click(button('إرسال للدفع'));
    expect(apiClient.post).toHaveBeenCalledWith('/customer-paid-orders/50/submit', {}, { headers: { 'Idempotency-Key': expect.any(String) } });
  });

  test('a retry of a failed submit reuses the key and shows the server message', async () => {
    apiClient.post.mockRejectedValueOnce({ response: { status: 503, data: { message: 'الخدمة غير متاحة مؤقتاً.' } } });
    await mount(PAID);
    await click(button('إرسال للدفع'));
    expect(host.querySelector('[role="alert"]').textContent).toBe('الخدمة غير متاحة مؤقتاً.');
    await click(button('إرسال للدفع'));
    const [first, second] = apiClient.post.mock.calls.map((call) => call[2].headers['Idempotency-Key']);
    expect(second).toBe(first);
  });

  test('offers no submit without a technician', async () => {
    reads = { 50: read({}, { technicianId: null }) };
    await mount({ ...PAID, technicianId: '' });
    expect(button('إرسال للدفع')).toBeUndefined();
    expect(host.textContent).toContain('أسند الطلب إلى فني');
    expect(button('إلغاء الطلب')).toBeDefined();
  });

  test('cancel asks for a reason', async () => {
    await mount(PAID);
    await click(button('إلغاء الطلب'));
    const area = host.querySelector('textarea[name="reason"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, 'العميل تراجع');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(button('تأكيد'));
    expect(apiClient.post).toHaveBeenCalledWith('/customer-paid-orders/50/cancel', { reason: 'العميل تراجع' }, { headers: { 'Idempotency-Key': expect.any(String) } });
  });

  test('confirms the accountant price only while awaiting the customer', async () => {
    reads = { 50: read({ request: { id: 9, requestNumber: 'AWR-1', status: 'awaiting_customer_confirmation', version: 3 } }) };
    await mount(PAID);
    expect(button('إرسال للدفع')).toBeUndefined();
    expect(button('إلغاء الطلب')).toBeUndefined();
    await click(button('تأكيد موافقة العميل على السعر'));
    expect(apiClient.post).toHaveBeenCalledWith('/customer-paid-orders/50/confirm-price', { expectedVersion: 3 }, { headers: { 'Idempotency-Key': expect.any(String) } });
  });

  test.each(['customer_service', 'operations_manager', 'admin'])('a paid request drops «بانتظار الدفع» and %s sees the invoice', async (role) => {
    reads = { 50: read({ paymentCleared: true, invoice: { number: 'INV-77', issueDate: '2026-12-30' },
      request: { id: 9, requestNumber: 'AWR-1', status: 'ready_to_execute', version: 4 } }) };
    await mount(PAID, role);
    expect(host.textContent).not.toContain('بانتظار الدفع');
    expect(host.textContent).toContain('مدفوع');
    expect(host.textContent).toContain('مرجع الفاتورة: INV-77 · 2026-12-30');
    expect(apiClient.get.mock.calls.map((call) => call[0]).filter((path) => !path.startsWith('/customer-paid-orders'))).toEqual([]);
    expect(button('تأكيد موافقة العميل على السعر')).toBeUndefined();
  });

  test('links admins to their own source order page', async () => {
    await mount(PAID, 'admin');
    expect(link('SO-7').getAttribute('href')).toBe('/admin/operations/orders/ORD-7');
  });
});
