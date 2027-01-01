import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import CustomerPaidOrderCreate from './CustomerPaidOrderCreate';
import apiClient from '../services/api';
import coreRepository from '../repositories/coreRepository';
import awCatalog from '../repositories/additionalWorksRepository';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'customer_service' } }) }));
jest.mock('../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { operations: { getOrderById: jest.fn() } } }));
jest.mock('../repositories/additionalWorksRepository', () => ({ __esModule: true, default: { catalog: jest.fn() } }));

global.IS_REACT_ACT_ENVIRONMENT = true;
if (!global.crypto?.getRandomValues) Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto });

// The orders API answers `ORD-<n>`; the customer-paid-orders API takes and returns numbers.
const SOURCE = { id: 'ORD-7', requestNumber: 'SO-7', status: 'completed', deliveryDate: '2026-12-20', acType: 'split', acCount: 2,
  customerName: 'سالم', phone: '0500000000', secondaryPhone: '', city: 'الدمام', district: 'الفيصلية', addressText: 'شارع 1', mapLink: 'https://maps.example/x' };
const item = (id, kind, acType, price, labelAr) => ({ id, kind, acType, referenceUnitPrice: price, labelAr, status: 'active', quantityKind: 'integer', maxQuantity: 10 });
const CATALOG = { vatRate: 0.15, items: [item(1, 'installation', 'split', 150, 'تركيب سبليت'), item(2, 'installation', 'window', 100, 'تركيب شباك'), item(3, 'extra', null, 33.33, 'نحاس إضافي')] };

let host;
let root;
let location;
function Where() { location = useLocation(); return null; }
const SOON = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
const button = (text) => [...host.querySelectorAll('button')].find((el) => el.textContent === text);
const field = (name) => host.querySelector(`[name="${name}"]`);
const click = async (element) => { await act(async () => { element.click(); }); };
const type = async (name, value) => {
  const element = field(name);
  const proto = { SELECT: HTMLSelectElement, TEXTAREA: HTMLTextAreaElement }[element.tagName] || HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(element, value);
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
};
const save = () => click(button('حفظ الطلب'));
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((el) => el.textContent).join(' ');
const total = () => host.querySelector('[data-testid="cpo-total"]').textContent;
const mount = async (search = '?source=ORD-7') => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[`/customer-service/paid-installation/new${search}`]}><Where />
      <Routes><Route path="/customer-service/paid-installation/new" element={<CustomerPaidOrderCreate />} />
        <Route path="*" element={null} /></Routes></MemoryRouter>);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};
const fill = async () => {
  await type('preferredDate', SOON);
  await type('line-0-item', '1');
  await type('line-0-quantity', '2');
};

beforeEach(() => {
  jest.clearAllMocks();
  apiClient.get.mockResolvedValue({ data: { enabled: true } });
  apiClient.post.mockResolvedValue({ data: { orderId: 50, requestNumber: 'CPO-1' } });
  coreRepository.operations.getOrderById.mockResolvedValue(SOURCE);
  awCatalog.catalog.mockResolvedValue(CATALOG);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

test('prefills the customer from the source and offers only its AC type for installation', async () => {
  await mount();
  expect(field('name').value).toBe('سالم');
  expect([...host.querySelectorAll('a')].find((a) => a.textContent === 'العودة إلى الطلب').getAttribute('href')).toBe('/customer-service/orders/ORD-7');
  expect(field('phone').value).toBe('0500000000');
  expect(field('address').value).toBe('شارع 1');
  expect(field('district').value).toBe('الفيصلية');
  expect(field('mapLink').value).toBe('https://maps.example/x');
  const options = [...field('line-0-item').options].map((option) => option.textContent).join('|');
  expect(options).toContain('تركيب سبليت');
  expect(options).toContain('نحاس إضافي');
  expect(options).not.toContain('تركيب شباك');
});

test('caps the installation quantity at the delivered count', async () => {
  await mount();
  await fill();
  expect(field('line-0-quantity').getAttribute('max')).toBe('2');
  await type('line-0-quantity', '3');
  await save();
  expect(alerts()).toContain('المسلمة');
  expect(apiClient.post).not.toHaveBeenCalled();
});

test('shows a live total with VAT and requires a reason for a discount or a custom line', async () => {
  await mount();
  await fill();
  expect(total()).toContain('345.00');
  await type('line-0-discount', '100');
  expect(total()).toContain('230.00');
  await save();
  expect(alerts()).toContain('سبب');
  await type('line-0-reason', 'خصم متفق عليه');
  await click(button('بند غير موجود في القائمة'));
  await type('line-1-label', 'كرسي خارجي');
  await type('line-1-quantity', '1');
  await type('line-1-price', '50');
  await save();
  expect(alerts()).toContain('سبب');
  expect(apiClient.post).not.toHaveBeenCalled();
  await type('line-1-reason', 'طلب العميل');
  expect(total()).toContain('287.50');
  await save();
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(apiClient.post.mock.calls[0][1]).toEqual({
    sourceOrderId: 7, buyerKind: 'individual', preferredDate: SOON,
    customer: { name: 'سالم', phone: '0500000000', city: 'الدمام', district: 'الفيصلية', address: 'شارع 1', mapLink: 'https://maps.example/x' },
    lines: [
      { catalogItemId: 1, quantity: '2', discountRequested: '100.00', discountReason: 'خصم متفق عليه' },
      { customLabel: 'كرسي خارجي', quantity: '1', unitPrice: '50.00', reason: 'طلب العميل' },
    ],
  });
  expect(location.pathname).toBe('/customer-service/orders/ORD-50');
});

test('reuses the idempotency key on retry and takes a new one after an edit', async () => {
  apiClient.post.mockRejectedValueOnce({ message: 'Network Error' }).mockRejectedValueOnce({ response: { status: 409, data: { message: 'الطلب قيد التحديث الآن.' } } });
  await mount();
  await fill();
  await save();
  expect(alerts()).toContain('تعذر');
  await save();
  expect(alerts()).toContain('الطلب قيد التحديث الآن.');
  await type('line-0-quantity', '1');
  await save();
  const keys = apiClient.post.mock.calls.map((call) => call[2].headers['Idempotency-Key']);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
  expect(apiClient.post.mock.calls[0][0]).toBe('/customer-paid-orders');
});

test('creates from scratch without a source or a cap', async () => {
  await mount('');
  expect(coreRepository.operations.getOrderById).not.toHaveBeenCalled();
  expect(field('name').value).toBe('');
  expect([...field('line-0-item').options].map((option) => option.textContent).join('|')).toContain('تركيب شباك');
});

test('refuses a source that is not a completed delivery', async () => {
  coreRepository.operations.getOrderById.mockResolvedValue({ ...SOURCE, status: 'scheduled' });
  await mount();
  expect(button('حفظ الطلب')).toBeUndefined();
  expect(alerts()).toContain('توصيل');
});

test('shows that the feature is off', async () => {
  apiClient.get.mockResolvedValue({ data: { enabled: false } });
  await mount();
  expect(button('حفظ الطلب')).toBeUndefined();
  expect(host.textContent).toContain('غير مفعّل');
});
