import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import OrderControlCenter from './OrderControlCenter';

let host;
let root;
window.IS_REACT_ACT_ENVIRONMENT = true;

const setValue = (element, value) => act(() => {
  const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
});

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('renders only server-provided capabilities and submits the observed version with dual confirmation', async () => {
  const executeCommand = jest.fn(async () => ({ order: { id: 'ORD-42', controlVersion: 4 } }));
  const refreshOrder = jest.fn(async () => ({
    id: 'ORD-42', requestNumber: 'SO-42', controlVersion: 4,
    orderControl: { capabilities: ['order.correct_references'], confirmationReference: 'SO-42' },
  }));
  const refreshed = [];
  await act(async () => root.render(
    <OrderControlCenter
      capabilities={['order.cancel', 'order.correct_references']}
      executeCommand={executeCommand}
      lang="ar"
      onOrderRefreshed={(order) => refreshed.push(order)}
      order={{ id: 'ORD-42', numericId: 42, requestNumber: 'Wrong fallback', controlVersion: 3, status: 'scheduled', orderControl: { confirmationReference: 'SO-42' } }}
      refreshOrder={refreshOrder}
    />
  ));

  expect(host.textContent).toContain('إلغاء الطلب');
  expect(host.textContent).toContain('تصحيح المراجع');
  expect(host.textContent).not.toContain('اعتماد الإثبات');
  expect(host.textContent).not.toContain('أرشفة');

  const cancelAction = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('إلغاء الطلب'));
  act(() => cancelAction.click());
  const confirmButton = host.querySelector('[data-order-control-confirm]');
  expect(confirmButton.disabled).toBe(true);
  setValue(host.querySelector('[name="reason"]'), 'اعتماد إلغاء الطلب بناء على طلب العميل');
  setValue(host.querySelector('[name="confirmationReference"]'), 'SO-42');
  expect(confirmButton.disabled).toBe(false);
  await act(async () => confirmButton.click());

  expect(executeCommand).toHaveBeenCalledWith('ORD-42', {
    action: 'order.cancel',
    reason: 'اعتماد إلغاء الطلب بناء على طلب العميل',
    confirmationReference: 'SO-42',
    expectedVersion: 3,
    payload: {},
  });
  expect(refreshOrder).toHaveBeenCalledWith('ORD-42');
  expect(refreshed).toHaveLength(1);
  expect(host.textContent).toContain('تصحيح المراجع');
  expect(host.textContent).not.toContain('إلغاء الطلب');
});

it('shows a stale-version recovery state and refreshes before allowing another command', async () => {
  const conflict = Object.assign(new Error('conflict'), {
    response: { status: 409, data: { code: 'ORDER_CONTROL_VERSION_CONFLICT', controlVersion: 7 } },
  });
  const executeCommand = jest.fn(async () => { throw conflict; });
  const freshOrder = {
    id: 'ORD-42', requestNumber: 'SO-42', controlVersion: 7,
    orderControl: { capabilities: ['order.cancel'], confirmationReference: 'SO-42' },
  };
  const refreshOrder = jest.fn(async () => freshOrder);
  const refreshed = [];
  await act(async () => root.render(
    <OrderControlCenter
      capabilities={['order.cancel']}
      executeCommand={executeCommand}
      lang="ar"
      onOrderRefreshed={(order) => refreshed.push(order)}
      order={{ id: 'ORD-42', requestNumber: 'Wrong fallback', controlVersion: 3, orderControl: { confirmationReference: 'SO-42' } }}
      refreshOrder={refreshOrder}
    />
  ));
  act(() => Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('إلغاء الطلب')).click());
  setValue(host.querySelector('[name="reason"]'), 'اعتماد إلغاء الطلب بعد مراجعة الإدارة');
  setValue(host.querySelector('[name="confirmationReference"]'), 'SO-42');
  await act(async () => host.querySelector('[data-order-control-confirm]').click());

  expect(host.querySelector('[role="alert"]').textContent).toContain('تم تعديل الطلب في جلسة أخرى');
  expect(Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('إلغاء الطلب')).disabled).toBe(true);
  const refreshButton = Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('تحديث الطلب'));
  await act(async () => refreshButton.click());
  expect(refreshOrder).toHaveBeenCalledWith('ORD-42');
  expect(refreshed).toEqual([freshOrder]);
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('إلغاء الطلب')).disabled).toBe(false);
});

it('closes an idle command dialog with Escape without executing it', async () => {
  const executeCommand = jest.fn();
  await act(async () => root.render(
    <OrderControlCenter
      capabilities={['order.cancel']}
      executeCommand={executeCommand}
      lang="en"
      order={{ id: 'ORD-42', controlVersion: 3, orderControl: { confirmationReference: 'SO-42' } }}
      refreshOrder={jest.fn()}
    />
  ));
  act(() => Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Cancel order')).click());
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(executeCommand).not.toHaveBeenCalled();
});

it('sends only changed core fields and requires a real change', async () => {
  const executeCommand = jest.fn(async () => ({}));
  const refreshOrder = jest.fn(async () => ({
    id: 'ORD-42', controlVersion: 6,
    orderControl: { capabilities: ['order.edit_core'], confirmationReference: 'SO-42' },
  }));
  await act(async () => root.render(
    <OrderControlCenter
      capabilities={['order.edit_core']}
      executeCommand={executeCommand}
      lang="en"
      order={{
        id: 'ORD-42', requestNumber: 'SO-42', customerName: 'Original customer', phone: '0500000000',
        city: 'Riyadh', district: '', mapLink: '', acType: 'split', acCount: 2, priority: 'normal', controlVersion: 5,
        orderControl: { confirmationReference: 'SO-42' },
      }}
      refreshOrder={refreshOrder}
    />
  ));
  act(() => Array.from(host.querySelectorAll('button')).find((button) => button.textContent.includes('Edit core details')).click());
  setValue(host.querySelector('[name="reason"]'), 'Correcting the verified customer city');
  setValue(host.querySelector('[name="confirmationReference"]'), 'SO-42');
  expect(host.querySelector('[data-order-control-confirm]').disabled).toBe(true);

  setValue(host.querySelector('[name="city"]'), 'Jeddah');
  expect(host.querySelector('[data-order-control-confirm]').disabled).toBe(false);
  await act(async () => host.querySelector('[data-order-control-confirm]').click());

  expect(executeCommand).toHaveBeenCalledWith('ORD-42', expect.objectContaining({
    action: 'order.edit_core',
    expectedVersion: 5,
    payload: { city: 'Jeddah' },
  }));
});


it('uses a reason choice for owner assignment and preserves its audit text', async () => {
  const executeCommand = jest.fn(async () => ({}));
  const order = { id: 'ORD-42', requestNumber: 'SO-42', controlVersion: 3, status: 'pending' };
  await act(async () => root.render(<OrderControlCenter
    capabilities={['order.assign']} executeCommand={executeCommand} lang="en" order={order}
    loadReferenceData={async () => ({ technicians: [{ id: '38', name: 'Western team', assignmentEligible: true }] })}
    refreshOrder={async () => ({ ...order, technicianId: 38 })}
  />));
  await act(async () => Array.from(host.querySelectorAll('button')).find(button => button.textContent.includes('Assign order')).click());
  const reason = host.querySelector('select[name="reason"]');
  expect(reason).toBeTruthy();
  expect(host.querySelector('textarea[name="reason"]')).toBeNull();
  const team = host.querySelector('select:not([name="reason"])');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(team, '38');
    team.dispatchEvent(new Event('change', { bubbles: true }));
  });
  setValue(host.querySelector('[name="confirmationReference"]'), 'SO-42');
  expect(host.querySelector('[data-order-control-confirm]').disabled).toBe(true);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(reason, 'موازنة الأحمال بين فرق العمل');
    reason.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => host.querySelector('[data-order-control-confirm]').click());
  expect(executeCommand).toHaveBeenCalledWith('ORD-42', expect.objectContaining({
    reason: 'موازنة الأحمال بين فرق العمل', payload: { technicianId: 38 }, expectedVersion: 3,
  }));
});

it.each([['order.archive','أرشفة الطلب'],['order.restore','استعادة الطلب']])('executes %s using only server-provided capabilities', async (action,label) => {
    const executeCommand=jest.fn(async()=>({order:{id:'ORD-42',controlVersion:4}}));
    await act(async()=>root.render(<OrderControlCenter capabilities={[action]} executeCommand={executeCommand} lang="ar" order={{id:'ORD-42',requestNumber:'SO-42',controlVersion:3}} refreshOrder={async()=>({id:'ORD-42',requestNumber:'SO-42',controlVersion:4,orderControl:{capabilities:[]}})} />));
    const button=Array.from(host.querySelectorAll('button')).find(b=>b.textContent.includes(label));
    expect(button).toBeDefined();act(()=>button.click());
    setValue(host.querySelector('[name="reason"]'),'إخفاء تشغيلي مع حفظ كامل العلاقات');
    setValue(host.querySelector('[name="confirmationReference"]'),'SO-42');
    await act(async()=>host.querySelector('[data-order-control-confirm]').click());
    expect(executeCommand).toHaveBeenCalledWith('ORD-42',expect.objectContaining({action,payload:{},expectedVersion:3}));
});
