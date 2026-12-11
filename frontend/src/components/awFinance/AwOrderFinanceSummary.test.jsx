import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AwOrderFinanceSummary from './AwOrderFinanceSummary';
import repository from '../../repositories/awV2Repository';
import useAwStatus from '../../hooks/useAwStatus';

jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../repositories/awV2Repository', () => ({ __esModule: true, default: { orderSummary: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

const flush = () => new Promise((r) => setTimeout(r, 0));
const ON = { loading: false, awHttp: true, awWrites: true };
const item = (extra = {}) => ({ requestNumber: 'AWR-2026-000004', status: 'ready_to_execute', buyerKind: 'individual', grossTotal: '115.00', paymentState: 'paid', ...extra });
let container; let root;
const render = (props = {}) => act(async () => { root.render(<AwOrderFinanceSummary orderId="41" lang="ar" {...props} />); await flush(); });
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('shows the request number, status and payment state text when both flags are on', async () => {
  useAwStatus.mockReturnValue(ON);
  repository.orderSummary.mockResolvedValue({ items: [item()] });
  await render();
  expect(repository.orderSummary).toHaveBeenCalledWith('41');
  expect(container.textContent).toContain('AWR-2026-000004');
  expect(container.textContent).toContain('جاهز للتنفيذ');
  expect(container.textContent).toContain('مدفوع');
  expect(container.textContent).toContain('115.00 ر.س');
  expect(container.querySelector('section').getAttribute('aria-label')).toBeTruthy();
});

test('it asks the status hook only when enabled and renders nothing, with no read, unless awHttp and awWrites are both on', async () => {
  repository.orderSummary.mockResolvedValue({ items: [item()] });
  for (const flags of [{ awHttp: false, awWrites: true }, { awHttp: true, awWrites: false }, { awHttp: false, awWrites: false }, { loading: true, awHttp: true, awWrites: true }]) {
    useAwStatus.mockReturnValue({ loading: false, ...flags });
    await render();
    expect(container.innerHTML).toBe('');
  }
  expect(repository.orderSummary).not.toHaveBeenCalled();
  useAwStatus.mockReturnValue(ON);
  await render({ enabled: false });
  expect(useAwStatus).toHaveBeenLastCalledWith({ enabled: false });
});

test('renders nothing when the order has no requests, or when the read fails', async () => {
  useAwStatus.mockReturnValue(ON);
  repository.orderSummary.mockResolvedValueOnce({ items: [] });
  await render();
  expect(container.innerHTML).toBe('');
  repository.orderSummary.mockRejectedValueOnce(new Error('503'));
  await render({ orderId: '42' });
  expect(container.innerHTML).toBe('');
});

test('a company buyer whose price is locked is shown as approved by the company, never as paid', async () => {
  useAwStatus.mockReturnValue(ON);
  repository.orderSummary.mockResolvedValue({ items: [item({ buyerKind: 'company', paymentState: 'paid' })] });
  await render();
  expect(container.textContent).toContain('معتمد من الشركة');
  expect(container.textContent).not.toContain('مدفوع');
});

test('an unknown payment state is not guessed', async () => {
  useAwStatus.mockReturnValue(ON);
  repository.orderSummary.mockResolvedValue({ items: [item({ paymentState: 'something_new' })] });
  await render();
  expect(container.textContent).toContain('حالة الدفع غير معروفة');
});

test('no bank data is rendered', async () => {
  useAwStatus.mockReturnValue(ON);
  repository.orderSummary.mockResolvedValue({ items: [item({ iban: 'SA0000', bankReference: 'BR-1' })] });
  await render();
  expect(container.textContent).not.toMatch(/SA0000|BR-1/);
});

test('a company request whose price is not locked yet awaits the company, not payment', async () => {
  useAwStatus.mockReturnValue(ON);
  repository.orderSummary.mockResolvedValue({ items: [item({ buyerKind: 'company', paymentState: 'awaiting', status: 'awaiting_company_approval' })] });
  await render();
  expect(container.textContent).toContain('بانتظار اعتماد الشركة');
  expect(container.textContent).not.toContain('بانتظار الدفع');
});

test('paymentState company_approved reads «معتمد من الشركة» and an individual paid state reads «مدفوع»', async () => {
  useAwStatus.mockReturnValue(ON);
  repository.orderSummary.mockResolvedValue({ items: [item({ buyerKind: 'company', paymentState: 'company_approved' })] });
  await render();
  expect(container.textContent).toContain('معتمد من الشركة');
  expect(container.textContent).not.toContain('حالة الدفع غير معروفة');
  expect(container.textContent).not.toContain('مدفوع');
  repository.orderSummary.mockResolvedValue({ items: [item({ buyerKind: 'individual', paymentState: 'paid' })] });
  await render({ orderId: '42' });
  expect(container.textContent).toContain('مدفوع');
  expect(container.textContent).not.toContain('معتمد من الشركة');
});
