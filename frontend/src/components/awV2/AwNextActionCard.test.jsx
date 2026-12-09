import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AwNextActionCard from './AwNextActionCard';
import AwRequestDetail from './AwRequestDetail';
import repository from '../../repositories/awV2Repository';
import useAwStatus from '../../hooks/useAwStatus';

let mockKeyCounter = 0;
jest.mock('../../repositories/awV2Repository', () => ({
  __esModule: true,
  newCommandKey: () => { mockKeyCounter += 1; return `key-${mockKeyCounter}`; },
  default: { collect: jest.fn(), confirm: jest.fn(), reportExecution: jest.fn(), uploadRefundProof: jest.fn(),
    getTechnician: jest.fn(), requestCancellation: jest.fn(), downloadReceipt: jest.fn() },
}));
jest.mock('../../hooks/useAwStatus', () => ({ __esModule: true, default: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;
let container; let root;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const mount = async (node) => act(async () => { root.render(node); await flush(); });
const render = async (request, onChanged = jest.fn(), onReload = jest.fn()) => mount(
  <AwNextActionCard request={request} lang="ar" onChanged={onChanged} onReload={onReload} />);
const type = (el, value) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
const click = (selector) => act(async () => { container.querySelector(selector).click(); await flush(); });
beforeEach(() => {
  jest.clearAllMocks(); mockKeyCounter = 0;
  useAwStatus.mockReturnValue({ awWrites: true, financeWrites: true });
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

const collectRequest = { id: 1, version: 3, status: 'awaiting_payment', nextAction: 'collect_after_decision', grossTotal: '103.50', lines: [] };
const execRequest = { id: 1, version: 4, status: 'ready_to_execute', nextAction: 'report_execution', grossTotal: '103.50',
  lines: [{ id: 11, lineNo: 1, labelAr: 'تمديد نحاس', unitAr: 'متر', orderedQuantity: '10.00' }] };
const netErr = { response: { data: { code: 'NETWORK' } } };

test('waiting for a decision hides the collection button', async () => {
  await render({ ...collectRequest, status: 'pricing_pending', nextAction: 'await_decision' });
  expect(container.textContent).toContain('بانتظار قرار المحاسب');
  expect(container.querySelector('button[data-action="collect"]')).toBeNull();
});

test('cancellation requested with no next action shows the waiting text', async () => {
  await render({ ...collectRequest, nextAction: 'none', cancellationRequestedAt: '2026-12-09T10:00:00Z' });
  expect(container.textContent).toContain('طلبت الإلغاء؛ بانتظار قرار المحاسب');
});

test('collection sends the server amount, one receivedAt and the same key on retry', async () => {
  repository.collect.mockRejectedValueOnce(netErr).mockResolvedValueOnce({ id: 1, status: 'ready_to_execute' });
  await render(collectRequest);
  expect(container.querySelector('.aw2-due').textContent).toBe('103.50 ر.س');
  expect(container.querySelector('input[name="amount"]')).toBeNull();
  expect(container.textContent).toContain('وقت الاستلام من العميل');
  await click('button[data-action="collect"]');
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await click('button[data-action="collect"]');
  expect(repository.collect).toHaveBeenCalledTimes(2);
  const [first, second] = repository.collect.mock.calls;
  expect(first[0]).toBe(1); expect(first[1].amount).toBe('103.50'); expect(first[1].expectedVersion).toBe(3);
  expect(first[1].receivedAt).toMatch(/Z$/);
  expect(second[1]).toEqual(first[1]); expect(second[2]).toBe(first[2]);
});

test('changing the received time makes a new key', async () => {
  repository.collect.mockRejectedValue(netErr);
  await render(collectRequest);
  await click('button[data-action="collect"]');
  const time = container.querySelector('input[name="receivedAt"]');
  const earlier = new Date(Date.now() - 3600000); const p = (n) => String(n).padStart(2, '0');
  await type(time, `${earlier.getFullYear()}-${p(earlier.getMonth() + 1)}-${p(earlier.getDate())}T${p(earlier.getHours())}:${p(earlier.getMinutes())}`);
  await click('button[data-action="collect"]');
  const [first, second] = repository.collect.mock.calls;
  expect(second[2]).not.toBe(first[2]); expect(second[1].receivedAt).not.toBe(first[1].receivedAt);
});

test('409 with current replaces the request and clears the key', async () => {
  const current = { ...collectRequest, version: 4 };
  repository.collect.mockRejectedValueOnce({ response: { status: 409, data: { code: 'AW_VERSION_CONFLICT', current } } }).mockRejectedValueOnce(netErr);
  const onChanged = jest.fn(); const onReload = jest.fn();
  await render(collectRequest, onChanged, onReload);
  await click('button[data-action="collect"]');
  expect(onChanged).toHaveBeenCalledWith(current, 'current'); expect(onReload).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]').textContent).toContain('تغيّر الطلب');
  await click('button[data-action="collect"]');
  expect(repository.collect.mock.calls[1][2]).not.toBe(repository.collect.mock.calls[0][2]);
});

test('key reused reloads; other 4xx clears the key; busy keeps it', async () => {
  const onReload = jest.fn();
  repository.collect.mockRejectedValueOnce({ response: { status: 409, data: { code: 'AW_IDEMPOTENCY_KEY_REUSED' } } })
    .mockRejectedValueOnce({ response: { status: 400, data: { code: 'AW_PAYLOAD_INVALID' } } })
    .mockRejectedValueOnce({ response: { status: 409, data: { code: 'AW_REQUEST_BUSY' } } })
    .mockResolvedValue({ id: 1 });
  await render(collectRequest, jest.fn(), onReload);
  await click('button[data-action="collect"]');
  expect(onReload).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[role="alert"]').textContent).toContain('سُجّل هذا الإجراء من قبل');
  await click('button[data-action="collect"]');
  await click('button[data-action="collect"]');
  await click('button[data-action="collect"]');
  const keys = repository.collect.mock.calls.map((c) => c[2]);
  expect(keys[1]).not.toBe(keys[0]); expect(keys[2]).not.toBe(keys[1]); expect(keys[3]).toBe(keys[2]);
});

test('write buttons need awWrites', async () => {
  useAwStatus.mockReturnValue({ awWrites: false, financeWrites: false });
  await render(collectRequest);
  expect(container.querySelector('button[data-action="collect"]').disabled).toBe(true);
});

test('execution report: shortfall needs a reason; equal quantity does not', async () => {
  repository.reportExecution.mockResolvedValue({ id: 1 });
  await render(execRequest);
  await type(container.querySelector('input[name="executed-11"]'), '7');
  await click('button[data-action="report"]');
  expect(repository.reportExecution).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]').textContent).toContain('سبب');
  await type(container.querySelector('input[name="executed-11"]'), '11');
  await click('button[data-action="report"]');
  expect(repository.reportExecution).not.toHaveBeenCalled();
  await type(container.querySelector('input[name="executed-11"]'), '10');
  await click('button[data-action="report"]');
  expect(repository.reportExecution).toHaveBeenCalledWith(1, { expectedVersion: 4, lines: [{ lineId: 11, executedQuantity: '10' }] }, 'key-1');
});

test('execution report with shortfall sends the reason; inputs are labelled', async () => {
  repository.reportExecution.mockResolvedValue({ id: 1 });
  await render(execRequest);
  expect(container.querySelector('label input[name="executed-11"]')).not.toBeNull();
  await type(container.querySelector('input[name="executed-11"]'), '٧٫٥');
  await type(container.querySelector('input[name="reason-11"]'), 'نقص مواد');
  await click('button[data-action="report"]');
  expect(repository.reportExecution.mock.calls[0][1].lines).toEqual([{ lineId: 11, executedQuantity: '7.5', shortfallReason: 'نقص مواد' }]);
});

const refundRequest = { id: 5, version: 2, status: 'cancellation_pending_refund', nextAction: 'record_refund_proof', grossTotal: '50.00', lines: [],
  refunds: [{ id: 9, version: 6, payer: 'contractor', status: 'approved', amount: '50.00' }] };

test('refund proof sends requestId, file, refund version and one key', async () => {
  repository.uploadRefundProof.mockResolvedValue({});
  await render(refundRequest);
  const file = new File(['x'], 'p.png', { type: 'image/png' });
  const input = container.querySelector('input[type="file"]');
  expect(input.closest('label')).not.toBeNull();
  await act(async () => { Object.defineProperty(input, 'files', { value: [file], configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); await flush(); });
  await click('button[data-action="refund-proof"]');
  expect(repository.uploadRefundProof).toHaveBeenCalledWith(5, 9, file, 6, 'key-1');
});

test('refund proof is disabled without financeWrites', async () => {
  useAwStatus.mockReturnValue({ awWrites: true, financeWrites: false });
  await render(refundRequest);
  const button = container.querySelector('button[data-action="refund-proof"]');
  expect(button.disabled).toBe(true); expect(button.textContent).toBe('رفع الإثبات غير مفعّل حاليًا');
});

describe('detail', () => {
  const detail = { ...collectRequest, requestNumber: 'AW-1', status: 'pricing_pending', nextAction: 'await_decision', cancellationRequestedAt: null,
    lines: [{ id: 1, labelAr: 'عمل خاص', orderedQuantity: '1.00', listUnitPrice: null, customUnitPrice: null, discountStatus: 'none', lineNet: null, lineVat: null, lineGross: null }] };
  test('shows awaiting-price text, status badge and cancellation with a frozen key', async () => {
    repository.getTechnician.mockResolvedValue(detail);
    repository.requestCancellation.mockRejectedValueOnce(netErr).mockResolvedValueOnce({ ...detail, cancellationRequestedAt: 'x' });
    await mount(<AwRequestDetail requestId={1} lang="ar" onBack={jest.fn()} />);
    expect(container.textContent).toContain('بانتظار التسعير');
    expect(container.textContent).not.toContain('0.00 ر.س');
    expect(container.querySelector('.aw2-badge').className).toContain('aw2-state-warn');
    await click('button[data-action="cancel"]');
    expect(repository.requestCancellation).not.toHaveBeenCalled();
    const area = container.querySelector('textarea[name="cancelReason"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, 'العميل ألغى');
      area.dispatchEvent(new Event('input', { bubbles: true })); await flush();
    });
    await click('button[data-action="cancel"]'); await click('button[data-action="cancel"]');
    const [a, b] = repository.requestCancellation.mock.calls;
    expect(a[1]).toEqual({ expectedVersion: 3, reason: 'العميل ألغى' }); expect(b[2]).toBe(a[2]);
  });
  test('receipt button appears only when a receipt exists', async () => {
    repository.downloadReceipt.mockResolvedValue();
    repository.getTechnician.mockResolvedValue({ ...detail, status: 'ready_to_execute', receipt: { id: 4 } });
    await mount(<AwRequestDetail requestId={1} lang="ar" onBack={jest.fn()} />);
    await click('button[data-action="receipt"]');
    expect(repository.downloadReceipt).toHaveBeenCalledWith(1);
  });

  const full = { ...collectRequest, requestNumber: 'AW-2', lines: [{ id: 1, labelAr: 'بند', orderedQuantity: '1.00', listUnitPrice: '90.00', lineNet: '90.00', lineVat: '13.50', lineGross: '103.50' }] };

  test('detail total shows awaiting-price while unpriced', async () => {
    repository.getTechnician.mockResolvedValue(detail);
    await mount(<AwRequestDetail requestId={1} lang="ar" onBack={jest.fn()} />);
    expect(container.querySelector('p strong.aw2-amount').textContent).toBe('بانتظار التسعير');
  });

  test('after a cancellation request the form does not come back and the reason is cleared; receipt is kept', async () => {
    const base = { ...full, status: 'awaiting_payment', cancellationRequestedAt: null, receipt: { id: 4 } };
    repository.getTechnician.mockResolvedValue(base);
    repository.requestCancellation.mockResolvedValue({ id: 1, version: 4, status: 'awaiting_payment', nextAction: null, lines: base.lines });
    await mount(<AwRequestDetail requestId={1} lang="ar" onBack={jest.fn()} />);
    const area = container.querySelector('textarea[name="cancelReason"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, 'العميل ألغى');
      area.dispatchEvent(new Event('input', { bubbles: true })); await flush();
    });
    repository.getTechnician.mockReturnValue(new Promise(() => {}));
    await click('button[data-action="cancel"]');
    expect(container.querySelector('textarea[name="cancelReason"]')).toBeNull();
    expect(container.querySelector('button[data-action="receipt"]')).not.toBeNull();
  });

  test('409 with current: text survives the card remount', async () => {
    const current = { ...full, version: 4 };
    repository.getTechnician.mockResolvedValue(full);
    repository.collect.mockRejectedValueOnce({ response: { status: 409, data: { code: 'AW_VERSION_CONFLICT', current } } });
    await mount(<AwRequestDetail requestId={1} lang="ar" onBack={jest.fn()} />);
    await click('button[data-action="collect"]');
    expect(container.textContent).toContain('تغيّر الطلب');
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  test('key reused: reload shows the recorded-before text', async () => {
    repository.getTechnician.mockResolvedValue(full);
    repository.collect.mockRejectedValueOnce({ response: { status: 409, data: { code: 'AW_IDEMPOTENCY_KEY_REUSED' } } });
    await mount(<AwRequestDetail requestId={1} lang="ar" onBack={jest.fn()} />);
    repository.getTechnician.mockResolvedValue({ ...full, version: 4 });
    await click('button[data-action="collect"]');
    expect(repository.getTechnician).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('سُجّل هذا الإجراء من قبل');
  });

  test('out-of-order loads: the older answer is ignored', async () => {
    let first; let second;
    repository.getTechnician.mockReturnValueOnce(new Promise((r) => { first = r; })).mockReturnValueOnce(new Promise((r) => { second = r; }));
    await mount(<AwRequestDetail requestId={1} lang="ar" onBack={jest.fn()} />);
    await mount(<AwRequestDetail requestId={2} lang="ar" onBack={jest.fn()} />);
    await act(async () => { second({ ...full, id: 2, requestNumber: 'NEW' }); await flush(); });
    await act(async () => { first({ ...full, id: 1, requestNumber: 'OLD' }); await flush(); });
    expect(container.textContent).toContain('NEW'); expect(container.textContent).not.toContain('OLD');
  });

  test('Back during load: a late answer is ignored', async () => {
    let late;
    repository.getTechnician.mockReturnValueOnce(new Promise((r) => { late = r; }));
    await mount(<AwRequestDetail requestId={1} lang="ar" onBack={jest.fn()} />);
    await mount(<div>other</div>);
    await act(async () => { late(full); await flush(); });
    expect(container.textContent).toBe('other');
  });

  test('cancel is disabled while the card command runs', async () => {
    let finish;
    repository.getTechnician.mockResolvedValue(full);
    repository.collect.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    await mount(<AwRequestDetail requestId={1} lang="ar" onBack={jest.fn()} />);
    await click('button[data-action="collect"]');
    expect(container.querySelector('button[data-action="cancel"]').disabled).toBe(true);
    await act(async () => { finish({ ...full }); await flush(); });
  });
});

test('received time defaults to now at submit; an edited time is kept', async () => {
  repository.collect.mockResolvedValue({ id: 1 });
  // Only the synchronous click handler runs under the frozen clock; the scheduler keeps the real one.
  const clickAt = (iso, selector) => act(async () => {
    jest.useFakeTimers({ toFake: ['Date'] }); jest.setSystemTime(new Date(iso));
    try { container.querySelector(selector).click(); } finally { jest.useRealTimers(); }
    await flush();
  });
  await render(collectRequest);
  await clickAt('2026-12-09T10:45:00Z', 'button[data-action="collect"]');
  expect(repository.collect.mock.calls[0][1].receivedAt).toBe('2026-12-09T10:45:00.000Z');
  await render({ ...collectRequest, version: 9 });
  const edited = new Date(Date.now() - 3600000); const p = (n) => String(n).padStart(2, '0');
  await type(container.querySelector('input[name="receivedAt"]'), `${edited.getFullYear()}-${p(edited.getMonth() + 1)}-${p(edited.getDate())}T${p(edited.getHours())}:${p(edited.getMinutes())}`);
  await click('button[data-action="collect"]');
  const sent = new Date(repository.collect.mock.calls[1][1].receivedAt).getTime();
  expect(Math.abs(sent - edited.getTime())).toBeLessThan(60000);
});

test('labels follow the language and a missing refund is explained', async () => {
  await mount(<AwNextActionCard request={{ ...execRequest, lines: [{ ...execRequest.lines[0], labelEn: 'Copper run', unitEn: 'm' }] }} lang="en" />);
  expect(container.textContent).toContain('Copper run (m)');
  await render({ ...refundRequest, refunds: [] });
  expect(container.textContent).toContain('لا يوجد ردّ معتمد');
});
